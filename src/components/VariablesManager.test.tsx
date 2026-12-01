import { beforeEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import VariablesManager from './VariablesManager';
import { DEFAULT_LANGUAGES, saveVariables, setChosenValue } from '../services/variables';

const noop = () => {};
const render = () => renderToStaticMarkup(<VariablesManager onClose={noop} onSaved={noop} documentNames={[]} />);
const userVars = (n: number) => ['A', 'B', 'C', 'D', 'E'].slice(0, n).map((name) => ({ name, values: ['x'] }));

beforeEach(() => {
  localStorage.clear();
});

describe('VariablesManager', () => {
  it('built_in_rows_come_first_without_trash', () => {
    saveVariables([...userVars(1), { name: 'LANGUAGE', values: [...DEFAULT_LANGUAGES] }]);
    const html = render();
    const names = [...html.matchAll(/class="vars-name"[^>]*value="([A-Z_]+)"/g)].map((m) => m[1]);
    expect(names).toEqual(['LANGUAGE', 'INTERVIEW_LANGUAGE', 'A']);
    // Only the user variable has a trash button.
    expect(html.match(/aria-label="Delete variable"/g)).toHaveLength(1);
    expect(html).toContain('Used for live transcription and to tell the AI which language to answer in.');
    expect(html).toContain('Auto-detect (Multilingual)');
  });

  it('interview_language_row_shows_the_pick', () => {
    setChosenValue('INTERVIEW_LANGUAGE', 'Spanish');
    expect(render()).toContain('Spanish');
  });

  it('add_variable_counts_user_variables_only', () => {
    saveVariables([{ name: 'LANGUAGE', values: [...DEFAULT_LANGUAGES] }, ...userVars(4)]);
    expect(render()).toContain('+ Add variable (4/5)');
  });

  it('add_variable_hidden_at_five_user_variables', () => {
    saveVariables([{ name: 'LANGUAGE', values: [...DEFAULT_LANGUAGES] }, ...userVars(5)]);
    expect(render()).not.toContain('Add variable');
  });
});
