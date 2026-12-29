// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { useAudioSession } from './useAudioSession';

const events = new Map<string, (e: {payload: unknown}) => void>();
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined) }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, cb: (e: {payload: unknown}) => void) => {
    events.set(name, cb);
    return () => events.delete(name);
  },
}));

let session: ReturnType<typeof useAudioSession>;
let root: ReturnType<typeof createRoot>;
const opts = {
  submit: vi.fn(), message: vi.fn(), recordUsage: vi.fn(async (_seconds: number) => {}),
  credentials: vi.fn(async () => ({ key: 'test', model: 'test', language: 'en', limit: 5400 })),
};
function Probe() { session = useAudioSession(opts); return null; }
const advance = async (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
const emit = (name: string, payload?: unknown) => act(() => { events.get(name)?.({ payload }); });
const say = (text: string, final = true) => emit('live_transcript', { text, is_final: final });
async function connect() {
  await act(async () => session.start());
  emit('live_transcript_connected');
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  root = createRoot(document.createElement('div'));
  act(() => root.render(<Probe />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('does not start on mount, sends at 3+2 seconds, and never resets from UtteranceEnd', async () => {
  expect(invoke).not.toHaveBeenCalled();
  await connect();
  say('first');
  await advance(3000);
  emit('live_transcript_utterance_end');
  expect(session.countdown).toBe(2);
  await advance(1000);
  expect(session.countdown).toBe(1);
  expect(opts.submit).not.toHaveBeenCalled();
  await advance(1000);
  expect(opts.submit).toHaveBeenCalledWith({ transcript: 'first' });
  expect(session.phase).toBe('listening');
  expect(invoke).toHaveBeenCalledTimes(1);
});

it('the shortcut starts when idle, never stops, and sends immediately during countdown', async () => {
  await act(async () => session.shortcut());
  emit('live_transcript_connected');
  act(() => session.shortcut());
  expect(opts.submit).not.toHaveBeenCalled();
  say('question');
  await advance(4000);
  expect(session.countdown).toBe(1);
  act(() => session.shortcut());
  expect(session.countdown).toBeNull();
  expect(opts.submit).toHaveBeenCalledWith({ transcript: 'question' });
  await advance(5000);
  expect(opts.submit).toHaveBeenCalledTimes(1);
  expect(session.phase).toBe('listening');
  expect(invoke).toHaveBeenCalledTimes(1);
});

it.each(['solve', 'shortcut'] as const)('keeps stopped speech for %s without reconnecting', async action => {
  await connect();
  say('first');
  say('last', false);
  await advance(3000);
  await act(async () => { await session.stop(); });
  await advance(6000);
  expect(session.draft.final).toBe('first last');
  expect(opts.submit).not.toHaveBeenCalled();
  act(() => session[action]());
  expect(opts.submit).toHaveBeenCalledWith({ transcript: 'first last' });
  expect(session.phase).toBe('offline');
  expect(session.draft.final).toBe('');
  expect(opts.credentials).toHaveBeenCalledTimes(1);
});

it('bundles pending speech with the capture and does not resend late final results', async () => {
  await connect();
  say('explain this', false);
  await advance(3500);
  const capture = Promise.resolve({ text: 'Chrome' });
  act(() => session.solve(capture));
  expect(opts.submit).toHaveBeenCalledWith({ transcript: 'explain this', capture });
  expect(session.countdown).toBeNull();
  say('Explain this.');
  await advance(6000);
  expect(opts.submit).toHaveBeenCalledTimes(1);
  say('another question');
  act(() => session.solve());
  expect(opts.submit).toHaveBeenLastCalledWith({ transcript: 'another question' });
});

it('warns at five minutes, cancels on speech and disconnects at six minutes even with Auto-Solve off', async () => {
  await connect();
  act(() => session.setAutoSolve(false));
  expect(localStorage.getItem('audio_auto_solve')).toBe('false');
  await advance(300000);
  expect(session.idleWarning).toBe(60);
  say('still here');
  expect(session.idleWarning).toBeNull();
  await advance(360000);
  expect(opts.submit).not.toHaveBeenCalled();
  expect(session.phase).toBe('offline');
  expect(opts.recordUsage).toHaveBeenCalledWith(660);
  expect(invoke).toHaveBeenCalledWith('stop_live_transcription');
  await advance(30000);
  expect(opts.credentials).toHaveBeenCalledTimes(1);
});

it('keeps the quota and draft across a dropped connection and counts only connected seconds', async () => {
  opts.credentials.mockResolvedValueOnce({ key: 'test', model: 'test', language: 'en', limit: 12 });
  await connect();
  await advance(4000);
  say('before');
  emit('live_transcript_error', 'offline');
  expect(session.phase).toBe('reconnecting');
  await advance(1000);
  expect(invoke).toHaveBeenLastCalledWith('start_live_transcription', expect.objectContaining({ maxSessionSecs: 8 }));
  emit('live_transcript_connected');
  say('after');
  await advance(8000);
  expect(opts.submit).toHaveBeenCalledWith({ transcript: 'before after' });
  expect(session.phase).toBe('offline');
  expect(opts.recordUsage).toHaveBeenCalledWith(12);
});

it('stops once on source change and cancels pending retries', async () => {
  await connect();
  await advance(2000);
  emit('live_transcript_error', 'lost');
  await act(async () => { await session.stop(); await session.stop(); });
  await advance(10000);
  expect(opts.credentials).toHaveBeenCalledTimes(1);
  expect(opts.recordUsage).toHaveBeenCalledTimes(1);
});

it('ignores delayed credentials after leaving audio', async () => {
  let resolve!: (result: Awaited<ReturnType<typeof opts.credentials>>) => void;
  opts.credentials.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await act(async () => session.start());
  await act(async () => { await session.stop(); });
  await act(async () => resolve({ key: 'late', model: 'test', language: 'en', limit: 5400 }));
  expect(invoke).not.toHaveBeenCalled();
});

it('bounds automatic retries and never reconnects after a native timeout', async () => {
  await connect();
  for (const delay of [1000, 2000, 4000]) {
    emit('live_transcript_error', 'offline');
    await advance(delay);
  }
  emit('live_transcript_error', 'offline');
  await advance(30000);
  expect(session.phase).toBe('offline');
  expect(opts.credentials).toHaveBeenCalledTimes(4);
  await connect();
  await advance(3000);
  emit('live_transcript_limit', false);
  await advance(30000);
  expect(session.phase).toBe('offline');
  expect(opts.credentials).toHaveBeenCalledTimes(5);
  expect(opts.recordUsage).toHaveBeenCalledWith(3);
});

it('disconnects on exit without sending the pending question or billing twice', async () => {
  await connect();
  say('unfinished');
  await advance(3750);
  await act(async () => { await session.stop(); });
  emit('live_transcript_error', 'late');
  await advance(10000);
  expect(opts.submit).not.toHaveBeenCalled();
  expect(opts.recordUsage).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenLastCalledWith('stop_live_transcription');
  expect(session.phase).toBe('offline');
});
