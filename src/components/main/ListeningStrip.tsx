import Icon from '../Icon';
import { useEffect, useId, useRef, useState } from 'react';
import LiveTranscript from '../LiveTranscript';

interface Props {
  audioSelected: boolean;
  sessionLimit?: number;
  connectionStatus?: string;
  isLiveTranscribing: boolean;
  audioSeconds: number;
  idleWarning?: number | null;
  autoSolve?: boolean;
  solveHotkey?: string;
  onAutoSolve?: (enabled: boolean) => void;
  liveTranscriptInterim: string;
  liveTranscriptFinal: string;
  silenceCountdown: number | null;
  conversationHistory: Array<{ role: string; content: string }>;
  onClearConversation: () => void;
  /** Shown under the live transcript, e.g. when the prompt lacks {INTERVIEW_LANGUAGE}. */
  languageTip?: string | null;
}

function AutoSolveHelp({ shortcut }: { shortcut?: string }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!anchor.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div className="auto-solve-help" ref={anchor}>
      <button type="button" className="mode-help-btn" aria-label="How Auto-Solve works"
        aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}>
        <Icon name="info" />
      </button>
      {open && (
        <div className="auto-solve-popover" id={id} role="note">
          <strong>How Auto-Solve works</strong>
          <p>After 3 seconds of silence, a 2-second countdown starts. At 5 seconds, your transcript goes to AI. If speech resumes, the countdown resets.</p>
          <p>Click <strong>Solve</strong>{shortcut && <> or press <kbd>{shortcut}</kbd></>} to send immediately. With Auto-Solve off, you send each transcript manually.</p>
        </div>
      )}
    </div>
  );
}

/** Listening status, live transcript and the conversation controls above the main content. */
export default function ListeningStrip({
  audioSelected, sessionLimit, connectionStatus, isLiveTranscribing, audioSeconds, liveTranscriptInterim, liveTranscriptFinal,
  silenceCountdown, conversationHistory, onClearConversation, languageTip,
  idleWarning, autoSolve, onAutoSolve, solveHotkey,
}: Props) {
  if (!audioSelected) return null;
  const exchanges = conversationHistory.filter(message => message.role === 'user').length;
  const remaining = Number.isFinite(audioSeconds)
    ? [Math.floor(audioSeconds / 3600), Math.floor(audioSeconds / 60) % 60, audioSeconds % 60]
      .map(n => String(n).padStart(2, '0')).join(':') : '--:--:--';
  return (
      <div className="listening-strip">
        <div className="audio-session-row">
          <span style={{ color: audioSeconds <= 300 ? 'var(--ph-orange)' : undefined }}
            title={sessionLimit ? `Up to ${Math.ceil(sessionLimit / 60)} minutes per session, subject to your remaining monthly audio allowance.` : undefined}>
            {audioSeconds <= 300 && <Icon name="alert" />}{remaining} session remaining
          </span>
          <div className="auto-solve-controls">
            {exchanges > 0 && (
              <button type="button" className="new-session-btn" onClick={onClearConversation}
                title={`${exchanges} exchange${exchanges === 1 ? '' : 's'} in this session. Clear conversation and start fresh.`}>
                New Session
              </button>
            )}
            <label>Auto-Solve
              <span className="toggle-switch">
                <input type="checkbox" role="switch" checked={autoSolve ?? true}
                  onChange={e => onAutoSolve?.(e.target.checked)} />
                <span className="toggle-switch-slider" />
              </span>
            </label>
            <AutoSolveHelp shortcut={solveHotkey} />
          </div>
        </div>
        {idleWarning != null && <div role="status" style={{ color: 'var(--ph-orange)' }}>
          No speech detected. Disconnecting in {idleWarning}s.
        </div>}
        {connectionStatus && <div role="status">{connectionStatus}</div>}
        {(isLiveTranscribing || liveTranscriptFinal || liveTranscriptInterim) && <LiveTranscript
          interimText={liveTranscriptInterim}
          finalText={liveTranscriptFinal}
          isTranscribing={isLiveTranscribing}
          silenceCountdown={silenceCountdown}
        />}
        {isLiveTranscribing && languageTip && <div className="listening-tip">{languageTip}</div>}
      </div>
  );
}
