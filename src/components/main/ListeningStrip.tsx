import LiveTranscript from '../LiveTranscript';

interface Props {
  isRecordingAudio: boolean;
  isLiveTranscribing: boolean;
  audioSeconds: number;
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
}: Props) {
  return (
    <>
    {isRecordingAudio && !isLiveTranscribing && (
      <div className="message-box" style={{ margin: '0 20px 12px 20px' }}>
        🎧 Listening to system audio… <strong>{audioSeconds}s</strong> (press Stop & Solve / Audio hotkey to send)
      </div>
    )}

    {isLiveTranscribing && (
      <div style={{ margin: '0 20px 12px 20px' }}>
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
