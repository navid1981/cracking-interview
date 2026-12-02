// Live Audio answer streaming: request ids, the one-slot send queue, history update after an answer,
// the per-machine "Stream Live Audio answers" setting, and the Tauri stream command wrapper.

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { ChatMessage } from './conversationHistory';

let requestCounter = 0;

/** Unique id per send; deltas and results are matched against it. */
export function newRequestId(): string {
  requestCounter += 1;
  const rand = Math.random().toString(36).slice(2, 10);
  return `live-${Date.now().toString(36)}-${requestCounter}-${rand}`;
}

/** Queue of at most one waiting transcript: a second one is appended to the first with a space. */
export function appendToQueue(queued: string | null, transcript: string): string {
  if (!queued) return transcript;
  return `${queued} ${transcript}`;
}

/** History after an answer: the final text is added; `null` (error / cancelled) means save nothing. */
export function historyAfterAnswer(messages: ChatMessage[], finalText: string | null): ChatMessage[] | null {
  if (finalText === null) return null;
  return [...messages, { role: 'assistant', content: finalText }];
}

type DeltaPayload = { request_id: string; text: string };

/**
 * Streams one Live Audio answer. Calls `onDelta` with each new piece for this request id only and
 * resolves with the full final text (rejects with the command's error string). Always unlistens.
 */
export async function streamConversation(args: {
  requestId: string;
  messagesJson: string;
  model: string;
  accessToken: string;
  onDelta: (text: string) => void;
}): Promise<string> {
  const { requestId, messagesJson, model, accessToken, onDelta } = args;
  const unlisten = await listen<DeltaPayload>('ai_stream_delta', (event) => {
    if (event.payload?.request_id === requestId) onDelta(event.payload.text);
  });
  try {
    return await invoke<string>('query_ai_via_proxy_conversation_stream', {
      requestId,
      messagesJson,
      model,
      accessToken,
    });
  } finally {
    unlisten();
  }
}

/** Asks the Rust side to stop that stream. Best effort: a cancel before the stream registers is lost. */
export async function cancelConversationStream(requestId: string): Promise<void> {
  try {
    await invoke('cancel_ai_stream', { requestId });
  } catch {
    // ignore — the caller already treats the request as no longer current
  }
}

export const STREAM_SETTING_KEY = 'stream_live_answers';

/** "Stream Live Audio answers" — default on, stored per machine. */
export function streamingEnabled(): boolean {
  try {
    return localStorage.getItem(STREAM_SETTING_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setStreamingEnabled(on: boolean): void {
  try {
    localStorage.setItem(STREAM_SETTING_KEY, on ? 'true' : 'false');
  } catch {
    // storage blocked — the setting just won't persist
  }
}
