import { getTemplateLabel } from '../../services/prompts';
import type { ModelConfig } from '../../services/modelConfig';

export type SolvePhase = 'idle' | 'extract' | 'screenshot' | 'capture' | 'audio' | 'asking' | 'error';
export type SolveFlowType = 'text' | 'screenshot' | 'audio' | null;

interface Props {
  solvePhase: SolvePhase;
  isLoading: boolean;
  isRecordingAudio: boolean;
  solveFlowType: SolveFlowType;
  modelConfig: ModelConfig | null;
  isPaidUser: boolean;
  usingByoKey: boolean;
  /** aiConfig.selected_model */
  selectedModel: string;
  selectedTemplate: string;
}

/** Progress stepper during a solve (2 steps; disappears when the AI responds). */
export default function SolveProgress({
  solvePhase, isLoading, isRecordingAudio, solveFlowType, modelConfig, isPaidUser, usingByoKey,
  selectedModel, selectedTemplate,
}: Props) {
  if (!(solvePhase !== 'idle' && solvePhase !== 'error' && isLoading && !isRecordingAudio)) return null;
  return (
    <div className="solve-stepper">
      {(() => {
        type Step = { label: string; icon: string; key: string };
        let steps: Step[];
        if (solveFlowType === 'audio') {
          steps = [
            { label: 'Listen', icon: '🎧', key: 'audio' },
            { label: 'Asking AI', icon: '🤖', key: 'asking' },
          ];
        } else if (solveFlowType === 'screenshot') {
          steps = [
            { label: 'Screenshot', icon: '📸', key: 'screenshot' },
            { label: 'Asking AI', icon: '🤖', key: 'asking' },
          ];
        } else {
          steps = [
            { label: 'Extract', icon: '📝', key: 'extract' },
            { label: 'Asking AI', icon: '🤖', key: 'asking' },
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
                      <span className="stepper-icon">{step.icon}</span>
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
                    <span className="stepper-info-model">🧠 {modelName}</span>
                    <span className="stepper-info-divider">·</span>
                  </>
                )}
                <span className="stepper-info-prompt">📋 {promptLabel}</span>
              </div>
            )}
          </>
        );
      })()}
    </div>
  );
}
