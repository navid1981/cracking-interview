import AIResponseDisplay from '../AIResponseDisplay';
import { isAudio, type InputSource } from '../../services/inputSources';

interface Props {
  conversationHistory: Array<{ role: string; content: string }>;
  selectedTab: InputSource | null;
  displayTranscripts: string[];
  codeLanguage: string;
  aiResponse: string;
}

/** Live-interview conversation (audio source) or the single AI answer. */
export default function ResponseArea({ conversationHistory, selectedTab, displayTranscripts, codeLanguage, aiResponse }: Props) {
  return (
    conversationHistory.length > 1 && selectedTab && isAudio(selectedTab) ? (
      <div className="conversation-view">
        {(() => {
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
          return pairs.map((pair, pairIdx) => (
            <div key={pairIdx} className="conversation-pair">
              {pairIdx === 0 && <div className="conversation-latest-badge">Latest</div>}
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
          ));
        })()}
      </div>
    ) : (
      <AIResponseDisplay 
        response={aiResponse}
        language={codeLanguage}
      />
    )
  );
}
