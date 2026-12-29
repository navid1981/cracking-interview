import { invoke } from '@tauri-apps/api/core';
import type { ChatMessage } from './conversationHistory';

export type Attachment = { text: string; image?: string };
export type AudioSourceKind = 'audio' | 'chrome' | 'screenshot' | 'selection';
export type AudioTurn = { transcript: string; capture?: Promise<Attachment>; kind?: AudioSourceKind };

export async function captureAudioContext(mode: 'text' | 'screenshot'): Promise<Attachment> {
  if (mode === 'screenshot') {
    const image = await invoke<string>('audio_display_image');
    return { text: '[Display screenshot] Answer using the attached display. Include relevant details for follow-up questions.', image };
  }
  const tabId = await invoke<string>('audio_chrome_tab');
  const page = await invoke<{ text: string; images: unknown[]; drawn: unknown[] }>('extract_tab_text', { tabId });
  const text = page.text.trim();
  const image = !text || page.images?.length || page.drawn?.length
    ? await invoke<string>('audio_tab_image', { tabId }) : undefined;
  return { text: `[Chrome content]\n${text}`, image };
}

export type RecentImage = { question: ChatMessage; image: string };

// Reuse at most one image for follow-ups. Do not put base64 into chat text or summaries.
export function audioPayload(messages: ChatMessage[], image?: string, previous?: RecentImage) {
  return JSON.stringify(messages.map((message, index) => {
    const url = index === messages.length - 1 ? image :
      !image && previous?.question === message ? previous.image : undefined;
    if (!url) return message;
    return { role: message.role, content: [
      { type: 'text', text: message.content }, { type: 'image_url', image_url: { url } },
    ] };
  }));
}

// Capture starts at keypress. Resolve each turn in submission order, including failed captures.
export class TurnQueue {
  private tail = Promise.resolve();
  private generation = 0;

  clear() {
    this.generation++;
    this.tail = Promise.resolve();
  }

  push(turn: AudioTurn, send: (text: string, image?: string) => Promise<void>,
       fail: (error: unknown, transcript: string) => void, onStart?: () => void) {
    const generation = this.generation;
    const ready = Promise.resolve(turn.capture).then(
      attachment => ({ attachment }), error => ({ error }),
    );
    this.tail = this.tail.then(async () => {
      if (generation !== this.generation) return;
      onStart?.();
      const result = await ready;
      if (generation !== this.generation) return;
      if ('error' in result) return fail(result.error, turn.transcript);
      const text = [turn.transcript, result.attachment?.text].filter(Boolean).join('\n\n');
      await send(text, result.attachment?.image);
    }).catch(error => {
      if (generation === this.generation) fail(error, turn.transcript);
    });
    return this.tail;
  }
}

export type SpeechWord = { start: number; end: number; word: string; punctuated_word?: string | null };

// Interim text can be revised, split, or formatted differently in the final event.
export class SpeechBuffer {
  final = '';
  interim = '';
  private submitted = 0;
  private submittedUntil = 0;
  private interimEnd = 0;

  receive(text: string, final: boolean, words: SpeechWord[] = []) {
    let fresh = text;
    if (this.submittedUntil && words.length) {
      const remaining = words.filter(w => (w.start + w.end) / 2 > this.submittedUntil);
      if (remaining.length !== words.length) {
        fresh = remaining.map(w => w.punctuated_word || w.word).join(' ');
      }
    } else if (this.submitted) fresh = text.trim().split(/\s+/).slice(this.submitted).join(' ');
    this.interimEnd = final ? 0 : words[words.length - 1]?.end ?? 0;
    if (final) {
      this.final = [this.final, fresh].filter(Boolean).join(' ');
      this.submitted = 0;
      this.interim = '';
    } else this.interim = fresh;
    return !!fresh;
  }

  take() {
    const text = [this.final, this.interim].filter(Boolean).join(' ').trim();
    if (this.interim) {
      this.submitted += this.interim.trim().split(/\s+/).length;
      this.submittedUntil = Math.max(this.submittedUntil, this.interimEnd);
    }
    this.final = this.interim = '';
    return text;
  }
}
