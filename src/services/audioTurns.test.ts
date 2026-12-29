import { expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { audioPayload, captureAudioContext, SpeechBuffer, TurnQueue } from './audioTurns';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

it('sends images only for the new turn without changing stored history', () => {
  const history = [
    { role: 'system', content: 'instruction' }, { role: 'user', content: 'prior' },
    { role: 'assistant', content: 'answer' }, { role: 'user', content: 'explain this' },
  ];
  const payload = JSON.parse(audioPayload(history, 'image'));
  expect(payload.slice(0, 3)).toEqual(history.slice(0, 3));
  expect(payload[3].content).toEqual([
    { type: 'text', text: 'explain this' }, { type: 'image_url', image_url: { url: 'image' } },
  ]);
  expect(history[3].content).toBe('explain this');
  const previous = { question: history[1], image: 'previous-image' };
  expect(JSON.parse(audioPayload(history, undefined, previous))[1].content[1].image_url.url).toBe('previous-image');
  expect(audioPayload(history, 'new-image', previous)).not.toContain('previous-image');
  expect(audioPayload(history.slice(2), undefined, previous)).not.toContain('previous-image');
});

it('uses word timestamps to avoid repeating an interim or dropping the next question', () => {
  const speech = new SpeechBuffer();
  speech.receive('twenty one', false, [{ start: 0, end: 1, word: '21' }]);
  expect(speech.take()).toBe('twenty one');
  speech.receive('21. Why?', true, [
    { start: 0, end: 1, word: '21' }, { start: 1.1, end: 1.4, word: 'why', punctuated_word: 'Why?' },
  ]);
  expect(speech.take()).toBe('Why?');
});

it('combines speech with a slow capture before later turns, including non-streamed answers', async () => {
  const queue = new TurnQueue();
  const send = vi.fn(async () => {});
  const fail = vi.fn();
  let finish!: (data: {text: string; image: string}) => void;
  const capture = new Promise<{text: string; image: string}>(resolve => { finish = resolve; });
  void queue.push({ transcript: 'why', capture }, send, fail);
  const last = queue.push({ transcript: 'follow-up' }, send, fail);
  finish({ text: 'code', image: 'jpg' });
  await last;
  expect(send.mock.calls).toEqual([['why\n\ncode', 'jpg'], ['follow-up', undefined]]);
  expect(fail).not.toHaveBeenCalled();
});

it('reports capture failure with the draft and cancels queued turns on New Session', async () => {
  const queue = new TurnQueue();
  const send = vi.fn(async () => {});
  const fail = vi.fn();
  await queue.push({ transcript: 'help', capture: Promise.reject('offline') }, send, fail);
  expect(fail).toHaveBeenCalledWith('offline', 'help');
  const pending = queue.push({ transcript: 'old' }, send, fail);
  queue.clear();
  await pending;
  expect(send).not.toHaveBeenCalled();
});

it('captures the active Chrome tab and includes its image for drawings', async () => {
  vi.mocked(invoke).mockResolvedValueOnce('tab').mockResolvedValueOnce({ text: 'page', drawn: [{}] })
    .mockResolvedValueOnce('jpeg');
  expect(await captureAudioContext('text')).toEqual({ text: '[Chrome content]\npage', image: 'jpeg' });
  expect(invoke).toHaveBeenCalledWith('extract_tab_text', { tabId: 'tab' });
  expect(invoke).toHaveBeenCalledWith('audio_tab_image', { tabId: 'tab' });
});
