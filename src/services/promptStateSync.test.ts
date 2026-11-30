import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

import {
  applySharedPromptBundle,
  collectLocalPromptBundle,
  isEmptyBundle,
  type PromptBundle,
} from './promptStateSync';
import {
  DEFAULT_LANGUAGES,
  ensureSeeded,
  getChosenValues,
  getVariables,
  saveVariables,
  setChosenValue,
} from './variables';

const seeded = () => [{ name: 'LANGUAGE', values: [...DEFAULT_LANGUAGES] }];

function bundle(over: Partial<PromptBundle> = {}): PromptBundle {
  return {
    selectedTemplateId: null,
    customPrompts: [],
    builtinOverrides: {},
    variables: [],
    variableValues: {},
    ...over,
  };
}

beforeEach(() => localStorage.clear());

describe('isEmptyBundle', () => {
  it('seeded_only_bundle_is_empty', () => {
    expect(isEmptyBundle(bundle({ variables: seeded() }))).toBe(true);
    expect(isEmptyBundle(bundle())).toBe(true);
  });

  it('edited_variables_make_bundle_non_empty', () => {
    expect(
      isEmptyBundle(bundle({ variables: [{ name: 'LANGUAGE', values: ['Java', 'Go'] }] })),
    ).toBe(false);
    expect(
      isEmptyBundle(bundle({ variables: [...seeded(), { name: 'TONE', values: ['Formal'] }] })),
    ).toBe(false);
    expect(
      isEmptyBundle(bundle({ variables: seeded(), variableValues: { LANGUAGE: 'Python' } })),
    ).toBe(false);
  });
});

describe('collectLocalPromptBundle', () => {
  it('collect_includes_variables_and_values', () => {
    saveVariables([
      { name: 'LANGUAGE', values: ['Java', 'Python'] },
      { name: 'TONE', values: ['Formal', 'Casual'] },
    ]);
    setChosenValue('TONE', 'Casual');
    const b = collectLocalPromptBundle();
    expect(b.variables.map((v) => v.name)).toEqual(['LANGUAGE', 'TONE']);
    expect(b.variableValues).toEqual({ TONE: 'Casual' });
  });

  it('seeds_variables_before_collecting', () => {
    const b = collectLocalPromptBundle();
    expect(b.variables).toEqual(seeded());
    expect(isEmptyBundle(b)).toBe(true);
  });
});

describe('applySharedPromptBundle', () => {
  it('apply_remote_merges_values_and_replaces_definitions', () => {
    saveVariables([
      { name: 'LANGUAGE', values: ['Java', 'Python'] },
      { name: 'TONE', values: ['Formal', 'Casual'] },
    ]);
    setChosenValue('LANGUAGE', 'Python');
    setChosenValue('TONE', 'Casual');

    applySharedPromptBundle(
      bundle({
        variables: [
          { name: 'LANGUAGE', values: ['Java', 'Python', 'Go'] },
          { name: 'TONE', values: ['Formal', 'Casual'] },
          { name: 'LEVEL', values: ['Senior', 'Junior'] },
        ],
        variableValues: { LEVEL: 'Junior' },
      }),
    );
    expect(getVariables().map((v) => v.name)).toEqual(['LANGUAGE', 'TONE', 'LEVEL']);
    expect(getVariables()[0].values).toEqual(['Java', 'Python', 'Go']);
    // remote adds LEVEL; local LANGUAGE/TONE choices survive (absent keys never wipe)
    expect(getChosenValues()).toEqual({ LANGUAGE: 'Python', TONE: 'Casual', LEVEL: 'Junior' });

    // remote key wins over local
    applySharedPromptBundle(
      bundle({ variables: getVariables(), variableValues: { LANGUAGE: 'Go' } }),
    );
    expect(getChosenValues().LANGUAGE).toBe('Go');
    expect(getChosenValues().TONE).toBe('Casual');
  });

  it('remote_without_variables_leaves_local_untouched', () => {
    saveVariables([{ name: 'TONE', values: ['Formal', 'Casual'] }]);
    setChosenValue('TONE', 'Casual');
    applySharedPromptBundle(bundle());
    expect(getVariables()).toEqual([{ name: 'TONE', values: ['Formal', 'Casual'] }]);
    expect(getChosenValues()).toEqual({ TONE: 'Casual' });
  });

  it('remote_empty_values_never_wipe_local_choices', () => {
    ensureSeeded();
    setChosenValue('LANGUAGE', 'Go');
    applySharedPromptBundle(bundle({ variables: seeded(), variableValues: {} }));
    expect(getChosenValues()).toEqual({ LANGUAGE: 'Go' });
  });
});
