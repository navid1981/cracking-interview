// Active Chrome tab per window, detected read-only over CDP: each page target reports its
// window (`Browser.getWindowForTarget`) and whether it is on screen (`document.visibilityState`).
// Nothing here activates, focuses or scrolls a tab.

use serde::Serialize;
use std::collections::HashMap;

use super::{ChromeTab, TabSession};

const PROBE_TIMEOUT: std::time::Duration = std::time::Duration::from_millis(1500);

lazy_static::lazy_static! {
    /// window id -> id of the tab last seen visible in it (fallback for minimized windows).
    static ref LAST_KNOWN: std::sync::Mutex<HashMap<i64, String>> = std::sync::Mutex::new(HashMap::new());
    /// tab id -> window id from earlier probes; lets a window-filtered call skip other windows.
    static ref TAB_WINDOWS: std::sync::Mutex<HashMap<String, i64>> = std::sync::Mutex::new(HashMap::new());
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

/// Result of probing one tab. `window_id: None` means the probe failed or timed out.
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

async fn probe_tab(tab: ChromeTab) -> Probe {
    let id = tab.id.clone();
    let result = tokio::time::timeout(PROBE_TIMEOUT, async {
        let mut session = TabSession::open(&id).await?;
        let res = async {
            let window = session
                .call("Browser.getWindowForTarget", serde_json::json!({"targetId": id}))
                .await?;
            let window_id = window["windowId"].as_i64().ok_or("No windowId")?;
            let vis = session
                .call(
                    "Runtime.evaluate",
                    serde_json::json!({"expression": "document.visibilityState", "returnByValue": true}),
                )
                .await?;
            Ok::<_, String>((window_id, vis["result"]["value"].as_str() == Some("visible")))
        }
        .await;
        session.close().await;
        res
    })
    .await;

    match result {
        Ok(Ok((window_id, visible))) => Probe { tab, window_id: Some(window_id), visible },
        _ => Probe { tab, window_id: None, visible: false },
    }
}

/// Active tab of every Chrome window, or only of `window_id` when given (tabs already known
/// to be in other windows are not probed, which keeps the pre-send re-check fast).
pub async fn get_active_tabs(window_id: Option<i64>) -> Result<Vec<ActiveTab>, String> {
    let started = std::time::Instant::now();
    let tabs = super::get_all_tabs().await?;

    let tabs: Vec<ChromeTab> = match window_id {
        Some(w) => {
            let known = TAB_WINDOWS.lock().unwrap();
            tabs.into_iter()
                .filter(|t| known.get(&t.id).map_or(true, |tw| *tw == w))
                .collect()
        }
        None => tabs,
    };

    let n = tabs.len();
    let probes = futures_util::future::join_all(tabs.into_iter().map(probe_tab)).await;

    {
        let mut known = TAB_WINDOWS.lock().unwrap();
        if window_id.is_none() {
            known.clear();
        }
        for p in &probes {
            if let Some(w) = p.window_id {
                known.insert(p.tab.id.clone(), w);
            }
        }
    }

    let mut out = pick_active_per_window(probes, &mut LAST_KNOWN.lock().unwrap());
    if let Some(w) = window_id {
        out.retain(|t| t.window_id == w);
    }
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
