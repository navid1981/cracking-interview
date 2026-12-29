// Active Chrome tab per window, detected read-only over CDP: each page target reports its
// window (`Browser.getWindowForTarget`) and whether it is on screen (`document.visibilityState`).
// Nothing here activates, focuses or scrolls a tab.

use serde::Serialize;
use std::collections::HashMap;

use super::{ChromeTab, TabSession};
use futures_util::{SinkExt, StreamExt};
use tokio::sync::mpsc;

const PROBE_TIMEOUT: std::time::Duration = std::time::Duration::from_millis(1500);

lazy_static::lazy_static! {
    /// window id -> id of the tab last seen visible in it (fallback for minimized windows).
    static ref LAST_KNOWN: std::sync::Mutex<HashMap<i64, String>> = std::sync::Mutex::new(HashMap::new());
    static ref LAST_FOCUSED_WINDOW: std::sync::Mutex<Option<i64>> = std::sync::Mutex::new(None);
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ActiveTab {
    pub id: String,
    pub url: String,
    pub title: String,
    #[serde(rename = "type")]
    pub tab_type: String,
    pub window_id: i64,
    pub visible: bool,
}

/// Result of probing one tab. `window_id: None` means the window lookup failed.
pub struct Probe {
    pub tab: ChromeTab,
    pub window_id: Option<i64>,
    pub visible: bool,
}

/// Picks one tab per window: the visible one (ties broken by the last known active tab),
/// else the last known active tab if still open (minimized/occluded window), else the
/// window's first tab. `last_known` is updated only from visible picks. Output is ordered
/// by window id; probes without a window are dropped.
pub fn pick_active_per_window(probes: Vec<Probe>, last_known: &mut HashMap<i64, String>) -> Vec<ActiveTab> {
    let mut windows: std::collections::BTreeMap<i64, Vec<Probe>> = std::collections::BTreeMap::new();
    for p in probes {
        if let Some(w) = p.window_id {
            windows.entry(w).or_default().push(p);
        }
    }

    let mut out = Vec::with_capacity(windows.len());
    for (window_id, tabs) in windows {
        let known = last_known.get(&window_id).cloned();
        let is_known = |p: &Probe| known.as_deref() == Some(p.tab.id.as_str());
        let visible: Vec<&Probe> = tabs.iter().filter(|p| p.visible).collect();
        let chosen = visible
            .iter()
            .find(|p| is_known(p))
            .or_else(|| visible.first())
            .copied()
            .or_else(|| tabs.iter().find(|p| is_known(p)))
            .or_else(|| tabs.first());
        let Some(p) = chosen else { continue };
        if p.visible {
            last_known.insert(window_id, p.tab.id.clone());
        }
        out.push(ActiveTab {
            id: p.tab.id.clone(),
            url: p.tab.url.clone(),
            title: p.tab.title.clone(),
            tab_type: p.tab.tab_type.clone(),
            window_id,
            visible: p.visible,
        });
    }
    out
}

/// Window id of each tab, asked of the browser process (`Browser.getWindowForTarget` on the
/// browser connection: no attach, so frozen/discarded tabs can't stall it).
async fn window_ids(tab_ids: &[String]) -> HashMap<String, i64> {
    if let Some(handle) = super::get_ws_browser_handle() {
        let replies = futures_util::future::join_all(tab_ids.iter().map(|id| {
            let handle = handle.clone();
            async move {
                let r = tokio::time::timeout(
                    PROBE_TIMEOUT,
                    handle.send("Browser.getWindowForTarget", serde_json::json!({"targetId": id})),
                )
                .await;
                (id.clone(), r.ok().and_then(|r| r.ok()).and_then(|v| v["result"]["windowId"].as_i64()))
            }
        }))
        .await;
        return replies.into_iter().filter_map(|(id, w)| w.map(|w| (id, w))).collect();
    }
    tokio::time::timeout(PROBE_TIMEOUT, window_ids_http(tab_ids))
        .await
        .unwrap_or_default()
}

async fn window_ids_http(tab_ids: &[String]) -> HashMap<String, i64> {
    let mut out = HashMap::new();
    let Ok(resp) = reqwest::get(format!("{}/json/version", super::cdp_http_base())).await else { return out };
    let Ok(ver) = resp.json::<serde_json::Value>().await else { return out };
    let Some(url) = ver["webSocketDebuggerUrl"].as_str() else { return out };
    let Ok((ws, _)) = tokio_tungstenite::connect_async(url).await else { return out };
    let (mut write, mut read) = ws.split();
    for (i, id) in tab_ids.iter().enumerate() {
        let cmd = serde_json::json!({"id": i + 1, "method": "Browser.getWindowForTarget", "params": {"targetId": id}});
        if write.send(tokio_tungstenite::tungstenite::Message::Text(cmd.to_string())).await.is_err() {
            return out;
        }
    }
    let mut pending = tab_ids.len();
    while pending > 0 {
        let Some(Ok(msg)) = read.next().await else { break };
        let Ok(text) = msg.to_text() else { continue };
        let Ok(v) = serde_json::from_str::<serde_json::Value>(text) else { continue };
        let Some(i) = v["id"].as_u64() else { continue };
        pending -= 1;
        if let (Some(id), Some(w)) = (tab_ids.get(i as usize - 1), v["result"]["windowId"].as_i64()) {
            out.insert(id.clone(), w);
        }
    }
    let _ = write.close().await;
    out
}

/// HTTP mode: tab id -> `webSocketDebuggerUrl`, from a single `/json/list` fetch.
async fn tab_ws_urls() -> HashMap<String, String> {
    let Ok(resp) = reqwest::get(format!("{}/json/list", super::cdp_http_base())).await else { return HashMap::new() };
    let Ok(list) = resp.json::<Vec<serde_json::Value>>().await else { return HashMap::new() };
    list.iter()
        .filter_map(|t| Some((t["id"].as_str()?.to_string(), t["webSocketDebuggerUrl"].as_str()?.to_string())))
        .collect()
}

/// Reads `document.visibilityState` of one tab. Runs as its own task so the session is always
/// closed (detached in WS mode), even when the caller stopped waiting for it.
async fn visibility_task(id: String, window_id: i64, ws_url: Option<String>, tx: mpsc::UnboundedSender<(String, bool)>) {
    let session = match ws_url {
        Some(url) => tokio::time::timeout(PROBE_TIMEOUT, TabSession::open_ws_url(&url)).await,
        None => tokio::time::timeout(PROBE_TIMEOUT, TabSession::open(&id)).await,
    };
    let Ok(Ok(mut session)) = session else {
        let _ = tx.send((id, false));
        return;
    };
    let vis = tokio::time::timeout(
        PROBE_TIMEOUT,
        session.call(
            "Runtime.evaluate",
            serde_json::json!({"expression": "document.hasFocus() ? 'focused' : document.visibilityState", "returnByValue": true}),
        ),
    )
    .await;
    session.close().await;
    let visible = match vis {
        Ok(Ok(v)) if v["result"]["value"] == "focused" => {
            *LAST_FOCUSED_WINDOW.lock().unwrap() = Some(window_id);
            true
        }
        Ok(Ok(v)) => v["result"]["value"] == "visible",
        _ => false,
    };
    let _ = tx.send((id, visible));
}

/// Never guess between multiple windows when Chrome hasn't reported focus.
#[tauri::command]
pub async fn audio_chrome_tab() -> Result<String, String> {
    let tabs = get_active_tabs(None).await?;
    let visible: Vec<_> = tabs.iter().filter(|t| t.visible).collect();
    if let [tab] = visible.as_slice() {
        return Ok(tab.id.clone());
    }
    let focused = *LAST_FOCUSED_WINDOW.lock().unwrap();
    visible.iter().find(|t| Some(t.window_id) == focused)
        .map(|t| t.id.clone())
        .ok_or_else(|| "Focus the Chrome tab you want to capture and try again.".into())
}

/// Gathers visibility reports until every window in `windows` (tab id -> window id) has a
/// visible tab, all probes have reported (channel closed), or `deadline` passes. Tabs that
/// never reported are absent from the result (treated as not visible).
async fn collect_visibility(
    windows: &HashMap<String, i64>,
    mut rx: mpsc::UnboundedReceiver<(String, bool)>,
    deadline: std::time::Duration,
) -> HashMap<String, bool> {
    let wanted: std::collections::HashSet<i64> = windows.values().copied().collect();
    let mut satisfied = std::collections::HashSet::new();
    let mut got = HashMap::new();
    let _ = tokio::time::timeout(deadline, async {
        while satisfied.len() < wanted.len() {
            let Some((id, visible)) = rx.recv().await else { break };
            if visible {
                if let Some(w) = windows.get(&id) {
                    satisfied.insert(*w);
                }
            }
            got.insert(id, visible);
        }
    })
    .await;
    got
}

/// Active tab of every Chrome window, or only of `window_id` when given.
pub async fn get_active_tabs(window_id: Option<i64>) -> Result<Vec<ActiveTab>, String> {
    let started = std::time::Instant::now();
    let tabs = super::get_all_tabs().await?;
    let ids: Vec<String> = tabs.iter().map(|t| t.id.clone()).collect();
    let mut windows = window_ids(&ids).await;
    if let Some(w) = window_id {
        windows.retain(|_, tw| *tw == w);
    }

    let ws_urls = if super::get_ws_browser_handle().is_none() { tab_ws_urls().await } else { HashMap::new() };
    let (tx, rx) = mpsc::unbounded_channel();
    for (id, &window) in &windows {
        tokio::spawn(visibility_task(id.clone(), window, ws_urls.get(id).cloned(), tx.clone()));
    }
    drop(tx);
    // Probes time out at PROBE_TIMEOUT each (open + evaluate); small margin on top.
    let visibility = collect_visibility(&windows, rx, PROBE_TIMEOUT * 2).await;

    let n = windows.len();
    let probes = tabs
        .into_iter()
        .filter_map(|tab| {
            let w = *windows.get(&tab.id)?;
            let visible = visibility.get(&tab.id).copied().unwrap_or(false);
            Some(Probe { tab, window_id: Some(w), visible })
        })
        .collect();
    let out = pick_active_per_window(probes, &mut LAST_KNOWN.lock().unwrap());
    println!("[active_tab] probed {} tabs in {} ms", n, started.elapsed().as_millis());
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn probe(id: &str, window: Option<i64>, visible: bool) -> Probe {
        Probe {
            tab: ChromeTab {
                id: id.to_string(),
                url: format!("https://{}.test/", id),
                title: id.to_uppercase(),
                tab_type: "page".to_string(),
            },
            window_id: window,
            visible,
        }
    }

    fn ids(tabs: &[ActiveTab]) -> Vec<&str> {
        tabs.iter().map(|t| t.id.as_str()).collect()
    }

    #[test]
    fn one_entry_per_window() {
        let mut last = HashMap::new();
        let out = pick_active_per_window(
            vec![
                probe("c", Some(2), true),
                probe("a", Some(1), false),
                probe("d", Some(2), false),
                probe("b", Some(1), true),
            ],
            &mut last,
        );
        assert_eq!(ids(&out), vec!["b", "c"]);
        assert!(out.iter().all(|t| t.visible));
        assert_eq!(out[0].window_id, 1);
        assert_eq!(out[0].url, "https://b.test/");
        assert_eq!(last, HashMap::from([(1, "b".to_string()), (2, "c".to_string())]));
    }

    #[test]
    fn no_visible_tab_falls_back_to_last_known() {
        let mut last = HashMap::from([(1, "a".to_string())]);
        let out = pick_active_per_window(
            vec![probe("b", Some(1), false), probe("a", Some(1), false)],
            &mut last,
        );
        assert_eq!(ids(&out), vec!["a"]);
        assert!(!out[0].visible);
    }

    #[test]
    fn last_known_closed_falls_back_to_first_tab() {
        let mut last = HashMap::from([(1, "a".to_string())]);
        let out = pick_active_per_window(
            vec![probe("b", Some(1), false), probe("c", Some(1), false)],
            &mut last,
        );
        assert_eq!(ids(&out), vec!["b"]);
        assert!(!out[0].visible);
    }

    #[test]
    fn timed_out_probe_is_not_visible() {
        let mut last = HashMap::new();
        let out = pick_active_per_window(
            vec![probe("x", None, false), probe("a", Some(1), true)],
            &mut last,
        );
        assert_eq!(ids(&out), vec!["a"]);
    }

    #[test]
    fn multiple_visible_in_window_prefers_last_known() {
        let mut last = HashMap::from([(1, "b".to_string())]);
        let out = pick_active_per_window(
            vec![probe("a", Some(1), true), probe("b", Some(1), true)],
            &mut last,
        );
        assert_eq!(ids(&out), vec!["b"]);
        assert!(out[0].visible);
    }

    #[tokio::test]
    async fn collect_returns_once_each_window_has_visible_tab() {
        let windows = HashMap::from([("a".to_string(), 1), ("b".to_string(), 1), ("c".to_string(), 2)]);
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        tx.send(("a".to_string(), true)).unwrap();
        tx.send(("c".to_string(), true)).unwrap();
        // "b" never reports (frozen tab); tx stays alive.
        let started = std::time::Instant::now();
        let got = collect_visibility(&windows, rx, std::time::Duration::from_secs(5)).await;
        assert!(started.elapsed() < std::time::Duration::from_millis(500));
        assert_eq!(got, HashMap::from([("a".to_string(), true), ("c".to_string(), true)]));
        drop(tx);
    }

    #[tokio::test]
    async fn collect_waits_for_all_when_window_has_no_visible_tab() {
        let windows = HashMap::from([("a".to_string(), 1), ("b".to_string(), 1)]);
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        tx.send(("a".to_string(), false)).unwrap();
        tx.send(("b".to_string(), false)).unwrap();
        drop(tx);
        let got = collect_visibility(&windows, rx, std::time::Duration::from_secs(5)).await;
        assert_eq!(got, HashMap::from([("a".to_string(), false), ("b".to_string(), false)]));
    }

    #[tokio::test]
    async fn collect_stops_at_deadline() {
        let windows = HashMap::from([("a".to_string(), 1)]);
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel::<(String, bool)>();
        let started = std::time::Instant::now();
        let got = collect_visibility(&windows, rx, std::time::Duration::from_millis(100)).await;
        let took = started.elapsed();
        assert!(took >= std::time::Duration::from_millis(100) && took < std::time::Duration::from_millis(400));
        assert!(got.is_empty());
        drop(tx);
    }

    /// Live check against a Chrome started with --remote-debugging-port=$CDP_TEST_PORT.
    /// Run: CDP_TEST_PORT=9555 cargo test live_active_tabs -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn live_active_tabs() {
        let port: u16 = std::env::var("CDP_TEST_PORT").expect("CDP_TEST_PORT").parse().unwrap();
        crate::chrome::launcher::set_cdp_port_for_test(port);
        let all = get_active_tabs(None).await.unwrap();
        println!("all windows: {:#?}", all);
        assert!(!all.is_empty());
        let w = all[0].window_id;
        let one = get_active_tabs(Some(w)).await.unwrap();
        println!("window {}: {:#?}", w, one);
        assert_eq!(one.len(), 1);
        assert_eq!(one[0].window_id, w);
    }
}
