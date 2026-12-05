# Live Audio Streaming Answers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In Live Audio, the AI's answer appears word by word as it is generated (first words in ~1–2 s instead of waiting for the whole answer). Controls are unchanged — no new button (user decision: simplicity; the existing "Stop & Solve" keeps meaning "stop listening and send"). Only the Live Audio conversation path changes; page/screenshot solves and the user's own Gemini key are untouched.

**Architecture:** No server change: `ai-proxy` already passes OpenRouter's SSE stream through when `stream: true` (its 50 s timer is cleared once headers arrive). A new Rust command streams the proxy response, parses SSE in a pure, tested parser, emits `ai_stream_delta` Tauri events tagged with a request id, supports cancel, and returns the full final text. The app shows the growing answer, saves only the **final** text to the conversation history, refreshes request counts afterwards, and never overlaps two sends.

**Tech Stack:** Rust (Tauri 2, reqwest 0.12 `Response::chunk()`), React + TypeScript, Vitest, `cargo test`.

**Branch:** `live-audio-streaming` (created from `touchup`). All commits go here.

**Spec:** none. Source: user decisions in this session — stream Live Audio first, in a new branch; stages later extend to other paths. Accepted findings: `ai-proxy` logs the request as used **before** streaming and returns **no usage numbers** while streaming; a stopped/failed stream still counts as a request.

## Global Constraints

- **Scope:** only `sendTranscriptToAI` (Live Audio conversation, proxy path). `query_ai_via_proxy`, `query_ai_via_proxy_with_image`, the non-streaming `query_ai_via_proxy_conversation`, direct Gemini, and the prompt builder are **not** changed.
- **Setting:** Settings → App gets a toggle **"Stream Live Audio answers"** (default **on**, stored per machine `stream_live_answers`). Off = the existing non-streaming call (for networks/corporate proxies that break streaming). No automatic fallback from streaming to non-streaming (it would charge twice).
- **Rust command:** `query_ai_via_proxy_conversation_stream(request_id: String, messages_json: String, model: String, access_token: String) -> Result<String, String>` — POSTs to `{SUPABASE_URL}/functions/v1/ai-proxy` with `stream: true`; on non-2xx returns `Err` with the same text format as the non-streaming command (`❌ AI Proxy Error (<status>): <error>`); emits `ai_stream_delta` `{ request_id, text }` per content delta; returns the full text when the stream ends (`[DONE]` or end of body). `cancel_ai_stream(request_id: String)` makes that stream stop and return `Err("cancelled")`.
- **Timeouts (new dedicated client, same TLS settings as `AI_PROXY_CLIENT`):** connect 15 s; waiting for the response headers 50 s; idle between chunks **30 s** → `Err("❌ The answer stopped arriving. Please try again.")`; whole stream capped at **180 s**.
- **SSE parsing (pure, tested):** lines may be split across chunks; `\r\n` and `\n`; ignore blank lines and `:` comment lines (OpenRouter sends `: OPENROUTER PROCESSING`); `data: [DONE]` ends; `data: {json}` → `choices[0].delta.content` (string, may be empty/absent); `data: {"error": …}` → `Err` with the message; invalid JSON lines are skipped.
- **App behaviour:**
  - Each send gets a request id; deltas for other ids are ignored. The growing text is shown live; when the stream ends the **final** text replaces it and goes into the conversation history (exactly as today's response does).
  - **No cancel button.** Every answer that starts runs to the end and is saved, as today. The only internal cancel: pressing **New Session** while an answer is arriving cancels it and nothing is saved (the new session starts empty); signing out does the same.
  - Errors mid-stream: show the error; partial text stays visible; nothing added to history.
  - **No overlap:** while an answer streams, a new send (silence auto-send or Stop & Solve) waits and is sent when the current one finishes (queue of at most one; a second waiting transcript is appended to the first with a space).
  - After every streamed send (success, stop or error), call `subs.refreshUsageCounts()` (streaming responses carry no usage block).
- **Rendering while streaming:** `AIResponseDisplay` gets `streaming?: boolean`; while true, mermaid blocks are shown as plain code text (no diagram render, no auto-fix); normal rendering happens when streaming ends. Missing `SOLUTION_END` is already handled by `parseResponse`. In the conversation view, the in-progress exchange appears as the top "Latest" entry (question + growing answer).
- **No user text is logged** by the new Rust code (lengths/timings only, like today).
- **Do not `git add` anything under `docs/superpowers/` or `.superpowers/`; do not stage `graphify-out/`.**
- Every task ends with `npm test`, `npx tsc --noEmit`, and `cargo test` + `cargo build` (no new warnings) passing.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Final text, not partial, in the history:** follow-ups after a streamed answer send the complete answer; a failed answer, or one cancelled by New Session, never enters the history (and New Session's empty history is not refilled by a late-finishing answer). Pinned in Task 2 (pure history helper) + reading.
2. **SSE edge cases:** a `data:` line split across two chunks, CRLF, comment lines, `[DONE]`, an error event, empty deltas. Pinned in Task 1 parser tests.
3. **Overlapping sends:** silence auto-send while an answer is streaming waits and goes out after; nothing is lost or sent twice. Pinned in Task 2 (pure queue helper test).
4. **Cancel and timeouts** end the Rust loop and release the request (no stuck "Asking AI"); idle 30 s / total 180 s produce the stated errors. Pinned in Task 1 (timeout/cancel logic as pure decisions where possible) + reading.
5. **Toggle off = today's behaviour exactly** (non-streaming command, usage from the response). Reading + a test that the off path calls the old command.

---

### Task 1: Rust streaming command and SSE parser

**Files:** Create `src-tauri/src/ai_stream.rs` (parser + stream loop + cancel registry, with `#[cfg(test)]` tests); Modify `src-tauri/src/main.rs` (`mod ai_stream;`, two commands registered).

**Interfaces:**
```rust
pub enum SseEvent { Delta(String), Done, Error(String) }
pub struct SseParser { /* buffer */ }
impl SseParser { pub fn new() -> Self; pub fn push(&mut self, chunk: &str) -> Vec<SseEvent>; }
pub fn register_stream(request_id: &str) -> Arc<AtomicBool>;   // cancel flag
pub fn cancel_stream(request_id: &str);                          // sets the flag if present
pub fn unregister_stream(request_id: &str);
#[tauri::command] async fn query_ai_via_proxy_conversation_stream(app: AppHandle, request_id: String, messages_json: String, model: String, access_token: String) -> Result<String, String>;
#[tauri::command] fn cancel_ai_stream(request_id: String);
```
- [ ] **Step 1: Failing tests:** `parser_reads_deltas_and_done`; `parser_handles_line_split_across_chunks` (`"data: {\"choi"` + `"ces\":[{\"delta\":{\"content\":\"Hi\"}}]}\n"` → one Delta("Hi")); `parser_handles_crlf_and_comments`; `parser_reports_error_event` (`data: {"error":{"message":"rate limited"}}` → Error containing `rate limited`; also plain `"error":"…"` string); `parser_skips_invalid_json_and_empty_deltas`; `cancel_flag_round_trip` (register → cancel → flag true; unregister → cancel is a no-op).
- [ ] **Step 2:** `cargo test ai_stream` → FAIL.
- [ ] **Step 3: Implement.** Stream loop: dedicated client; `tokio::time::timeout(30s, response.chunk())` per chunk; overall `Instant` check against 180 s; check the cancel flag before each chunk; decode UTF-8 safely across chunk boundaries (keep incomplete trailing bytes); emit deltas with `app.emit("ai_stream_delta", json!({ "request_id": id, "text": delta }))`; always `unregister_stream` on exit.
- [ ] **Step 4:** `cargo test`, `cargo build` → pass, no new warnings.
- [ ] **Step 5: Commit** `feat(live-audio): streaming proxy command with SSE parser and cancel`.

### Task 2: App — streaming send, history, queue, counts, setting

**Files:** Create `src/services/liveAnswerStream.ts` (+ `.test.ts`); Modify `src/App.tsx` (`sendTranscriptToAI`, state for the streaming answer, Stop handler, setting), `src/components/settings/AppSettingsTab.tsx` (toggle).

**Interfaces:**
```ts
export function newRequestId(): string;                                           // unique per send
export function appendToQueue(queued: string | null, transcript: string): string; // queue of one; joins with a space
export function historyAfterAnswer(messages: ChatMessage[], finalText: string | null): ChatMessage[] | null; // null = don't save (stopped/error)
export async function streamConversation(args: { requestId: string; messagesJson: string; model: string; accessToken: string; onDelta: (text: string) => void }): Promise<string>; // listens for ai_stream_delta (filtered by id), invokes the Rust command, always unlistens
export function cancelConversationStream(requestId: string): Promise<void>;
export const STREAM_SETTING_KEY = 'stream_live_answers'; export function streamingEnabled(): boolean; export function setStreamingEnabled(on: boolean): void; // default true; try/catch storage
```
- [ ] **Step 1: Failing tests:** `append_to_queue_joins_and_keeps_one`; `history_after_answer_adds_final_or_nothing`; `streaming_enabled_defaults_true_and_persists`; `stream_conversation_filters_by_request_id_and_unlistens` (mock `@tauri-apps/api/event` `listen` and `@tauri-apps/api/core` `invoke`: deltas for another id ignored; listener removed after resolve and after reject).
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement** the service and wire `sendTranscriptToAI`: if `streamingEnabled()` use `streamConversation` (build the growing text in state `streamingAnswer`, keep `aiResponse` for the final), else the existing non-streaming call unchanged. While a stream runs, further sends go through `appendToQueue` and run after `finally`. Always `subs.refreshUsageCounts()` after a streamed send. New Session (and sign-out) while streaming: `cancelConversationStream(currentRequestId)`, clear the shown partial answer, save nothing; a result arriving for a request id that is no longer current is ignored. Settings → App toggle bound to `streamingEnabled`/`setStreamingEnabled`.
- [ ] **Step 4:** `npm test`, `npx tsc --noEmit` → pass.
- [ ] **Step 5: Commit** `feat(live-audio): stream answers in the conversation path with queue and setting`.

### Task 3: Rendering while streaming, docs

**Files:** Modify `src/components/AIResponseDisplay.tsx` (`streaming?: boolean`), `src/components/main/ResponseArea.tsx` (in-progress "Latest" entry with the pending question + growing answer), tests, `docs/AI_PROJECT_GUIDE.md`.

- [ ] **Step 1: Failing tests:** `streaming_shows_mermaid_as_code` (a closed ```mermaid fence renders as code text, no diagram container, when `streaming`); `not_streaming_renders_mermaid_as_before`; `response_area_shows_in_progress_exchange_first` (pending question + partial answer as the "Latest" entry above completed pairs).
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Docs:** `docs/AI_PROJECT_GUIDE.md` — streaming flow (Rust command, events, cancel, timeouts), the setting, New Session during a stream, history/queue rules, counts refresh, "no server change; ai-proxy charges at the start of a stream".
- [ ] **Step 5:** `npm test`, `npx tsc --noEmit`, `cargo test` → pass.
- [ ] **Step 6: Commit** `feat(live-audio): live answer rendering while streaming; docs`.
- [ ] **Not verifiable here:** a real streamed answer through the deployed `ai-proxy` (confirm the deployed function is the current repo version, which has the streaming branch), behaviour behind a corporate proxy, and the UI in light/dark. The user tests one Live Audio session with streaming on and off, and presses New Session once while an answer is arriving.
