import Icon from '../Icon';
import { MESSAGE_ACTION_LABELS, type MessageActionKind } from '../../services/messageActions';
import type { SolvePhase } from './SolveProgress';

interface Props {
  message: string;
  isRecordingAudio: boolean;
  solvePhase: SolvePhase;
  messageActions: MessageActionKind[];
  onMessageAction: (kind: MessageActionKind) => void;
}

/** Status and error messages outside the solve stepper, with next-step buttons. */
export default function StatusMessage({ message, isRecordingAudio, solvePhase, messageActions, onMessageAction }: Props) {
  if (!message || (solvePhase !== 'idle' && solvePhase !== 'error')) return null;
  if (isRecordingAudio && message.startsWith('Selected:')) return null;
  const prefix = message.match(/^(❌|⚠️?|✅|🤖)\s*/u);
  const icon = prefix?.[1] === '✅' ? 'check' : prefix?.[1] === '🤖' ? 'bot' : 'alert';
  return (
    <div className="message-box">
      {prefix ? <><Icon name={icon} /> {message.slice(prefix[0].length)}</> : message}
      {messageActions.length > 0 && (
        <div className="message-actions">
          {messageActions.map(kind => (
            <button key={kind} className="message-action-btn" onClick={() => onMessageAction(kind)}>
              {MESSAGE_ACTION_LABELS[kind]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
