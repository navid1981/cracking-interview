import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { getAllTemplates, getTemplateLabel } from '../../services/prompts';
import type { ModelConfig } from '../../services/modelConfig';
import './QuickSelector.css';

interface Props {
  selectedTemplate: string;
  selectedModel: string;
  modelConfig: ModelConfig | null;
  isPaidUser: boolean;
  usingByoKey: boolean;
  onTemplateChange: (id: string) => void;
  onModelChange: (id: string) => void;
  isLoading: boolean;
}

export default function QuickSelector({
  selectedTemplate, selectedModel, modelConfig, isPaidUser, usingByoKey,
  onTemplateChange, onModelChange, isLoading,
}: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const prompt = getTemplateLabel(selectedTemplate).replace(/^📝\s*/, '');
  const fixedModel = usingByoKey ? modelConfig?.byo_model : modelConfig?.free_model;

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div className="quick-selector" ref={root}>
      <button type="button" className="quick-trigger" ref={trigger}
        title={`Prompt: ${prompt} · Change prompt or AI model`}
        aria-label={`Quick settings: ${prompt}`} aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => setOpen(value => !value)}>
        <SlidersHorizontal size={15} aria-hidden="true" />
        <span>{prompt}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="quick-panel" id={id} role="group" aria-label="Quick settings">
          <label>Prompt
            <select value={selectedTemplate} disabled={isLoading} onChange={e => onTemplateChange(e.target.value)}>
              {getAllTemplates().map(({ id, label }) => (
                <option key={id} value={id}>{label.replace(/^📝\s*/, '')}</option>
              ))}
            </select>
          </label>
          <label>AI Model
            <select disabled={isLoading || !modelConfig || !isPaidUser}
              value={isPaidUser ? selectedModel || modelConfig?.default_pro_model || '' : fixedModel?.id ?? ''}
              onChange={e => onModelChange(e.target.value)}>
              {!modelConfig ? <option value="">Loading models…</option> : isPaidUser
                ? modelConfig.pro_models.map(model => <option key={model.id} value={model.id}>{model.name}</option>)
                : <option value={fixedModel?.id}>{fixedModel?.name} · {usingByoKey ? 'Your API key' : 'Free'}</option>}
            </select>
          </label>
          <p>{isLoading ? 'Wait for the current answer to finish.' : 'Changes apply to your next question.'}</p>
        </div>
      )}
    </div>
  );
}
