import Icon from './Icon';
import { useState, useEffect } from 'react';
import {
  PromptVariable,
  MAX_VARIABLES,
  MAX_VALUES,
  getVariables,
  getChosenValues,
  saveVariables,
  setChosenValue,
  validateVariables,
  toPlaceholderKey,
  snapshotVariables,
  changedSince,
  findNameConflicts,
  canAddVariable,
  LANGUAGE_NAME,
} from '../services/variables';
import { INTERVIEW_LANGUAGE_LABELS, INTERVIEW_LANGUAGE_NAME } from '../services/interviewLanguages';
import { addValueToDraft, removeValueFromDraft, renameValueInDraft } from '../services/variableDraft';
import { findPromptsUsingVariable } from '../services/prompts';
import ValueDropdown from './ValueDropdown';
import './VariablesManager.css';

interface VariablesManagerProps {
  onClose: () => void;
  onSaved: () => void;
  documentNames: string[];
}

interface DraftVariable extends PromptVariable {
  /** True for variables added in this session: their name is still editable. */
  isNew: boolean;
  /** Explicit pick for "Current value", or null to follow values[0]. */
  pick: string | null;
}

const INTERVIEW_LANGUAGE_HINT = 'Used for live transcription and to tell the AI which language to answer in.';
const noEdit = () => null;
const noop = () => {};

/** The stored built-in (LANGUAGE): name read-only, no trash, choose-only values. */
const isLocked = (v: DraftVariable) => v.name === LANGUAGE_NAME && !v.isNew;

export default function VariablesManager({ onClose, onSaved, documentNames }: VariablesManagerProps) {
  const [variables, setVariables] = useState<DraftVariable[]>(() => {
    const chosen = getChosenValues();
    const drafts = getVariables().map((v) => ({
      ...v,
      values: [...v.values],
      isNew: false,
      pick: chosen[v.name] !== undefined && v.values.includes(chosen[v.name]) ? chosen[v.name] : null,
    }));
    // Built-in rows first.
    return [...drafts.filter(isLocked), ...drafts.filter((v) => !isLocked(v))];
  });
  // INTERVIEW_LANGUAGE is a built-in that isn't a stored definition: its explicit pick, or null (= untouched,
  // follows the default Auto-detect and stays sparse on Save).
  const [interviewPick, setInterviewPick] = useState<string | null>(() => {
    const pick = getChosenValues()[INTERVIEW_LANGUAGE_NAME];
    return pick !== undefined && INTERVIEW_LANGUAGE_LABELS.includes(pick) ? pick : null;
  });
  const [saveError, setSaveError] = useState('');
  // State of the stored variables when this screen opened: Save refuses to overwrite newer changes.
  const [openedWith, setOpenedWith] = useState(snapshotVariables);
  // Names already used twice (a variable AND a document) or clashing with an app placeholder — e.g. created
  // from another window. Warn instead of staying silent.
  const [conflicts] = useState(() => findNameConflicts(getVariables().map((v) => v.name), documentNames));
  const [pendingDelete, setPendingDelete] = useState<number | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pendingDelete !== null) setPendingDelete(null);
      else onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, pendingDelete]);

  const update = (index: number, updates: Partial<DraftVariable>) => {
    setSaveError('');
    setVariables((prev) => prev.map((v, i) => (i === index ? { ...v, ...updates } : v)));
  };

  // Dropdown handlers: the pure rules live in variableDraft; they return the error text to show inline.
  const addValue = (vi: number, text: string): string | null => {
    const v = variables[vi];
    const result = addValueToDraft(v.values, v.pick, text);
    if ('error' in result) return result.error;
    update(vi, result);
    return null;
  };

  const renameValue = (vi: number, valueIndex: number, text: string): string | null => {
    const v = variables[vi];
    const result = renameValueInDraft(v.values, v.pick, valueIndex, text);
    if ('error' in result) return result.error;
    update(vi, result);
    return null;
  };

  const removeValue = (vi: number, valueIndex: number) => {
    const v = variables[vi];
    update(vi, removeValueFromDraft(v.values, v.pick, valueIndex));
  };

  const userCount = variables.filter((v) => !isLocked(v)).length;

  const addVariable = () => {
    if (!canAddVariable(userCount)) return;
    setSaveError('');
    setVariables((prev) => [...prev, { name: '', values: [], isNew: true, pick: null }]);
  };

  const confirmDelete = () => {
    if (pendingDelete === null) return;
    setVariables((prev) => prev.filter((_, i) => i !== pendingDelete));
    setPendingDelete(null);
    setSaveError('');
  };

  const handleSave = () => {
    const message = validateVariables(variables, [...documentNames]);
    if (message) {
      setSaveError(message);
      return;
    }
    if (changedSince(openedWith)) {
      setSaveError('Variables were changed elsewhere (another window) while this screen was open. Close and reopen it to see the latest, then redo your edits.');
      return;
    }
    const toSave: PromptVariable[] = variables.map((v) => ({
      name: toPlaceholderKey(v.name),
      values: v.values.map((x) => x.trim()),
    }));
    let stored = saveVariables(toSave);
    variables.forEach((v, i) => {
      // Persist only explicit picks; an unpicked variable stays sparse (follows values[0]).
      const pick = v.pick?.trim();
      stored = setChosenValue(toSave[i].name, pick && toSave[i].values.includes(pick) ? pick : null) && stored;
    });
    // Sparse: only a pick the user made is stored.
    if (interviewPick !== null) stored = setChosenValue(INTERVIEW_LANGUAGE_NAME, interviewPick) && stored;
    if (!stored) {
      // Some writes may have landed: take a fresh snapshot so a retry isn't mistaken for "changed elsewhere".
      setOpenedWith(snapshotVariables());
      setSaveError("Couldn't save: browser storage is full or blocked.");
      return;
    }
    onSaved();
    onClose();
  };

  const renderRow = (v: DraftVariable, vi: number) => {
    const locked = isLocked(v);
    const options = [...new Set(v.values.filter((x) => x.trim() !== ''))];
    const effective = v.pick !== null && options.includes(v.pick) ? v.pick : (options[0] ?? '');
    return (
      <div className="vars-row" key={vi}>
        <div className="vars-name-box">
          <span className="vars-brace">{'{'}</span>
          <input
            type="text"
            className="vars-name"
            placeholder="TONE"
            value={v.name}
            readOnly={!v.isNew}
            autoFocus={v.isNew && v.name === ''}
            onChange={(e) => update(vi, { name: e.target.value })}
            aria-label="Placeholder name"
          />
          <span className="vars-brace">{'}'}</span>
        </div>

        <ValueDropdown
          values={v.values}
          current={effective}
          maxValues={MAX_VALUES}
          readOnlyValues={locked}
          onSelect={(value) => update(vi, { pick: value })}
          onAdd={(text) => addValue(vi, text)}
          onRename={(valueIndex, text) => renameValue(vi, valueIndex, text)}
          onRemove={(valueIndex) => removeValue(vi, valueIndex)}
        />

        {locked ? (
          <span className="vars-delete-spacer" aria-hidden="true" />
        ) : (
          <button
            className="vars-delete"
            onClick={() => {
              // A never-saved variable can't be used by any prompt: remove it without asking.
              if (v.isNew) {
                setVariables((prev) => prev.filter((_, i) => i !== vi));
                setSaveError('');
              } else {
                setPendingDelete(vi);
              }
            }}
            title="Delete variable"
            aria-label="Delete variable"
          >
            <Icon name="trash" />
          </button>
        )}
      </div>
    );
  };

  const deleting = pendingDelete !== null ? variables[pendingDelete] : null;
  const usedBy = deleting ? findPromptsUsingVariable(toPlaceholderKey(deleting.name)) : [];

  return (
    <div className="vars-overlay" onClick={onClose}>
      <div className="vars-dialog" role="dialog" aria-modal="true" aria-labelledby="vars-title" onClick={(e) => e.stopPropagation()}>
        <div className="vars-header">
          <h3 id="vars-title">Variables</h3>
          <button className="vars-close" onClick={onClose} aria-label="Close">&times;</button>
        </div>

        {conflicts.length > 0 && (
          <div className="vars-warning" role="alert">
            <Icon name="alert" /> {conflicts.map((c) => `{${c}}`).join(', ')} {conflicts.length === 1 ? 'is' : 'are'} used by more than one
            variable, document or app placeholder. Rename or delete one of them.
          </div>
        )}

        <p className="vars-hint">
          A placeholder like <code>{'{LANGUAGE}'}</code> in any prompt is replaced with the value you choose here.
        </p>

        <div className="vars-list">
          {variables.filter(isLocked).map((v) => renderRow(v, variables.indexOf(v)))}

          <div className="vars-builtin">
            <div className="vars-row">
              <div className="vars-name-box">
                <span className="vars-brace">{'{'}</span>
                <input
                  type="text"
                  className="vars-name"
                  value={INTERVIEW_LANGUAGE_NAME}
                  readOnly
                  aria-label="Placeholder name"
                />
                <span className="vars-brace">{'}'}</span>
              </div>
              <ValueDropdown
                values={[...INTERVIEW_LANGUAGE_LABELS]}
                current={interviewPick ?? INTERVIEW_LANGUAGE_LABELS[0]}
                maxValues={INTERVIEW_LANGUAGE_LABELS.length}
                readOnlyValues
                onSelect={(value) => {
                  setSaveError('');
                  setInterviewPick(value);
                }}
                onAdd={noEdit}
                onRename={noEdit}
                onRemove={noop}
              />
              <span className="vars-delete-spacer" aria-hidden="true" />
            </div>
            <p className="vars-row-hint">{INTERVIEW_LANGUAGE_HINT}</p>
          </div>

          {variables.map((v, vi) => (isLocked(v) ? null : renderRow(v, vi)))}
        </div>

        {canAddVariable(userCount) && (
          <button className="vars-add-variable" onClick={addVariable}>
            + Add variable ({userCount}/{MAX_VARIABLES})
          </button>
        )}

        {saveError && <div className="vars-error">{saveError}</div>}

        <div className="vars-footer">
          <div className="vars-actions">
            <button className="dialog-btn cancel" onClick={onClose}>Cancel</button>
            <button className="dialog-btn confirm" onClick={handleSave}>Save</button>
          </div>
        </div>
      </div>

      {deleting && (
        <div className="vars-confirm-overlay" onClick={(e) => { e.stopPropagation(); setPendingDelete(null); }}>
          <div className="vars-confirm" onClick={(e) => e.stopPropagation()}>
            <h4>Delete {'{'}{toPlaceholderKey(deleting.name) || 'variable'}{'}'}?</h4>
            {usedBy.length > 0 ? (
              <p>
                <code>{`{${toPlaceholderKey(deleting.name)}}`}</code> will stay as plain text in: {usedBy.join(', ')}
              </p>
            ) : (
              <p>No prompts use this variable.</p>
            )}
            <div className="vars-actions">
              <button className="dialog-btn cancel" onClick={() => setPendingDelete(null)}>Cancel</button>
              <button className="dialog-btn confirm" onClick={confirmDelete}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
