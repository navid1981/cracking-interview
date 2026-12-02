import { describe, it, expect, beforeEach, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

import {
  STREAM_SETTING_KEY,
  appendToQueue,
  cancelConversationStream,
  historyAfterAnswer,
  newRequestId,
  requestLiveAnswer,
  setStreamingEnabled,
  streamConversation,
  streamingEnabled,
} from './liveAnswerStream';

type Handler = (e: { payload: { request_id: string; text: string } }) => void;

const invokeMock = vi.mocked(invoke);
const listenMock = vi.mocked(listen);

beforeEach(() => {
  localStorage.clear();
  invokeMock.mockReset();
  listenMock.mockReset();
});

describe('newRequestId', () => {
  it('returns_unique_ids', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newRequestId()));
    expect(ids.size).toBe(50);
  });
});

describe('appendToQueue', () => {
  it('append_to_queue_joins_and_keeps_one', () => {
    expect(appendToQueue(null, 'first')).toBe('first');
    expect(appendToQueue('first', 'second')).toBe('first second');
    expect(appendToQueue(appendToQueue('a', 'b'), 'c')).toBe('a b c');
    expect(appendToQueue('', 'x')).toBe('x');
  });
});

describe('historyAfterAnswer', () => {
  it('history_after_answer_adds_final_or_nothing', () => {
    const msgs = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'q' },
    ];
    expect(historyAfterAnswer(msgs, 'final answer')).toEqual([
      ...msgs,
      { role: 'assistant', content: 'final answer' },
    ]);
    expect(historyAfterAnswer(msgs, null)).toBeNull();
    // input not mutated
    expect(msgs).toHaveLength(2);
  });
});

describe('streaming setting', () => {
  it('streaming_enabled_defaults_true_and_persists', () => {
    expect(streamingEnabled()).toBe(true);
    setStreamingEnabled(false);
    expect(localStorage.getItem(STREAM_SETTING_KEY)).toBe('false');
    expect(streamingEnabled()).toBe(false);
    setStreamingEnabled(true);
    expect(streamingEnabled()).toBe(true);
  });

  it('streaming_enabled_survives_storage_errors', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(streamingEnabled()).toBe(true);
    expect(() => setStreamingEnabled(false)).not.toThrow();
    get.mockRestore();
    set.mockRestore();
  });
});

describe('streamConversation', () => {
  it('stream_conversation_filters_by_request_id_and_unlistens', async () => {
    let handler: Handler | null = null;
    const unlisten = vi.fn();
    listenMock.mockImplementation(async (_event, h) => {
      handler = h as unknown as Handler;
      return unlisten;
    });
    invokeMock.mockImplementation(async (cmd) => {
      expect(cmd).toBe('query_ai_via_proxy_conversation_stream');
      handler!({ payload: { request_id: 'other', text: 'NO' } });
      handler!({ payload: { request_id: 'r1', text: 'Hel' } });
      handler!({ payload: { request_id: 'r1', text: 'lo' } });
      return 'Hello';
    });

    const deltas: string[] = [];
    const out = await streamConversation({
      requestId: 'r1', messagesJson: '[]', model: 'm', accessToken: 't',
      onDelta: (t) => deltas.push(t),
    });
    expect(out).toBe('Hello');
    expect(deltas).toEqual(['Hel', 'lo']);
    expect(listenMock).toHaveBeenCalledWith('ai_stream_delta', expect.any(Function));
    expect(invokeMock).toHaveBeenCalledWith('query_ai_via_proxy_conversation_stream', {
      requestId: 'r1', messagesJson: '[]', model: 'm', accessToken: 't',
    });
    expect(unlisten).toHaveBeenCalledTimes(1);

    // after reject
    unlisten.mockClear();
    invokeMock.mockRejectedValueOnce('cancelled');
    await expect(streamConversation({
      requestId: 'r2', messagesJson: '[]', model: 'm', accessToken: 't', onDelta: () => {},
    })).rejects.toBe('cancelled');
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it('cancel_conversation_stream_invokes_cancel_and_swallows_errors', async () => {
    invokeMock.mockRejectedValueOnce('boom');
    await expect(cancelConversationStream('r9')).resolves.toBeUndefined();
    expect(invokeMock).toHaveBeenCalledWith('cancel_ai_stream', { requestId: 'r9' });
  });
});

describe('requestLiveAnswer (setting on/off)', () => {
  const base = { requestId: 'r1', messagesJson: '[{"role":"user","content":"q"}]', model: 'm', accessToken: 'tok', onDelta: vi.fn() };

  it('off_uses_the_old_command_and_returns_usage', async () => {
    setStreamingEnabled(false);
    const usage = { requests_used: 3, requests_limit: 10, is_paid: true };
    invokeMock.mockResolvedValueOnce({ response: 'ANSWER', usage });
    const r = await requestLiveAnswer({ ...base, streaming: streamingEnabled() });
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith('query_ai_via_proxy_conversation', {
      messagesJson: base.messagesJson, model: 'm', accessToken: 'tok',
    });
    expect(listenMock).not.toHaveBeenCalled();
    expect(r).toEqual({ text: 'ANSWER', usage });
  });

  it('off_throws_the_response_error', async () => {
    invokeMock.mockResolvedValueOnce({ response: '', error: 'quota' });
    await expect(requestLiveAnswer({ ...base, streaming: false })).rejects.toThrow('quota');
  });

  it('on_uses_the_stream_command_without_usage', async () => {
    expect(streamingEnabled()).toBe(true); // default on
    listenMock.mockResolvedValueOnce(() => {});
    invokeMock.mockResolvedValueOnce('FULL');
    const r = await requestLiveAnswer({ ...base, streaming: streamingEnabled() });
    expect(invokeMock).toHaveBeenCalledWith('query_ai_via_proxy_conversation_stream', {
      requestId: 'r1', messagesJson: base.messagesJson, model: 'm', accessToken: 'tok',
    });
    expect(r).toEqual({ text: 'FULL' });
  });
});
