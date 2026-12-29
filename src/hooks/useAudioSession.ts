import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { SpeechBuffer, type AudioTurn, type SpeechWord } from '../services/audioTurns';
import { maxSessionSecsArg } from '../services/liveAudio';

type Options = {
  credentials: () => Promise<{ key: string; model: string; language: string; limit: number } | null>;
  submit: (turn: AudioTurn) => void;
  recordUsage: (seconds: number) => Promise<void>;
  message: (text: string) => void;
};

const AUTO = 'audio_auto_solve';
const RETRIES = [1000, 2000, 4000];
const IDLE_LIMIT = 360;
type Phase = 'offline' | 'connecting' | 'listening' | 'reconnecting';

function newSession() {
  return {
    max: Infinity, spent: 0, connectedAt: 0, speechAt: 0, pendingAt: 0,
    retries: 0, retry: 0, timer: 0, native: false, speech: new SpeechBuffer(), lastWord: 0,
  };
}

export function useAudioSession(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const active = useRef<ReturnType<typeof newSession> | null>(null);
  const stoppedDraft = useRef('');
  const closing = useRef(Promise.resolve());
  const [phase, setPhase] = useState<Phase>('offline');
  const [auto, setAuto] = useState(() => localStorage.getItem(AUTO) !== 'false');
  const autoRef = useRef(auto);
  const [remaining, setRemaining] = useState(0);
  const [idleWarning, setIdleWarning] = useState<number | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [draft, setDraft] = useState({ final: '', interim: '' });

  function setAutoSolve(value: boolean) {
    autoRef.current = value;
    setAuto(value);
    localStorage.setItem(AUTO, String(value));
    setCountdown(null);
  }

  function clearDraft() {
    const session = active.current;
    if (session) session.pendingAt = 0;
    setCountdown(null);
    setDraft({ final: '', interim: '' });
    const text = session?.speech.take() ?? stoppedDraft.current;
    stoppedDraft.current = '';
    return text;
  }

  function restore(text: string) {
    const session = active.current;
    if (!text) return;
    if (!session) {
      stoppedDraft.current = [text, stoppedDraft.current].filter(Boolean).join(' ');
      setDraft({ final: stoppedDraft.current, interim: '' });
      return;
    }
    session.speech.final = [text, session.speech.final].filter(Boolean).join(' ');
    setDraft({ final: session.speech.final, interim: session.speech.interim });
  }

  function solve(capture?: AudioTurn['capture'], kind?: AudioTurn['kind']) {
    const transcript = clearDraft();
    if (transcript || capture) latest.current.submit({ transcript, capture, kind });
  }

  function shortcut() {
    if (active.current || stoppedDraft.current) solve();
    else start();
  }

  function pauseClock(s: ReturnType<typeof newSession>) {
    if (s.connectedAt) s.spent += Math.max(0, Date.now() - s.connectedAt);
    s.connectedAt = 0;
  }

  function stop(reason?: string) {
    const s = active.current;
    if (!s) return closing.current;
    active.current = null;
    window.clearTimeout(s.retry);
    window.clearInterval(s.timer);
    pauseClock(s);
    setPhase('offline');
    setIdleWarning(null);
    setCountdown(null);
    stoppedDraft.current = s.speech.take();
    setDraft({ final: stoppedDraft.current, interim: '' });
    if (reason) latest.current.message(reason);
    const seconds = Math.min(s.max, Math.ceil(s.spent / 1000));
    const usage = seconds > 0 ? latest.current.recordUsage(seconds) : Promise.resolve();
    const shutdown = s.native ? invoke('stop_live_transcription').catch(error => {
      if (!String(error).includes('No active transcription')) latest.current.message(`Could not stop listening: ${error}`);
    }) : Promise.resolve();
    closing.current = Promise.allSettled([closing.current, usage, shutdown]).then(() => {});
    return closing.current;
  }

  function tick() {
    const s = active.current;
    if (!s || !s.speechAt) return;
    const now = Date.now();
    const elapsed = s.spent + (s.connectedAt ? now - s.connectedAt : 0);
    const left = s.max - Math.floor(elapsed / 1000);
    const idle = IDLE_LIMIT - Math.floor((now - s.speechAt) / 1000);
    if (left <= 0 || idle <= 0) {
      finishLimit(left > 0);
      return;
    }
    setRemaining(left);
    setIdleWarning(idle <= 60 ? idle : null);
    if (!autoRef.current || !s.pendingAt || !s.connectedAt) return;
    const silence = now - s.pendingAt;
    if (silence >= 5000) solve();
    else setCountdown(silence >= 3000 ? Math.ceil((5000 - silence) / 1000) : null);
  }

  function finishLimit(idle: boolean) {
    if (autoRef.current && active.current?.pendingAt) solve();
    void stop(idle ? 'Disconnected after 6 minutes without speech.' : 'Audio session limit reached.');
  }

  function disconnected(reason: string) {
    const s = active.current;
    if (!s || s.retry) return;
    s.native = false;
    pauseClock(s);
    tick();
    if (active.current !== s) return;
    if (s.retries >= RETRIES.length) {
      void stop(`Disconnected: ${reason}`);
      return;
    }
    setPhase('reconnecting');
    setCountdown(null);
    // A new Deepgram socket starts a new interim segment.
    const pending = s.speech.take();
    s.speech = new SpeechBuffer();
    s.lastWord = 0;
    s.speech.final = pending;
    setDraft({ final: pending, interim: '' });
    s.retry = window.setTimeout(() => {
      s.retry = 0;
      void connect(s);
    }, RETRIES[s.retries++]);
  }

  async function connect(s: ReturnType<typeof newSession>) {
    try {
      await closing.current;
      if (active.current !== s) return;
      const credentials = await latest.current.credentials();
      if (active.current !== s) return;
      if (!credentials) {
        if (s.retries) disconnected('Cannot reconnect to Deepgram.');
        else void stop();
        return;
      }
      s.max = Math.min(s.max, credentials.limit);
      const left = s.max - Math.floor(s.spent / 1000);
      if (left <= 0) { void stop('Audio limit reached.'); return; }
      s.native = true;
      await invoke('start_live_transcription', {
        deepgramKey: credentials.key, model: credentials.model,
        language: credentials.language, maxSessionSecs: maxSessionSecsArg(left),
      });
    } catch (error) {
      if (active.current === s) disconnected(String(error));
    }
  }

  function start() {
    if (active.current) return;
    const session = newSession();
    session.speech.final = stoppedDraft.current;
    stoppedDraft.current = '';
    active.current = session;
    setPhase('connecting');
    latest.current.message('');
    session.timer = window.setInterval(tick, 250);
    void connect(session);
  }

  useEffect(() => {
    const listeners = [
      listen('live_transcript_connected', () => {
        const s = active.current;
        if (!s?.native || s.connectedAt) return;
        s.connectedAt = Date.now();
        s.speechAt ||= s.connectedAt;
        setPhase('listening');
        latest.current.message('');
        tick();
      }),
      listen<string>('live_transcript_error', e => {
        if (active.current?.native) disconnected(e.payload);
      }),
      listen<boolean>('live_transcript_limit', e => {
        if (!active.current?.connectedAt) return;
        active.current.native = false;
        finishLimit(e.payload);
      }),
      listen<{text: string; is_final: boolean; words?: SpeechWord[]}>('live_transcript', ({ payload }) => {
        const s = active.current;
        if (!s?.connectedAt || !payload.text.trim()) return;
        s.retries = 0;
        s.speechAt = Date.now();
        setIdleWarning(null);
        const end = payload.words?.[payload.words.length - 1]?.end ?? 0;
        const fresh = s.speech.receive(payload.text, payload.is_final, payload.words);
        if (fresh && (!end || end > s.lastWord)) {
          s.pendingAt = s.speechAt;
          setCountdown(null);
        }
        s.lastWord = Math.max(s.lastWord, end);
        setDraft({ final: s.speech.final, interim: s.speech.interim });
      }),
    ];
    return () => {
      listeners.forEach(unlisten => void unlisten.then(fn => fn()));
      void stop();
    };
  }, []);

  return { phase, auto, setAutoSolve, countdown, remaining, idleWarning, draft,
    start, stop, solve, shortcut, clearDraft, restore, active: () => !!active.current };
}
