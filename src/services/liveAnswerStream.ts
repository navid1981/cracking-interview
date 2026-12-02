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

export type ProxyUsage = { requests_used: number; requests_limit: number; is_paid?: boolean };

/**
 * One Live Audio answer. `streaming` (the "Stream Live Audio answers" setting) picks the command:
 * on → `query_ai_via_proxy_conversation_stream` (no usage block; the caller refreshes counts);
 * off → the old `query_ai_via_proxy_conversation` (throws its `error`; returns its `usage` to apply).
 */
export async function requestLiveAnswer(args: {
  streaming: boolean;
  requestId: string;
  messagesJson: string;
  model: string;
  accessToken: string;
  onDelta: (text: string) => void;
}): Promise<{ text: string; usage?: ProxyUsage }> {
  const { streaming, messagesJson, model, accessToken } = args;
  if (streaming) return { text: await streamConversation(args) };
  const proxyResponse = await invoke<{ response: string; usage?: ProxyUsage; error?: string }>(
    'query_ai_via_proxy_conversation',
    { messagesJson, model, accessToken },
  );
  if (proxyResponse.error) throw new Error(proxyResponse.error);
  return proxyResponse.usage ? { text: proxyResponse.response, usage: proxyResponse.usage } : { text: proxyResponse.response };
}

/** Asks the Rust side to stop that stream. A cancel that arrives before the stream registers leaves a
 * tombstone on the Rust side, so that stream stops as soon as it starts. */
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
