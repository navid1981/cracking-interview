//! Live Audio answer streaming from the `ai-proxy` edge function (SSE).
//!
//! The server passes OpenRouter's SSE through unchanged. This module holds a
//! pure SSE parser, a UTF-8 decoder that survives chunk boundaries, a cancel
//! registry keyed by request id, and the network loop that emits
//! `ai_stream_delta` events. Never logs user text or the answer.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter};

const SUPABASE_URL: &str = "https://uudwpcjxbwtszhhcgybj.supabase.co";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const HEADERS_TIMEOUT: Duration = Duration::from_secs(50);
const IDLE_TIMEOUT: Duration = Duration::from_secs(30);
const TOTAL_TIMEOUT: Duration = Duration::from_secs(180);
const CANCEL_POLL: Duration = Duration::from_millis(100);

const ERR_IDLE: &str = "❌ The answer stopped arriving. Please try again.";
const ERR_TOTAL: &str = "❌ The answer took longer than 3 minutes and was stopped. Please try again.";
const ERR_HEADERS: &str = "❌ AI request timed out after 50 seconds. Please try again.";
const ERR_CANCELLED: &str = "cancelled";

lazy_static::lazy_static! {
    // Dedicated client for streaming: same TLS setting as AI_PROXY_CLIENT, but no
    // total timeout (it would cut the stream). Timeouts are enforced per phase.
    static ref AI_STREAM_CLIENT: reqwest::Client = {
        reqwest::Client::builder()
            .danger_accept_invalid_certs(true)
            .connect_timeout(CONNECT_TIMEOUT)
            .pool_max_idle_per_host(5)
            .build()
            .expect("Failed to create AI stream HTTP client")
    };
    static ref ACTIVE_STREAMS: Mutex<HashMap<String, Arc<AtomicBool>>> = Mutex::new(HashMap::new());
}

// ---------------------------------------------------------------------------
// SSE parser (pure)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub enum SseEvent {
    Delta(String),
    Done,
    Error(String),
}

pub struct SseParser {
    buffer: String,
}

impl SseParser {
    pub fn new() -> Self {
        Self { buffer: String::new() }
    }

    /// Feed decoded text; returns the events of every complete line.
    pub fn push(&mut self, chunk: &str) -> Vec<SseEvent> {
        self.buffer.push_str(chunk);
        let mut events = Vec::new();
        while let Some(pos) = self.buffer.find('\n') {
            let line: String = self.buffer.drain(..=pos).collect();
            if let Some(ev) = parse_line(&line) {
                events.push(ev);
            }
        }
        events
    }

    /// End of body: parse a trailing line that had no newline.
    pub fn finish(&mut self) -> Vec<SseEvent> {
        let rest = std::mem::take(&mut self.buffer);
        parse_line(&rest).into_iter().collect()
    }
}

fn parse_line(raw: &str) -> Option<SseEvent> {
    let line = raw.trim_end_matches(['\n', '\r']);
    if line.is_empty() || line.starts_with(':') {
        return None;
    }
    let data = line.strip_prefix("data:")?;
    let data = data.strip_prefix(' ').unwrap_or(data).trim_end();
    if data == "[DONE]" {
        return Some(SseEvent::Done);
    }
    let json: serde_json::Value = serde_json::from_str(data).ok()?;
    if let Some(err) = json.get("error").filter(|e| !e.is_null()) {
        let msg = err
            .get("message")
            .and_then(|m| m.as_str())
            .map(str::to_string)
            .or_else(|| err.as_str().map(str::to_string))
            .unwrap_or_else(|| err.to_string());
        return Some(SseEvent::Error(msg));
    }
    let content = json
        .get("choices")?
        .get(0)?
        .get("delta")?
        .get("content")?
        .as_str()?;
    if content.is_empty() {
        None
    } else {
        Some(SseEvent::Delta(content.to_string()))
    }
}

// ---------------------------------------------------------------------------
// UTF-8 decoding across chunk boundaries (pure)
// ---------------------------------------------------------------------------

pub struct Utf8Decoder {
    pending: Vec<u8>,
}

impl Utf8Decoder {
    pub fn new() -> Self {
        Self { pending: Vec::new() }
    }

    /// Decode what is complete; keep an incomplete trailing sequence for the next chunk.
    /// Invalid bytes become U+FFFD.
    pub fn push(&mut self, bytes: &[u8]) -> String {
        self.pending.extend_from_slice(bytes);
        let mut out = String::new();
        let mut start = 0;
        loop {
            match std::str::from_utf8(&self.pending[start..]) {
                Ok(s) => {
                    out.push_str(s);
                    start = self.pending.len();
                    break;
                }
                Err(e) => {
                    let valid = e.valid_up_to();
                    if let Ok(s) = std::str::from_utf8(&self.pending[start..start + valid]) {
                        out.push_str(s);
                    }
                    match e.error_len() {
                        Some(n) => {
                            out.push('\u{FFFD}');
                            start += valid + n;
                        }
                        None => {
                            start += valid;
                            break;
                        }
                    }
                }
            }
        }
        self.pending.drain(..start);
        out
    }

    /// End of body: flush anything left (an incomplete sequence becomes U+FFFD).
    pub fn finish(&mut self) -> String {
        let s = String::from_utf8_lossy(&self.pending).into_owned();
        self.pending.clear();
        s
    }
}

// ---------------------------------------------------------------------------
// Timeouts (pure decision)
// ---------------------------------------------------------------------------

/// How long to wait for the next chunk given the time already spent.
/// `None` = the total cap is reached. The bool is true when the wait is
/// limited by the total cap (so a timeout means "too long", not "idle").
fn chunk_wait(elapsed: Duration) -> Option<(Duration, bool)> {
    let remaining = TOTAL_TIMEOUT.checked_sub(elapsed)?;
    if remaining.is_zero() {
        None
    } else if remaining < IDLE_TIMEOUT {
        Some((remaining, true))
    } else {
        Some((IDLE_TIMEOUT, false))
    }
}

// ---------------------------------------------------------------------------
// Cancel registry
// ---------------------------------------------------------------------------

pub fn register_stream(request_id: &str) -> Arc<AtomicBool> {
    let flag = Arc::new(AtomicBool::new(false));
    if let Ok(mut map) = ACTIVE_STREAMS.lock() {
        map.insert(request_id.to_string(), flag.clone());
    }
    flag
}

pub fn cancel_stream(request_id: &str) {
    if let Ok(map) = ACTIVE_STREAMS.lock() {
        if let Some(flag) = map.get(request_id) {
            flag.store(true, Ordering::SeqCst);
        }
    }
}

pub fn unregister_stream(request_id: &str) {
    if let Ok(mut map) = ACTIVE_STREAMS.lock() {
        map.remove(request_id);
    }
}

/// Removes the registry entry however the stream loop exits.
struct StreamGuard<'a>(&'a str);

impl Drop for StreamGuard<'_> {
    fn drop(&mut self) {
        unregister_stream(self.0);
    }
}

/// Resolves once the flag is set (polled; the flag is a plain AtomicBool).
async fn cancelled(flag: &AtomicBool) {
    while !flag.load(Ordering::SeqCst) {
        tokio::time::sleep(CANCEL_POLL).await;
    }
}

// ---------------------------------------------------------------------------
// Network loop
// ---------------------------------------------------------------------------

/// POSTs the conversation with `stream: true`, emits `ai_stream_delta`
/// `{ request_id, text }` per content delta, and returns the full text.
pub async fn stream_conversation(
    app: AppHandle,
    request_id: String,
    messages_json: String,
    model: String,
    access_token: String,
) -> Result<String, String> {
    let messages: serde_json::Value = serde_json::from_str(&messages_json)
        .map_err(|e| format!("Invalid messages JSON: {}", e))?;

    let flag = register_stream(&request_id);
    let _guard = StreamGuard(&request_id);

    println!(
        "[Rust AI Stream] Model: {}, Messages count: {}",
        model,
        messages.as_array().map(|a| a.len()).unwrap_or(0)
    );

    let payload = serde_json::json!({
        "model": model,
        "messages": messages,
        "stream": true
    });

    let start = Instant::now();
    let send = AI_STREAM_CLIENT
        .post(format!("{}/functions/v1/ai-proxy", SUPABASE_URL))
        .header("Authorization", format!("Bearer {}", access_token))
        .header("Content-Type", "application/json")
        .header("Accept", "text/event-stream")
        .json(&payload)
        .send();

    let mut response = tokio::select! {
        r = tokio::time::timeout(HEADERS_TIMEOUT, send) => match r {
            Err(_) => return Err(ERR_HEADERS.to_string()),
            Ok(Err(e)) => {
                return Err(if e.is_timeout() {
                    ERR_HEADERS.to_string()
                } else {
                    format!("❌ AI Proxy request failed: {}", e)
                });
            }
            Ok(Ok(resp)) => resp,
        },
        _ = cancelled(&flag) => return Err(ERR_CANCELLED.to_string()),
    };

    println!("[Rust AI Stream] Headers in {:?}", start.elapsed());

    let status = response.status();
    if !status.is_success() {
        let body = tokio::time::timeout(IDLE_TIMEOUT, response.text())
            .await
            .ok()
            .and_then(|r| r.ok())
            .unwrap_or_default();
        let parsed: serde_json::Value = serde_json::from_str(&body)
            .unwrap_or_else(|_| serde_json::json!({ "error": body }));
        let error_msg = parsed["error"]
            .as_str()
            .or_else(|| parsed["error"]["message"].as_str())
            .unwrap_or(&body);
        return Err(format!("❌ AI Proxy Error ({}): {}", status.as_u16(), error_msg));
    }

    let mut parser = SseParser::new();
    let mut decoder = Utf8Decoder::new();
    let mut full = String::new();

    // Returns Ok(true) when [DONE] was seen.
    let handle = |events: Vec<SseEvent>, full: &mut String| -> Result<bool, String> {
        for ev in events {
            match ev {
                SseEvent::Delta(text) => {
                    full.push_str(&text);
                    let _ = app.emit(
                        "ai_stream_delta",
                        serde_json::json!({ "request_id": request_id, "text": text }),
                    );
                }
                SseEvent::Done => return Ok(true),
                SseEvent::Error(msg) => return Err(format!("❌ AI Proxy Error: {}", msg)),
            }
        }
        Ok(false)
    };

    loop {
        if flag.load(Ordering::SeqCst) {
            return Err(ERR_CANCELLED.to_string());
        }
        let (wait, capped) = chunk_wait(start.elapsed()).ok_or_else(|| ERR_TOTAL.to_string())?;

        let chunk = tokio::select! {
            r = tokio::time::timeout(wait, response.chunk()) => match r {
                Err(_) => {
                    return Err(if capped { ERR_TOTAL } else { ERR_IDLE }.to_string());
                }
                Ok(Err(e)) => return Err(format!("❌ AI Proxy stream failed: {}", e)),
                Ok(Ok(c)) => c,
            },
            _ = cancelled(&flag) => return Err(ERR_CANCELLED.to_string()),
        };

        match chunk {
            Some(bytes) => {
                let text = decoder.push(&bytes);
                if handle(parser.push(&text), &mut full)? {
                    break;
                }
            }
            None => {
                // End of body without [DONE]: flush what is left.
                let tail = decoder.finish();
                let mut events = parser.push(&tail);
                events.extend(parser.finish());
                handle(events, &mut full)?;
                break;
            }
        }
    }

    println!(
        "[Rust AI Stream] Done in {:?}, response length: {} chars",
        start.elapsed(),
        full.len()
    );
    Ok(full)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::Ordering;

    fn delta(s: &str) -> SseEvent {
        SseEvent::Delta(s.to_string())
    }

    #[test]
    fn parser_reads_deltas_and_done() {
        let mut p = SseParser::new();
        let events = p.push(
            "data: {\"id\":\"x\",\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}\n\n\
             data: {\"id\":\"x\",\"choices\":[{\"delta\":{\"content\":\"lo\"}}]}\n\n\
             data: [DONE]\n\n",
        );
        assert_eq!(events, vec![delta("Hel"), delta("lo"), SseEvent::Done]);
    }

    #[test]
    fn parser_handles_line_split_across_chunks() {
        let mut p = SseParser::new();
        assert_eq!(p.push("data: {\"choi"), vec![]);
        assert_eq!(
            p.push("ces\":[{\"delta\":{\"content\":\"Hi\"}}]}\n"),
            vec![delta("Hi")]
        );
    }

    #[test]
    fn parser_handles_crlf_and_comments() {
        let mut p = SseParser::new();
        let events = p.push(
            ": OPENROUTER PROCESSING\r\n\r\n\
             data: {\"choices\":[{\"delta\":{\"content\":\"A\"}}]}\r\n\r\n\
             : OPENROUTER PROCESSING\r\n\
             data: {\"choices\":[{\"delta\":{\"content\":\"B\"}}]}\r\n",
        );
        assert_eq!(events, vec![delta("A"), delta("B")]);
        // A CR split from its LF across chunks still works.
        assert_eq!(p.push("data: [DONE]\r"), vec![]);
        assert_eq!(p.push("\n"), vec![SseEvent::Done]);
    }

    #[test]
    fn parser_reports_error_event() {
        let mut p = SseParser::new();
        let events = p.push("data: {\"error\":{\"message\":\"rate limited\",\"code\":429}}\n");
        assert_eq!(events.len(), 1);
        match &events[0] {
            SseEvent::Error(m) => assert!(m.contains("rate limited"), "{m}"),
            other => panic!("expected error, got {other:?}"),
        }

        let events = p.push("data: {\"error\":\"quota exceeded\"}\n");
        assert_eq!(events.len(), 1);
        match &events[0] {
            SseEvent::Error(m) => assert!(m.contains("quota exceeded"), "{m}"),
            other => panic!("expected error, got {other:?}"),
        }
    }

    #[test]
    fn parser_skips_invalid_json_and_empty_deltas() {
        let mut p = SseParser::new();
        let events = p.push(
            "data: {not json\n\
             data: {\"choices\":[{\"delta\":{\"content\":\"\"}}]}\n\
             data: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\n\
             data: {\"choices\":[]}\n\
             event: message\n\
             data: {\"choices\":[{\"delta\":{\"content\":\"ok\"}}]}\n",
        );
        assert_eq!(events, vec![delta("ok")]);
    }

    #[test]
    fn parser_finish_flushes_last_line_without_newline() {
        let mut p = SseParser::new();
        assert_eq!(p.push("data: {\"choices\":[{\"delta\":{\"content\":\"end\"}}]}"), vec![]);
        assert_eq!(p.finish(), vec![delta("end")]);
        assert_eq!(p.finish(), vec![]);
    }

    #[test]
    fn utf8_decoder_keeps_split_multibyte_chars() {
        let bytes = "héllo 😀".as_bytes();
        // Split inside 'é' (2 bytes) and inside the emoji (4 bytes).
        let e = bytes.iter().position(|&b| b == 0xC3).unwrap();
        let smile = bytes.len() - 2;
        let mut d = Utf8Decoder::new();
        let mut out = String::new();
        out.push_str(&d.push(&bytes[..e + 1]));
        out.push_str(&d.push(&bytes[e + 1..smile]));
        out.push_str(&d.push(&bytes[smile..]));
        out.push_str(&d.finish());
        assert_eq!(out, "héllo 😀");
    }

    #[test]
    fn utf8_decoder_replaces_invalid_bytes() {
        let mut d = Utf8Decoder::new();
        assert_eq!(d.push(&[b'a', 0xFF, b'b']), "a\u{FFFD}b");
        // A dangling incomplete sequence at the very end becomes a replacement char.
        assert_eq!(d.push(&[0xE2, 0x82]), "");
        assert_eq!(d.finish(), "\u{FFFD}");
    }

    #[test]
    fn chunk_wait_is_idle_limit_then_capped_by_total() {
        use std::time::Duration;
        assert_eq!(chunk_wait(Duration::from_secs(0)), Some((Duration::from_secs(30), false)));
        assert_eq!(chunk_wait(Duration::from_secs(160)), Some((Duration::from_secs(20), true)));
        assert_eq!(chunk_wait(Duration::from_secs(180)), None);
        assert_eq!(chunk_wait(Duration::from_secs(200)), None);
    }

    #[test]
    fn cancel_flag_round_trip() {
        let id = "test-cancel-round-trip";
        let flag = register_stream(id);
        assert!(!flag.load(Ordering::SeqCst));
        cancel_stream(id);
        assert!(flag.load(Ordering::SeqCst));

        unregister_stream(id);
        let flag2 = register_stream(id);
        unregister_stream(id);
        cancel_stream(id); // no-op: nothing registered
        assert!(!flag2.load(Ordering::SeqCst));
        cancel_stream("never-registered"); // no panic
    }
}
