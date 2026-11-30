import { useState, useEffect } from 'react';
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
}

export default function PromptEditor({ currentTemplateId, onCancel, onSaved, aiNotes }: PromptEditorProps) {
  const [showAiBanner, setShowAiBanner] = useState(true);
  const [systemPrompt, setSystemPrompt] = useState('');
  const [userPrompt, setUserPrompt] = useState('');
  const [isSaving, setIsSaving] = useState(false);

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
          <h3>🤖 System Prompt</h3>
          <p className="help-text">Instructions that guide the AI's behavior</p>
        </div>
        <textarea
          value={systemPrompt}
          onChange={(e) => setSystemPrompt(e.target.value)}
          className="prompt-textarea"
          rows={8}
          placeholder="Enter system instructions..."
        />
      </div>

      <div className="editor-section">
        <div className="section-header">
          <h3>👤 User Prompt</h3>
          <p className="help-text">
            Use placeholders: {'{CONTENT}'}, {currentTemplateId === PromptTemplate.VerbalInterviewAudio ? '{INTERVIEW_LANGUAGE}' : '{LANGUAGE}'}, {'{DOC_NAME}'}
          </p>
        </div>
        <textarea
          value={userPrompt}
          onChange={(e) => setUserPrompt(e.target.value)}
          className="prompt-textarea"
          rows={6}
          placeholder="Enter user prompt template..."
        />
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
