import AIResponseDisplay from '../AIResponseDisplay';
import { isAudio, type InputSource } from '../../services/inputSources';

interface Props {
  conversationHistory: Array<{ role: string; content: string }>;
  selectedTab: InputSource | null;
  displayTranscripts: string[];
  codeLanguage: string;
  aiResponse: string;
  /** Live Audio answer in progress (streaming): the transcript being answered. Cleared when it finishes. */
  streamingQuestion?: string;
  /** The answer text received so far. */
  streamingAnswer?: string;
  isStreamingAnswer?: boolean;
  /** The streamed answer failed: question + partial stay on screen (not in the history) until the next send / New Session. */
  streamingFailed?: boolean;
}

/** Live-interview conversation (audio source) or the single AI answer. */
export default function ResponseArea({
  conversationHistory, selectedTab, displayTranscripts, codeLanguage, aiResponse,
  streamingQuestion = '', streamingAnswer = '', isStreamingAnswer = false, streamingFailed = false,
}: Props) {
  // In progress only while streaming AND the question is set: App clears the question in the same
  // update that adds the final answer to the history, so the finished answer is never shown twice.
  const inProgress = isStreamingAnswer && streamingQuestion !== '';
  const failed = !inProgress && streamingFailed && streamingQuestion !== '';

  if (!(conversationHistory.length > 1 && selectedTab && isAudio(selectedTab))) {
    // Single-answer view (also the first answer of a Live Audio session while it streams;
    // after a failure aiResponse holds the partial).
    return inProgress
      ? <AIResponseDisplay response={streamingAnswer} language={codeLanguage} streaming />
      : <AIResponseDisplay response={aiResponse} language={codeLanguage} />;
  }

  const visible = conversationHistory.filter(msg => msg.role !== 'system');
  // Group into Q&A pairs (user + assistant), reverse so newest is on top
  // pairIndex maps to displayTranscripts index (0-based)
  const pairs: Array<{ messages: typeof visible; transcriptIdx: number }> = [];
  let userCount = 0;
  for (let i = 0; i < visible.length; i += 2) {
    pairs.push({ messages: visible.slice(i, i + 2), transcriptIdx: userCount });
    userCount++;
  }
  pairs.reverse();

  return (
    <div className="conversation-view">
      {inProgress && (
        <div key="in-progress" className="conversation-pair conversation-pair-streaming">
          <div className="conversation-latest-badge">Latest</div>
          <div className="conversation-msg conversation-msg-user">
            <div className="conversation-msg-label">🎤 Interviewer</div>
            <div className="conversation-msg-text">{streamingQuestion}</div>
          </div>
          {streamingAnswer && (
            <div className="conversation-msg conversation-msg-assistant">
              <div className="conversation-msg-label">🤖 AI</div>
              <AIResponseDisplay response={streamingAnswer} language={codeLanguage} streaming />
            </div>
          )}
        </div>
      )}
      {failed && (
        <div key="failed" className="conversation-pair conversation-pair-failed">
          <div className="conversation-failed-note">Answer failed</div>
          <div className="conversation-msg conversation-msg-user">
            <div className="conversation-msg-label">🎤 Interviewer</div>
            <div className="conversation-msg-text">{streamingQuestion}</div>
          </div>
          {streamingAnswer && (
            <div className="conversation-msg conversation-msg-assistant">
              <div className="conversation-msg-label">🤖 AI</div>
              <AIResponseDisplay response={streamingAnswer} language={codeLanguage} />
            </div>
          )}
        </div>
      )}
      {pairs.map((pair, pairIdx) => (
        <div key={pairs.length - 1 - pairIdx} className="conversation-pair">
          {pairIdx === 0 && !inProgress && <div className="conversation-latest-badge">Latest</div>}
          {pair.messages.map((msg, msgIdx) => (
            <div key={msgIdx} className={`conversation-msg conversation-msg-${msg.role}`}>
              <div className="conversation-msg-label">
                {msg.role === 'user' ? '🎤 Interviewer' : '🤖 AI'}
              </div>
              {msg.role === 'assistant' ? (
                <AIResponseDisplay response={msg.content} language={codeLanguage} />
              ) : (
                <div className="conversation-msg-text">
                  {displayTranscripts[pair.transcriptIdx] || msg.content}
                </div>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
