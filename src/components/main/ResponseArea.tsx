import Icon from '../Icon';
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
  // A capture-only turn has no speech. Both fields clear when the answer enters history.
  const hasExchange = Boolean(streamingQuestion || streamingAnswer);
  const inProgress = isStreamingAnswer && hasExchange;
  const failed = !inProgress && streamingFailed && hasExchange;

  if (!(conversationHistory.length > 1 && selectedTab && isAudio(selectedTab))) {
    // Single-answer view (also the first answer of a Live Audio session while it streams;
    // after a failure aiResponse holds the partial).
    return inProgress
      ? <AIResponseDisplay response={streamingAnswer} language={codeLanguage} streaming />
      : <AIResponseDisplay response={aiResponse} language={codeLanguage} />;
  }

  // User messages contain the full model prompt, not necessarily spoken words.
  const answers = conversationHistory.filter(msg => msg.role === 'assistant').reverse();
  const exchange = (answer: string, speech?: string, state?: 'streaming' | 'latest') => (
    <>
      {answer && (
        <div className="conversation-msg conversation-msg-assistant">
          <div className="conversation-msg-label">
            <Icon name="bot" /> AI
            {state && <span className="conversation-latest-badge">Latest</span>}
          </div>
          <AIResponseDisplay response={answer} language={codeLanguage} streaming={state === 'streaming'} />
        </div>
      )}
      {speech && (
        <div className="conversation-msg conversation-msg-user">
          <div className="conversation-msg-label"><Icon name="mic" /> Interviewer</div>
          <div className="conversation-msg-text">{speech}</div>
        </div>
      )}
    </>
  );

  return (
    <div className="conversation-view">
      {inProgress && (
        <div key="in-progress" className="conversation-pair conversation-pair-streaming">
          {exchange(streamingAnswer, streamingQuestion, 'streaming')}
        </div>
      )}
      {failed && (
        <div key="failed" className="conversation-pair conversation-pair-failed">
          <div className="conversation-failed-note">Answer failed</div>
          {exchange(streamingAnswer, streamingQuestion)}
        </div>
      )}
      {answers.map((answer, pairIdx) => (
        <div key={answers.length - 1 - pairIdx} className="conversation-pair">
          {exchange(answer.content, displayTranscripts[answers.length - 1 - pairIdx],
            pairIdx === 0 && !(inProgress && streamingAnswer) ? 'latest' : undefined)}
        </div>
      ))}
    </div>
  );
}
