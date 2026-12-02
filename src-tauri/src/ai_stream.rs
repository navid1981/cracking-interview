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
const ERR_UNEXPECTED: &str = "❌ AI Proxy returned an unexpected response";
const ERR_NO_ANSWER: &str = "❌ AI Proxy returned no answer. Please try again.";
const ERR_CUT_OFF: &str = "❌ The answer was cut off. Please try again.";
/// Most of a non-SSE / error body we read (only used to extract the error message).
const MAX_ERROR_BODY: usize = 64 * 1024;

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
    /// Cancels that arrived before their stream registered (request id -> when).
    static ref CANCEL_TOMBSTONES: Mutex<HashMap<String, Instant>> = Mutex::new(HashMap::new());
}

// ---------------------------------------------------------------------------
// SSE parser (pure)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub enum SseEvent {
    Delta(String),
    /// A choice carried a non-null `finish_reason` (the model finished normally).
    Finished,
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
            parse_line(&line, &mut events);
        }
        events
    }

    /// End of body: parse a trailing line that had no newline.
    pub fn finish(&mut self) -> Vec<SseEvent> {
        let rest = std::mem::take(&mut self.buffer);
        let mut events = Vec::new();
        parse_line(&rest, &mut events);
        events
    }
}

fn parse_line(raw: &str, events: &mut Vec<SseEvent>) {
    let line = raw.trim_end_matches(['\n', '\r']);
    if line.is_empty() || line.starts_with(':') {
        return;
    }
    let Some(data) = line.strip_prefix("data:") else { return };
    let data = data.strip_prefix(' ').unwrap_or(data).trim_end();
    if data == "[DONE]" {
        events.push(SseEvent::Done);
        return;
    }
    let Ok(json) = serde_json::from_str::<serde_json::Value>(data) else { return };
    if let Some(msg) = json_error_message(&json) {
        events.push(SseEvent::Error(msg));
        return;
    }
    let Some(choice) = json.get("choices").and_then(|c| c.get(0)) else { return };
    if let Some(content) = choice
        .get("delta")
        .and_then(|d| d.get("content"))
        .and_then(|c| c.as_str())
        .filter(|c| !c.is_empty())
    {
        events.push(SseEvent::Delta(content.to_string()));
    }
    if choice.get("finish_reason").and_then(|f| f.as_str()).is_some() {
        events.push(SseEvent::Finished);
    }
}

/// `error` as a string, or `error.message`, or the error JSON itself.
fn json_error_message(json: &serde_json::Value) -> Option<String> {
    let err = json.get("error").filter(|e| !e.is_null())?;
    Some(
        err.get("message")
            .and_then(|m| m.as_str())
            .map(str::to_string)
            .or_else(|| err.as_str().map(str::to_string))
            .unwrap_or_else(|| err.to_string()),
    )
}

// ---------------------------------------------------------------------------
// Final result decisions (pure)
// ---------------------------------------------------------------------------

fn is_event_stream(content_type: Option<&str>) -> bool {
    content_type
        .map(|ct| ct.trim().to_ascii_lowercase().starts_with("text/event-stream"))
        .unwrap_or(false)
}

/// Error for an HTTP 200 whose body is not SSE.
fn non_stream_error(status: u16, body: &str) -> String {
    match serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|j| json_error_message(&j))
    {
        Some(msg) => format!("❌ AI Proxy Error ({}): {}", status, msg),
        None => ERR_UNEXPECTED.to_string(),
    }
}

/// What was seen by the time the stream ended cleanly.
#[derive(Debug, Default)]
struct StreamEnd {
    content_type_ok: bool,
    saw_done: bool,
    saw_finish_reason: bool,
    saw_delta: bool,
}

/// A stream counts as complete only with SSE, at least one delta, and either
/// `[DONE]` or a `finish_reason`. A cut-off answer is never a success.
fn stream_outcome(end: &StreamEnd, full: String) -> Result<String, String> {
    if !end.content_type_ok {
        Err(ERR_UNEXPECTED.to_string())
    } else if !end.saw_delta {
        Err(ERR_NO_ANSWER.to_string())
    } else if !end.saw_done && !end.saw_finish_reason {
        Err(ERR_CUT_OFF.to_string())
    } else {
        Ok(full)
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

/// A pre-registration cancel is kept this long, at most `MAX_TOMBSTONES` of them.
const TOMBSTONE_TTL: Duration = Duration::from_secs(300);
const MAX_TOMBSTONES: usize = 100;

/// Drops tombstones older than the TTL, then the oldest ones beyond the cap.
fn prune_tombstones(tombstones: &mut HashMap<String, Instant>, now: Instant) {
    tombstones.retain(|_, at| now.saturating_duration_since(*at) < TOMBSTONE_TTL);
    while tombstones.len() > MAX_TOMBSTONES {
        let oldest = tombstones.iter().min_by_key(|(_, at)| **at).map(|(id, _)| id.clone());
        match oldest {
            Some(id) => {
                tombstones.remove(&id);
            }
            None => break,
        }
    }
}

/// Registers the stream's cancel flag. If a cancel for this id already arrived
/// (tombstone), the flag starts set, so the loop exits at once with "cancelled".
/// Lock order (both functions): ACTIVE_STREAMS, then CANCEL_TOMBSTONES, so a cancel
/// can't slip between the tombstone check and the registration.
pub fn register_stream(request_id: &str) -> Arc<AtomicBool> {
    let mut active = ACTIVE_STREAMS.lock().ok();
    let pre_cancelled = CANCEL_TOMBSTONES
        .lock()
        .map(|mut t| t.remove(request_id).is_some())
        .unwrap_or(false);
    let flag = Arc::new(AtomicBool::new(pre_cancelled));
    if let Some(map) = active.as_mut() {
        map.insert(request_id.to_string(), flag.clone());
    }
    flag
}

/// Sets the flag of a registered stream; for an id not registered (yet), leaves a
/// tombstone so a stream registering just after is cancelled immediately.
pub fn cancel_stream(request_id: &str) {
    let active = ACTIVE_STREAMS.lock().ok();
    if let Some(flag) = active.as_ref().and_then(|map| map.get(request_id)) {
        flag.store(true, Ordering::SeqCst);
        return;
    }
    if let Ok(mut t) = CANCEL_TOMBSTONES.lock() {
        let now = Instant::now();
        t.insert(request_id.to_string(), now);
        prune_tombstones(&mut t, now);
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

/// Reads up to `MAX_ERROR_BODY` bytes of the body (for error messages), with the
/// same idle/total timeouts and cancel as the stream. Timeouts end the read early.
async fn read_body_bounded(
    response: &mut reqwest::Response,
    flag: &AtomicBool,
    start: Instant,
) -> Result<String, String> {
    let mut bytes: Vec<u8> = Vec::new();
    while bytes.len() < MAX_ERROR_BODY {
        let Some((wait, _)) = chunk_wait(start.elapsed()) else { break };
        let chunk = tokio::select! {
            r = tokio::time::timeout(wait, response.chunk()) => match r {
                Ok(Ok(Some(c))) => c,
                _ => break,
            },
            _ = cancelled(flag) => return Err(ERR_CANCELLED.to_string()),
        };
        bytes.extend_from_slice(&chunk);
    }
    bytes.truncate(MAX_ERROR_BODY);
    Ok(String::from_utf8_lossy(&bytes).trim().to_string())
}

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
        let body = read_body_bounded(&mut response, &flag, start).await?;
        let error_msg = serde_json::from_str::<serde_json::Value>(&body)
            .ok()
            .and_then(|j| json_error_message(&j))
            .unwrap_or(body);
        return Err(format!("❌ AI Proxy Error ({}): {}", status.as_u16(), error_msg));
    }

    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok());
    if !is_event_stream(content_type) {
        println!("[Rust AI Stream] Not an event stream (status {})", status.as_u16());
        let body = read_body_bounded(&mut response, &flag, start).await?;
        return Err(non_stream_error(status.as_u16(), &body));
    }

    let mut parser = SseParser::new();
    let mut decoder = Utf8Decoder::new();
    let mut full = String::new();
    let mut end = StreamEnd { content_type_ok: true, ..StreamEnd::default() };

    // Returns Ok(true) when [DONE] was seen.
    let handle = |events: Vec<SseEvent>, full: &mut String, end: &mut StreamEnd| -> Result<bool, String> {
        for ev in events {
            match ev {
                SseEvent::Delta(text) => {
                    end.saw_delta = true;
                    full.push_str(&text);
                    let _ = app.emit(
                        "ai_stream_delta",
                        serde_json::json!({ "request_id": request_id, "text": text }),
                    );
                }
                SseEvent::Finished => end.saw_finish_reason = true,
                SseEvent::Done => {
                    end.saw_done = true;
                    return Ok(true);
                }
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
                if handle(parser.push(&text), &mut full, &mut end)? {
                    break;
                }
            }
            None => {
                // End of body without [DONE]: flush what is left.
                let tail = decoder.finish();
                let mut events = parser.push(&tail);
                events.extend(parser.finish());
                handle(events, &mut full, &mut end)?;
                break;
            }
        }
    }

    println!(
        "[Rust AI Stream] Ended in {:?}, response length: {} chars, done: {}, finish_reason: {}",
        start.elapsed(),
        full.len(),
        end.saw_done,
        end.saw_finish_reason
    );
    stream_outcome(&end, full)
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
    fn parser_recognizes_finish_reason() {
        let mut p = SseParser::new();
        let events = p.push(
            "data: {\"choices\":[{\"delta\":{\"content\":\"end\"},\"finish_reason\":\"stop\"}]}\n\
             data: {\"choices\":[{\"delta\":{},\"finish_reason\":null}]}\n\
             data: {\"choices\":[{\"delta\":{\"content\":\"\"},\"finish_reason\":\"length\"}]}\n",
        );
        assert_eq!(events, vec![delta("end"), SseEvent::Finished, SseEvent::Finished]);
        // An error is still reported first, even with a finish_reason.
        let events = p.push("data: {\"error\":{\"message\":\"boom\"},\"choices\":[{\"finish_reason\":\"error\"}]}\n");
        assert_eq!(events, vec![SseEvent::Error("boom".to_string())]);
    }

    fn end(content_type_ok: bool, saw_done: bool, saw_finish_reason: bool, saw_delta: bool) -> StreamEnd {
        StreamEnd { content_type_ok, saw_done, saw_finish_reason, saw_delta }
    }

    #[test]
    fn outcome_done_with_deltas_is_ok() {
        assert_eq!(stream_outcome(&end(true, true, false, true), "Hi".into()), Ok("Hi".to_string()));
        assert_eq!(stream_outcome(&end(true, false, true, true), "Hi".into()), Ok("Hi".to_string()));
    }

    #[test]
    fn outcome_non_sse_body_is_error() {
        let r = stream_outcome(&end(false, false, false, false), String::new());
        assert_eq!(r, Err(ERR_UNEXPECTED.to_string()));
        assert_eq!(non_stream_error(200, "<html>gateway</html>"), ERR_UNEXPECTED);
        assert_eq!(
            non_stream_error(200, "{\"error\":{\"message\":\"quota\"}}"),
            "❌ AI Proxy Error (200): quota"
        );
        assert_eq!(non_stream_error(200, "{\"error\":\"nope\"}"), "❌ AI Proxy Error (200): nope");
        assert!(is_event_stream(Some("text/event-stream")));
        assert!(is_event_stream(Some("Text/Event-Stream; charset=utf-8")));
        assert!(!is_event_stream(Some("application/json")));
        assert!(!is_event_stream(None));
    }

    #[test]
    fn outcome_end_without_done_or_finish_is_cut_off() {
        let r = stream_outcome(&end(true, false, false, true), "partial".into());
        assert_eq!(r, Err(ERR_CUT_OFF.to_string()));
    }

    #[test]
    fn outcome_without_any_delta_is_no_answer() {
        assert_eq!(stream_outcome(&end(true, true, false, false), String::new()), Err(ERR_NO_ANSWER.to_string()));
        assert_eq!(stream_outcome(&end(true, false, false, false), String::new()), Err(ERR_NO_ANSWER.to_string()));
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

    #[test]
    fn cancel_before_register_returns_cancelled_flag() {
        let id = "test-cancel-before-register";
        cancel_stream(id); // New Session pressed before the command registered
        let flag = register_stream(id);
        assert!(flag.load(Ordering::SeqCst));
        unregister_stream(id);
        // The tombstone is consumed: a later register of the same id starts fresh.
        let again = register_stream(id);
        assert!(!again.load(Ordering::SeqCst));
        unregister_stream(id);
    }

    #[test]
    fn tombstones_are_bounded() {
        let mut t: HashMap<String, Instant> = HashMap::new();
        let now = Instant::now();
        t.insert("old".into(), now - Duration::from_secs(301));
        t.insert("fresh".into(), now);
        prune_tombstones(&mut t, now);
        assert!(!t.contains_key("old"));
        assert!(t.contains_key("fresh"));

        for i in 0..(MAX_TOMBSTONES + 20) {
            t.insert(format!("id{}", i), now + Duration::from_millis(i as u64));
            prune_tombstones(&mut t, now);
        }
        assert!(t.len() <= MAX_TOMBSTONES);
    }
}
