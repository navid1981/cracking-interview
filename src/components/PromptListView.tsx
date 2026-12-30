import Icon from './Icon';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getAllTemplates, CustomPromptsManager, PromptTemplate, newCustomPrompt, getDefaultSystemPromptForTemplate, getDefaultUserTemplate } from '../services/prompts';
import { getVariables, getChosenValues, summarizeVariables, summarizeDocuments } from '../services/variables';
import { checkNewPrompt, MAX_CUSTOM_PROMPTS } from '../services/newPromptRules';
import './PromptListView.css';

interface PromptListViewProps {
  selectedTemplate: string;
  onSelectTemplate: (templateId: string) => void;
  onEditPrompt: (templateId: string) => void;
  onOpenDocuments: () => void;
  onOpenVariables: () => void;
  /** Uploaded documents (placeholder name + file name) for the summary rows. */
  documents: Array<{ name: string; file_name: string }>;
  variablesVersion: number;
  /** Opens the AI builder for a (validated) new prompt name. */
  onCreateWithAI: (name: string) => void;
  /** Shown as a confirmation before the builder opens; null = no cost to mention. */
  aiCostNotice: string | null;
  /** When set, Create with AI cannot start (e.g. models not loaded, not signed in); shown instead of starting. */
  aiBlockedMessage?: string | null;
}

export default function PromptListView({
  selectedTemplate,
  onSelectTemplate,
  onEditPrompt,
  onOpenDocuments,
  onOpenVariables,
  documents,
  variablesVersion,
  onCreateWithAI,
  aiCostNotice,
  aiBlockedMessage = null,
}: PromptListViewProps) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const variablesSummary = useMemo(() => summarizeVariables(getVariables(), getChosenValues()), [variablesVersion]);
  const documentsSummary = summarizeDocuments(documents);
  const [templates, setTemplates] = useState(getAllTemplates);
  const [menu, setMenu] = useState<{ id: string; above: boolean } | null>(null);
  const openActions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: Event) => {
      if (!openActions.current?.contains(event.target as Node)) setMenu(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      openActions.current?.querySelector('button')?.focus();
      setMenu(null);
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [menu]);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showRestoreConfirm, setShowRestoreConfirm] = useState(false);
  const [showRenameDialog, setShowRenameDialog] = useState(false);
  const [showDuplicateDialog, setShowDuplicateDialog] = useState(false);
  const [showNewPromptDialog, setShowNewPromptDialog] = useState(false);
  const [showErrorDialog, setShowErrorDialog] = useState(false);
  const [aiConfirmName, setAiConfirmName] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [targetTemplateId, setTargetTemplateId] = useState<string>('');
  const [inputValue, setInputValue] = useState('');

  const customPrompts = CustomPromptsManager.getAll();
  const canAddMore = customPrompts.length < MAX_CUSTOM_PROMPTS;

  // Helper: Check if name already exists (case-insensitive)
  const nameExists = (name: string, excludeId?: string): boolean => {
    const lowerName = name.trim().toLowerCase();
    const currentTemplates = getAllTemplates();
    
    return currentTemplates.some(t => {
      // Remove emoji from label before comparing
      const cleanLabel = t.label.replace(/📝/g, '').trim().toLowerCase();
      return cleanLabel === lowerName && t.id !== excludeId;
    });
  };

  // Helper: Generate unique name
  const generateUniqueName = (baseName: string): string => {
    let uniqueName = baseName;
    let counter = 2;
    while (nameExists(uniqueName)) {
      uniqueName = `${baseName} ${counter}`;
      counter++;
    }
    return uniqueName;
  };

  const handleRestore = (templateId: string) => {
    setTargetTemplateId(templateId);
    setShowRestoreConfirm(true);
  };

  const confirmRestore = () => {
    localStorage.removeItem(`custom_${targetTemplateId}_system`);
    localStorage.removeItem(`custom_${targetTemplateId}_user`);
    setTemplates(getAllTemplates());
    setShowRestoreConfirm(false);
  };

  const handleDuplicate = (templateId: string) => {
    if (!canAddMore) {
      setErrorMessage('Maximum 3 custom prompts allowed. Please delete an existing custom prompt first.');
      setShowErrorDialog(true);
      return;
    }
    
    const template = templates.find(t => t.id === templateId);
    const baseName = `${template?.label} (Copy)`;
    const uniqueName = generateUniqueName(baseName);
    
    setTargetTemplateId(templateId);
    setInputValue(uniqueName);
    setShowDuplicateDialog(true);
  };

  const confirmDuplicate = () => {
    const trimmedName = inputValue.trim();
    
    if (!trimmedName) {
      setShowDuplicateDialog(false);
      setErrorMessage('Please enter a prompt name');
      setShowErrorDialog(true);
      return;
    }
    
    if (nameExists(trimmedName)) {
      setShowDuplicateDialog(false);
      setErrorMessage('A prompt with this name already exists. Please choose a different name.');
      setShowErrorDialog(true);
      return;
    }

    const newId = `custom_${Date.now()}`;
    const sourceTemplate = templates.find(t => t.id === targetTemplateId);
    
    let systemPrompt = 'You are an expert technical assistant.';
    let userPrompt = 'Solve this problem:\n\n{CONTENT}';
    
    if (sourceTemplate?.isCustom) {
      // Copying a custom prompt - get its content
      const sourcePrompt = CustomPromptsManager.getById(targetTemplateId);
      if (sourcePrompt) {
        systemPrompt = sourcePrompt.systemPrompt;
        userPrompt = sourcePrompt.userPrompt;
      }
    } else {
      // Copying a built-in template - get its default content
      systemPrompt = getDefaultSystemPromptForTemplate(targetTemplateId as PromptTemplate);
      userPrompt = getDefaultUserTemplate(targetTemplateId as PromptTemplate);
    }
    
    CustomPromptsManager.save(newCustomPrompt({ id: newId, name: trimmedName, systemPrompt, userPrompt }));
    setTemplates(getAllTemplates());
    setShowDuplicateDialog(false);
  };

  const handleRename = (templateId: string) => {
    const prompt = CustomPromptsManager.getById(templateId);
    if (prompt) {
      setTargetTemplateId(templateId);
      setInputValue(prompt.name);
      setShowRenameDialog(true);
    }
  };

  const confirmRename = () => {
    const trimmedName = inputValue.trim();
    if (!trimmedName) {
      setShowRenameDialog(false);
      setErrorMessage('Please enter a prompt name');
      setShowErrorDialog(true);
      return;
    }

    if (nameExists(trimmedName, targetTemplateId)) {
      setShowRenameDialog(false);
      setErrorMessage('A prompt with this name already exists. Please choose a different name.');
      setShowErrorDialog(true);
      return;
    }

    const prompt = CustomPromptsManager.getById(targetTemplateId);
    if (prompt) {
      CustomPromptsManager.save({ ...prompt, name: trimmedName });
      setTemplates(getAllTemplates());
    }
    setShowRenameDialog(false);
  };

  const handleDelete = (templateId: string) => {
    setTargetTemplateId(templateId);
    setShowDeleteConfirm(true);
  };

  const confirmDelete = () => {
    CustomPromptsManager.delete(targetTemplateId);
    if (selectedTemplate === targetTemplateId) {
      onSelectTemplate(PromptTemplate.AlgorithmOptimal);
    }
    setTemplates(getAllTemplates());
    setShowDeleteConfirm(false);
  };

  const handleCreateNew = () => {
    if (!canAddMore) {
      setErrorMessage('Maximum 3 custom prompts allowed. Please delete an existing custom prompt first.');
      setShowErrorDialog(true);
      return;
    }
    setInputValue('');
    setShowNewPromptDialog(true);
  };

  // Name, duplicate and limit checks: run before anything is created or spent, in both flows.
  const runNewPromptChecks = () => {
    const existingNames = getAllTemplates().map(t => t.label.replace(/📝/g, '').trim());
    const check = checkNewPrompt({
      name: inputValue,
      existingNames,
      customCount: CustomPromptsManager.getAll().length,
      maxCustom: MAX_CUSTOM_PROMPTS,
    });
    if (!check.ok) {
      setShowNewPromptDialog(false);
      setErrorMessage(check.message);
      setShowErrorDialog(true);
      return null;
    }
    return check.name;
  };

  const confirmCreateNew = () => {
    const name = runNewPromptChecks();
    if (name === null) return;

    const newId = `custom_${Date.now()}`;
    CustomPromptsManager.save(newCustomPrompt({
      id: newId,
      name,
      systemPrompt: 'You are an expert technical assistant.',
      userPrompt: 'Solve this problem:\n\n{CONTENT}',
    }));
    setTemplates(getAllTemplates());
    setShowNewPromptDialog(false);
    onEditPrompt(newId);
  };

  const startCreateWithAI = (name: string) => {
    setAiConfirmName(null);
    setShowNewPromptDialog(false);
    onCreateWithAI(name);
  };

  const handleCreateWithAI = () => {
    const name = runNewPromptChecks();
    if (name === null) return;
    if (aiBlockedMessage) {
      setShowNewPromptDialog(false);
      setErrorMessage(aiBlockedMessage);
      setShowErrorDialog(true);
      return;
    }
    if (aiCostNotice) {
      setShowNewPromptDialog(false);
      setAiConfirmName(name);
      return;
    }
    startCreateWithAI(name);
  };

  return (
    <div className="prompt-list-view">
      <div className="list-header">
        <button
          onClick={handleCreateNew}
          className="action-btn primary prompt-new-btn"
          disabled={!canAddMore}
        >
          <Icon name="plus" /> New Prompt
        </button>
        <button
          onClick={onOpenDocuments}
          className="action-btn secondary prompt-new-btn"
          title="Upload documents and use them as placeholders, e.g. {MY_RESUME}"
        >
          <Icon name="upload" /> Upload Docs
        </button>
        <button
          onClick={onOpenVariables}
          className="action-btn secondary prompt-new-btn"
          title="Create placeholders with dropdown values, e.g. {LANGUAGE}"
        >
          <Icon name="variables" /> Variables
        </button>
      </div>

      {(variablesSummary || documentsSummary) && (
        <div className="placeholder-summary">
          {variablesSummary && (
            <div className="placeholder-summary-row">
              <span className="placeholder-summary-label">Variables</span>
              <span className="placeholder-summary-items">{variablesSummary}</span>
            </div>
          )}
          {documentsSummary && (
            <div className="placeholder-summary-row">
              <span className="placeholder-summary-label">Documents</span>
              <span className="placeholder-summary-items">{documentsSummary}</span>
            </div>
          )}
        </div>
      )}

      <div className="prompts-list" role="group" aria-label="Prompts">
        {templates.map(({ id, label, isCustom }) => {
          const active = selectedTemplate === id;
          const name = label.replace(/^📝\s*/, '');
          const open = menu?.id === id;
          return (
            <div key={id} className={`prompt-item${active ? ' is-active' : ''}`}>
              <label className="prompt-info">
                <input type="radio" name="active-prompt" checked={active}
                  onChange={() => onSelectTemplate(id)} className="prompt-radio" />
                <span className="prompt-name">{name}</span>
                {active && <span className="active-badge" aria-hidden="true">Active</span>}
              </label>
              <button type="button" className="prompt-action-btn" aria-label={`Edit ${name}`}
                onClick={() => onEditPrompt(id)}>
                <Icon name="edit" size={14} /> Edit
              </button>
              <div className="prompt-actions" ref={open ? openActions : null}>
                <button type="button" className="prompt-action-btn prompt-more"
                  aria-label={`More actions for ${name}`} aria-expanded={open}
                  onClick={({ currentTarget }) => {
                    if (open) return setMenu(null);
                    const bounds = currentTarget.getBoundingClientRect();
                    const bottom = currentTarget.closest('.modal-body')?.getBoundingClientRect().bottom ?? window.innerHeight;
                    setMenu({ id, above: bottom - bounds.bottom < 96 });
                  }}>
                  <Icon name="more" size={18} />
                </button>
                {open && (
                  <div className={`prompt-options${menu.above ? ' above' : ''}`} role="group"
                    aria-label={`Actions for ${name}`}>
                    <button type="button" onClick={() => {
                      setMenu(null);
                      if (isCustom) handleRename(id);
                      else handleDuplicate(id);
                    }}>
                      <Icon name={isCustom ? 'edit' : 'copy'} /> {isCustom ? 'Rename' : 'Duplicate'}
                    </button>
                    <button type="button" className={isCustom ? 'danger' : undefined} onClick={() => {
                      setMenu(null);
                      if (isCustom) handleDelete(id);
                      else handleRestore(id);
                    }}>
                      <Icon name={isCustom ? 'trash' : 'refresh'} /> {isCustom ? 'Delete' : 'Restore to default'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Delete Confirmation Dialog */}
      {showDeleteConfirm && (
        <div className="dialog-overlay" onClick={() => setShowDeleteConfirm(false)}>
          <div className="dialog-box" onClick={(e) => e.stopPropagation()}>
            <h3>Delete Prompt?</h3>
            <p>Are you sure you want to delete this custom prompt?</p>
            <div className="dialog-actions">
              <button onClick={() => setShowDeleteConfirm(false)} className="dialog-btn cancel">
                Cancel
              </button>
              <button onClick={confirmDelete} className="dialog-btn confirm">
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Restore Confirmation Dialog */}
      {showRestoreConfirm && (
        <div className="dialog-overlay" onClick={() => setShowRestoreConfirm(false)}>
          <div className="dialog-box" onClick={(e) => e.stopPropagation()}>
            <h3>Restore Prompt?</h3>
            <p>This will reset the prompt to its default content.</p>
            <div className="dialog-actions">
              <button onClick={() => setShowRestoreConfirm(false)} className="dialog-btn cancel">
                Cancel
              </button>
              <button onClick={confirmRestore} className="dialog-btn confirm">
                Restore
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rename Dialog */}
      {showRenameDialog && (
        <div className="dialog-overlay" onClick={() => setShowRenameDialog(false)}>
          <div className="dialog-box" onClick={(e) => e.stopPropagation()}>
            <h3>Rename Prompt</h3>
            <input
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              className="input-field"
              placeholder="Prompt name"
              autoFocus
            />
            <div className="dialog-actions">
              <button onClick={() => setShowRenameDialog(false)} className="dialog-btn cancel">
                Cancel
              </button>
              <button onClick={confirmRename} className="dialog-btn confirm">
                Rename
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Duplicate Dialog */}
      {showDuplicateDialog && (
        <div className="dialog-overlay" onClick={() => setShowDuplicateDialog(false)}>
          <div className="dialog-box" onClick={(e) => e.stopPropagation()}>
            <h3>Duplicate Prompt</h3>
            <input
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              className="input-field"
              placeholder="Prompt name"
              autoFocus
            />
            <div className="dialog-actions">
              <button onClick={() => setShowDuplicateDialog(false)} className="dialog-btn cancel">
                Cancel
              </button>
              <button onClick={confirmDuplicate} className="dialog-btn confirm">
                Create
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Prompt Dialog */}
      {showNewPromptDialog && (
        <div className="dialog-overlay" onClick={() => setShowNewPromptDialog(false)}>
          <div className="dialog-box" onClick={(e) => e.stopPropagation()}>
            <h3>New Custom Prompt</h3>
            <input
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              className="input-field"
              placeholder="Prompt name"
              autoFocus
            />
            <div className="dialog-actions">
              <button onClick={() => setShowNewPromptDialog(false)} className="dialog-btn cancel">
                Cancel
              </button>
              <button onClick={confirmCreateNew} className="dialog-btn cancel" disabled={!inputValue.trim()}>
                Create manually
              </button>
              <button onClick={handleCreateWithAI} className="dialog-btn confirm" disabled={!inputValue.trim()}>
                Create with AI
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create with AI cost confirmation */}
      {aiConfirmName !== null && (
        <div className="dialog-overlay" onClick={() => setAiConfirmName(null)}>
          <div className="dialog-box" onClick={(e) => e.stopPropagation()}>
            <h3>Create with AI</h3>
            <p>{aiCostNotice}</p>
            <div className="dialog-actions">
              <button onClick={() => setAiConfirmName(null)} className="dialog-btn cancel">
                Cancel
              </button>
              <button onClick={() => startCreateWithAI(aiConfirmName)} className="dialog-btn confirm">
                Continue
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Error Dialog */}
      {showErrorDialog && (
        <div className="dialog-overlay" onClick={() => setShowErrorDialog(false)}>
          <div className="dialog-box" onClick={(e) => e.stopPropagation()}>
            <h3><Icon name="alert" /> Error</h3>
            <p>{errorMessage}</p>
            <div className="dialog-actions">
              <button onClick={() => setShowErrorDialog(false)} className="dialog-btn confirm">
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
