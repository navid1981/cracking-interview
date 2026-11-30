import { useState, useEffect } from 'react';
import {
  PromptVariable,
  MAX_VARIABLES,
  MAX_VALUES,
  MAX_VALUE_LENGTH,
  getVariables,
  getChosenValues,
  saveVariables,
  setChosenValue,
  validateVariables,
  toPlaceholderKey,
} from '../services/variables';
import { findPromptsUsingVariable } from '../services/prompts';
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

const LOCKED_NAME = 'LANGUAGE';

export default function VariablesManager({ onClose, onSaved, documentNames }: VariablesManagerProps) {
  const [variables, setVariables] = useState<DraftVariable[]>(() => {
    const chosen = getChosenValues();
    return getVariables().map((v) => ({
      ...v,
      values: [...v.values],
      isNew: false,
      pick: chosen[v.name] !== undefined && v.values.includes(chosen[v.name]) ? chosen[v.name] : null,
    }));
  });
  const [saveError, setSaveError] = useState('');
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

  const updateValue = (vi: number, valueIndex: number, text: string) => {
    const v = variables[vi];
    // Keep an explicit pick attached to the value being renamed.
    const pick = v.pick === v.values[valueIndex] ? text : v.pick;
    update(vi, { values: v.values.map((x, i) => (i === valueIndex ? text : x)), pick });
  };

  const addValue = (vi: number) => {
    const v = variables[vi];
    if (v.values.length >= MAX_VALUES) return;
    update(vi, { values: [...v.values, ''] });
  };

  const removeValue = (vi: number, valueIndex: number) => {
    const v = variables[vi];
    const pick = v.pick === v.values[valueIndex] ? null : v.pick;
    update(vi, { values: v.values.filter((_, i) => i !== valueIndex), pick });
  };

  const addVariable = () => {
    if (variables.length >= MAX_VARIABLES) return;
    setSaveError('');
    setVariables((prev) => [...prev, { name: '', values: [''], isNew: true, pick: null }]);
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
    const toSave: PromptVariable[] = variables.map((v) => ({
      name: toPlaceholderKey(v.name),
      values: v.values.map((x) => x.trim()),
    }));
    saveVariables(toSave);
    variables.forEach((v, i) => {
      // Persist only explicit picks; an unpicked variable stays sparse (follows values[0]).
      const pick = v.pick?.trim();
      setChosenValue(toSave[i].name, pick && toSave[i].values.includes(pick) ? pick : null);
    });
    onSaved();
    onClose();
  };

  const deleting = pendingDelete !== null ? variables[pendingDelete] : null;
  const usedBy = deleting ? findPromptsUsingVariable(toPlaceholderKey(deleting.name)) : [];

  return (
    <div className="vars-overlay" onClick={onClose}>
      <div className="vars-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="vars-header">
          <h3>Variables</h3>
          <button className="vars-close" onClick={onClose}>&times;</button>
        </div>

        <p className="vars-hint">
          Define <code>{'{NAME}'}</code> variables with dropdown values. The chosen value replaces{' '}
          <code>{'{NAME}'}</code> in your prompts.
        </p>

        <div className="vars-list">
          {variables.map((v, vi) => {
            const locked = v.name === LOCKED_NAME && !v.isNew;
            const canRename = v.isNew;
            const options = [...new Set(v.values.filter((x) => x.trim() !== ''))];
            const effective = v.pick !== null && options.includes(v.pick) ? v.pick : (options[0] ?? '');
            return (
              <div className="vars-card" key={vi}>
                <div className="vars-card-header">
                  <span className="vars-brace">{'{'}</span>
                  <input
                    type="text"
                    className="vars-name"
                    placeholder="VARIABLE_NAME"
                    value={v.name}
                    readOnly={!canRename}
                    onChange={(e) => update(vi, { name: e.target.value })}
                    aria-label="Variable name"
                  />
                  <span className="vars-brace">{'}'}</span>
                  {!locked && (
                    <button
                      className="vars-delete"
                      onClick={() => setPendingDelete(vi)}
                      title="Delete variable"
                      aria-label="Delete variable"
                    >
                      &times;
                    </button>
                  )}
                </div>

                <label className="vars-current">
                  <span>Current value</span>
                  <select
                    value={options.includes(effective) ? effective : ''}
                    onChange={(e) => update(vi, { pick: e.target.value })}
                  >
                    {options.length === 0 && <option value="">(no values)</option>}
                    {options.map((x) => (
                      <option key={x} value={x}>{x}</option>
                    ))}
                  </select>
                </label>

                <div className="vars-values">
                  {v.values.map((val, i) => (
                    <div className="vars-value-row" key={i}>
                      <input
                        type="text"
                        className="vars-value"
                        placeholder="Value"
                        value={val}
                        onChange={(e) => updateValue(vi, i, e.target.value)}
                        maxLength={MAX_VALUE_LENGTH + 20}
                        aria-label={`Value ${i + 1}`}
                      />
                      <button
                        className="vars-value-remove"
                        onClick={() => removeValue(vi, i)}
                        title="Remove value"
                        aria-label={`Remove value ${i + 1}`}
                      >
                        &times;
                      </button>
                    </div>
                  ))}
                  <button
                    className="vars-add-value"
                    onClick={() => addValue(vi)}
                    disabled={v.values.length >= MAX_VALUES}
                  >
                    + Add value ({v.values.length}/{MAX_VALUES})
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <button className="vars-add-variable" onClick={addVariable} disabled={variables.length >= MAX_VARIABLES}>
          + Add variable ({variables.length}/{MAX_VARIABLES})
        </button>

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
