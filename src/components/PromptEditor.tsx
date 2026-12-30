import Icon from './Icon';
import { useState, useEffect, useRef } from 'react';
import { InsertChips, UsedPlaceholders, insertAt } from './PlaceholderChips';
import { classifyPlaceholders, insertChips, type PlaceholderContext, type PlaceholderField } from '../services/placeholderCheck';
import {
  newCustomPrompt,
  CustomPromptsManager,
  PromptTemplate,
  isBuiltInTemplate,
  getTemplateLabel,
  getDefaultSystemPromptForTemplate,
  getDefaultUserTemplate,
} from '../services/prompts';
import './PromptEditor.css';

interface PromptEditorProps {
  currentTemplateId: string;
  onCancel: () => void;
  onSaved?: () => void;
  /** Notes from Create with AI; shows a dismissible "Created by AI" banner. */
  aiNotes?: string[];
  /** Variables and uploaded documents, for the insert chips and the "Placeholders used" status. */
  placeholderContext?: PlaceholderContext;
  /** A red (not set up) placeholder was clicked: open Upload Docs. */
  onFixPlaceholder?: (name: string) => void;
}

const EMPTY_PLACEHOLDER_CONTEXT: PlaceholderContext = { variables: [], documents: [] };

export default function PromptEditor({
  currentTemplateId, onCancel, onSaved, aiNotes,
  placeholderContext = EMPTY_PLACEHOLDER_CONTEXT, onFixPlaceholder = () => {},
}: PromptEditorProps) {
  const [showAiBanner, setShowAiBanner] = useState(true);
  const [systemPrompt, setSystemPrompt] = useState('');
  const [userPrompt, setUserPrompt] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const systemRef = useRef<HTMLTextAreaElement | null>(null);
  const userRef = useRef<HTMLTextAreaElement | null>(null);

  /** Insert a placeholder at the cursor of one prompt box (replacing any selection). */
  const insertPlaceholder = (field: PlaceholderField, token: string) => {
    const el = field === 'system' ? systemRef.current : userRef.current;
    const current = field === 'system' ? systemPrompt : userPrompt;
    const start = el ? el.selectionStart : current.length;
    const end = el ? el.selectionEnd : current.length;
    const next = insertAt(current, start, end, token);
    (field === 'system' ? setSystemPrompt : setUserPrompt)(next.value);
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.cursor, next.cursor);
    });
  };

  useEffect(() => {
    loadPromptForTemplate(currentTemplateId);
  }, [currentTemplateId]);

  const loadPromptForTemplate = (templateId: string) => {
    if (isBuiltInTemplate(templateId)) {
      const overriddenSystem = localStorage.getItem(`custom_${templateId}_system`);
      const overriddenUser = localStorage.getItem(`custom_${templateId}_user`);
      setSystemPrompt(overriddenSystem || getDefaultSystemPromptForTemplate(templateId as PromptTemplate));
      setUserPrompt(overriddenUser || getDefaultUserTemplate(templateId as PromptTemplate));
    } else {
      const customPrompt = CustomPromptsManager.getById(templateId);
      if (customPrompt) {
        setSystemPrompt(customPrompt.systemPrompt);
        setUserPrompt(customPrompt.userPrompt);
      }
    }
  };

  const isBuiltIn = isBuiltInTemplate(currentTemplateId);
  const promptTitle = getTemplateLabel(currentTemplateId);

  const handleSave = async () => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      if (isBuiltIn) {
        // Persist built-in overrides
        localStorage.setItem(`custom_${currentTemplateId}_system`, systemPrompt);
        localStorage.setItem(`custom_${currentTemplateId}_user`, userPrompt);
      } else {
        // Update the custom prompt in place
        const existingPrompt = CustomPromptsManager.getById(currentTemplateId);
        if (!existingPrompt) {
          throw new Error('Custom prompt not found');
        }
        CustomPromptsManager.save(newCustomPrompt({ ...existingPrompt, systemPrompt, userPrompt }));
      }
      onSaved?.();
      onCancel(); // Return to list after saving
    } catch (e: any) {
      alert(`❌ Failed to save prompt: ${e?.message || e}`);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="prompt-editor">
      <div className="prompt-editor-header">
        <div className="prompt-editor-title">
          <h3>Editing: {promptTitle}</h3>
        </div>
      </div>

      {aiNotes && showAiBanner && (
        <div className="ai-notes-banner" role="note">
          <div className="ai-notes-head">
            <strong>Created by AI — review and edit</strong>
            <button className="ai-notes-dismiss" onClick={() => setShowAiBanner(false)} aria-label="Dismiss" title="Dismiss">×</button>
          </div>
          {aiNotes.length > 0 && (
            <ul>
              {aiNotes.map((n, i) => <li key={i}>{n}</li>)}
            </ul>
          )}
        </div>
      )}

      <div className="editor-section">
        <div className="section-header">
          <h3><Icon name="bot" /> System Prompt</h3>
          <p className="help-text">Instructions that guide the AI's behavior</p>
        </div>
        <InsertChips tokens={insertChips(placeholderContext, 'system')} onInsert={(t) => insertPlaceholder('system', t)} />
        <textarea
          ref={systemRef}
          value={systemPrompt}
          onChange={(e) => setSystemPrompt(e.target.value)}
          className="prompt-textarea"
          rows={8}
          placeholder="Enter system instructions..."
        />
        <UsedPlaceholders items={classifyPlaceholders(systemPrompt, 'system', placeholderContext)} onFixUnknown={onFixPlaceholder} />
      </div>

      <div className="editor-section">
        <div className="section-header">
          <h3><Icon name="user" /> User Prompt</h3>
          <p className="help-text">The message sent with the page text — {'{CONTENT}'} is replaced with it</p>
        </div>
        <InsertChips tokens={insertChips(placeholderContext, 'user')} onInsert={(t) => insertPlaceholder('user', t)} />
        <textarea
          ref={userRef}
          value={userPrompt}
          onChange={(e) => setUserPrompt(e.target.value)}
          className="prompt-textarea"
          rows={6}
          placeholder="Enter user prompt template..."
        />
        <UsedPlaceholders items={classifyPlaceholders(userPrompt, 'user', placeholderContext)} onFixUnknown={onFixPlaceholder} />
      </div>

      <div className="editor-actions">
        <button onClick={onCancel} className="action-btn secondary" disabled={isSaving}>
          Cancel
        </button>
        <button onClick={handleSave} className="action-btn primary" disabled={isSaving}>
          {isSaving ? 'Saving...' : 'Save'}
        </button>
      </div>
    </div>
  );
}
