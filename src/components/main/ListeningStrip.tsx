import LiveTranscript from '../LiveTranscript';
import HotkeyKeys from '../HotkeyKeys';
import type { HotkeysConfig } from '../../services/hotkeys';

interface Props {
  isRecordingAudio: boolean;
  isLiveTranscribing: boolean;
  audioSeconds: number;
  idleWarning?: number | null;
  autoSolve?: boolean;
  onAutoSolve?: (enabled: boolean) => void;
  hotkeys?: HotkeysConfig | null;
  isMac?: boolean;
  liveTranscriptInterim: string;
  liveTranscriptFinal: string;
  silenceCountdown: number | null;
  conversationHistory: Array<{ role: string; content: string }>;
  onClearConversation: () => void;
  /** Shown under the live transcript, e.g. when the prompt lacks {INTERVIEW_LANGUAGE}. */
  languageTip?: string | null;
}

/** Listening status, live transcript and the conversation controls above the main content. */
export default function ListeningStrip({
  isRecordingAudio, isLiveTranscribing, audioSeconds, liveTranscriptInterim, liveTranscriptFinal,
  silenceCountdown, conversationHistory, onClearConversation, languageTip,
  idleWarning, autoSolve, onAutoSolve, hotkeys, isMac,
}: Props) {
  const remaining = [Math.floor(audioSeconds / 3600), Math.floor(audioSeconds / 60) % 60, audioSeconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
  return (
    <>
    {isRecordingAudio && !isLiveTranscribing && (
      <div className="message-box" style={{ margin: '0 20px 12px 20px' }}>
        🎧 Listening to system audio… <strong>{audioSeconds}s</strong>
      </div>
    )}

    {isLiveTranscribing && (
      <div style={{ margin: '0 20px 12px 20px' }}>
        <div className="audio-session-row">
          <span style={{ color: audioSeconds <= 300 ? 'var(--ph-orange)' : undefined }}>
            {audioSeconds <= 300 && '⚠ '}{remaining} remaining
          </span>
          <label>Auto-Solve
            <input type="checkbox" role="switch" checked={autoSolve ?? true}
              onChange={e => onAutoSolve?.(e.target.checked)} />
          </label>
        </div>
        {idleWarning != null && <div role="status" style={{ color: 'var(--ph-orange)' }}>
          No speech detected. Disconnecting in {idleWarning}s.
        </div>}
        {hotkeys && <div className="audio-session-row audio-captures">
          {([[hotkeys.text, 'Chrome'], [hotkeys.screenshot, 'Display'], [hotkeys.capture_selection, 'Selection']] as const)
            .map(([key, label]) => key && <span key={label}>
              <HotkeyKeys hotkey={key} isMac={!!isMac} size="compact" /> {label}
            </span>)}
        </div>}
        <LiveTranscript
          interimText={liveTranscriptInterim}
          finalText={liveTranscriptFinal}
          isTranscribing={isLiveTranscribing}
          silenceCountdown={silenceCountdown}
        />
        {languageTip && <div className="listening-tip">{languageTip}</div>}
      </div>
    )}

    {conversationHistory.length > 0 && (
      <div className="conversation-controls" style={{ margin: '0 20px 8px 20px', display: 'flex', gap: '8px', alignItems: 'center' }}>
        <span style={{ fontSize: '12px', color: '#888' }}>
          {Math.floor(conversationHistory.filter(m => m.role === 'user').length)} exchange{conversationHistory.filter(m => m.role === 'user').length !== 1 ? 's' : ''} in this session
        </span>
        <button
          onClick={onClearConversation}
          className="new-session-btn"
          title="Clear conversation and start fresh"
        >
          New Session
        </button>
      </div>
    )}
    </>
  );
}
