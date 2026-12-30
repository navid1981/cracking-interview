import Icon, { type IconName } from '../Icon';
import { getTemplateLabel } from '../../services/prompts';
import type { ModelConfig } from '../../services/modelConfig';
import type { AudioSourceKind } from '../../services/audioTurns';

export type SolvePhase = 'idle' | 'extract' | 'screenshot' | 'capture' | 'audio' | 'asking' | 'error';
export type SolveFlowType = 'text' | AudioSourceKind | null;

interface Props {
  solvePhase: SolvePhase;
  isLoading: boolean;
  answerStarted: boolean;
  solveFlowType: SolveFlowType;
  modelConfig: ModelConfig | null;
  isPaidUser: boolean;
  usingByoKey: boolean;
  /** aiConfig.selected_model */
  selectedModel: string;
  selectedTemplate: string;
}

/** Audio-only turns use a quiet status; captures show both steps until the first token. */
export default function SolveProgress({
  solvePhase, isLoading, answerStarted, solveFlowType, modelConfig, isPaidUser, usingByoKey,
  selectedModel, selectedTemplate,
}: Props) {
  if (!isLoading || answerStarted || solvePhase === 'idle' || solvePhase === 'error') return null;
  if (solveFlowType === 'audio') {
    return <div className="audio-thinking" role="status"><span aria-hidden="true"><Icon name="bot" /></span> Thinking…</div>;
  }
  return (
    <div className="solve-stepper">
      {(() => {
        type Step = { label: string; icon: IconName; key: string };
        let steps: Step[];
        if (solveFlowType === 'screenshot') {
          steps = [
            { label: 'Screenshot', icon: 'camera', key: 'screenshot' },
            { label: 'Asking AI', icon: 'bot', key: 'asking' },
          ];
        } else {
          steps = [
            { label: solveFlowType === 'selection' ? 'Selected Text' : solveFlowType === 'chrome' ? 'Extracting Chrome' : 'Extract',
              icon: solveFlowType === 'selection' ? 'selection' : 'file', key: 'extract' },
            { label: 'Asking AI', icon: 'bot', key: 'asking' },
          ];
        }

        const phaseOrder = ['extract', 'screenshot', 'capture', 'audio', 'asking'];
        const currentIdx = phaseOrder.indexOf(solvePhase);

        const modelName = (() => {
          if (!modelConfig) return '';
          if (!isPaidUser) {
            return usingByoKey ? modelConfig.byo_model.name : modelConfig.free_model.name;
          }
          const found = modelConfig.pro_models.find(m => m.id === selectedModel);
          return found ? found.name : selectedModel;
        })();
        const promptLabel = getTemplateLabel(selectedTemplate);

        return (
          <>
            <div className="stepper-track">
              {steps.map((step, i) => {
                const stepIdx = phaseOrder.indexOf(step.key);
                const isActive = step.key === solvePhase || 
                  (step.key === 'screenshot' && (solvePhase === 'capture' || solvePhase === 'screenshot'));
                const isCompleted = stepIdx < currentIdx && stepIdx >= 0;
                return (
                  <div key={step.key} className="stepper-item-wrapper">
                    {i > 0 && (
                      <div className={`stepper-connector ${isCompleted || isActive ? 'active' : ''}`} />
                    )}
                    <div className={`stepper-step ${isActive ? 'active' : ''} ${isCompleted ? 'completed' : ''}`}>
                      <span className="stepper-icon"><Icon name={step.icon} size={20} /></span>
                      <span className="stepper-label">{step.label}</span>
                    </div>
                  </div>
                );
              })}
            </div>
            {solvePhase === 'asking' && (
              <div className="stepper-info">
                {modelName && (
                  <>
                    <span className="stepper-info-model"><Icon name="spark" size={14} /> {modelName}</span>
                    <span className="stepper-info-divider">·</span>
                  </>
                )}
                <span className="stepper-info-prompt"><Icon name="file" size={14} /> {promptLabel}</span>
              </div>
            )}
          </>
        );
      })()}
    </div>
  );
}
