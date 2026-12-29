import LiveTranscript from '../LiveTranscript';

interface Props {
  audioSelected: boolean;
  sessionLimit?: number;
  connectionStatus?: string;
  isLiveTranscribing: boolean;
  audioSeconds: number;
  idleWarning?: number | null;
  autoSolve?: boolean;
  onAutoSolve?: (enabled: boolean) => void;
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
  audioSelected, sessionLimit, connectionStatus, isLiveTranscribing, audioSeconds, liveTranscriptInterim, liveTranscriptFinal,
  silenceCountdown, conversationHistory, onClearConversation, languageTip,
  idleWarning, autoSolve, onAutoSolve,
}: Props) {
  const remaining = Number.isFinite(audioSeconds)
    ? [Math.floor(audioSeconds / 3600), Math.floor(audioSeconds / 60) % 60, audioSeconds % 60]
      .map(n => String(n).padStart(2, '0')).join(':') : '--:--:--';
  return (
    <>
    {audioSelected && (
      <div style={{ margin: '0 20px 12px 20px' }}>
        <div className="audio-session-row">
          <span style={{ color: audioSeconds <= 300 ? 'var(--ph-orange)' : undefined }}
            title={sessionLimit ? `Up to ${Math.ceil(sessionLimit / 60)} minutes per session, subject to your remaining monthly audio allowance.` : undefined}>
            {audioSeconds <= 300 && '⚠ '}{remaining} session remaining
          </span>
          <label>Auto-Solve
            <input type="checkbox" role="switch" checked={autoSolve ?? true}
              onChange={e => onAutoSolve?.(e.target.checked)} />
          </label>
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
