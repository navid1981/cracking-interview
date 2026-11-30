import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

import {
  applySharedPromptBundle,
  collectLocalPromptBundle,
  isEmptyBundle,
  startPromptStateSync,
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

describe('startPromptStateSync first push', () => {
  const mockInvoke = vi.mocked(invoke);
  let stop: (() => void) | null = null;

  function setup(remote: unknown = null) {
    mockInvoke.mockReset();
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_prompt_state') return remote as never;
      if (cmd === 'save_prompt_state') return { revision: 1 } as never;
      return undefined as never;
    });
  }
  const saves = () => mockInvoke.mock.calls.filter((c) => c[0] === 'save_prompt_state');

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    stop?.();
    stop = null;
    vi.useRealTimers();
  });

  it('seed_only_profile_never_creates_shared_file', async () => {
    setup(null);
    stop = startPromptStateSync();
    await vi.advanceTimersByTimeAsync(3500);
    expect(saves()).toHaveLength(0);
  });

  it('chosen_language_alone_never_creates_shared_file', async () => {
    setup(null);
    ensureSeeded();
    stop = startPromptStateSync();
    await vi.advanceTimersByTimeAsync(10);
    setChosenValue('LANGUAGE', 'Go'); // e.g. a restored session choice
    await vi.advanceTimersByTimeAsync(3500);
    expect(saves()).toHaveLength(0);
  });

  it('profile_with_prompt_data_pushes_with_variables', async () => {
    setup(null);
    saveVariables([{ name: 'TONE', values: ['Formal', 'Casual'] }]);
    setChosenValue('TONE', 'Casual');
    localStorage.setItem(
      'custom_prompts',
      JSON.stringify([
        { id: 'custom_1', name: 'P', systemPrompt: 's', userPrompt: 'u', supportsLanguage: false },
      ]),
    );
    stop = startPromptStateSync();
    await vi.advanceTimersByTimeAsync(10);
    expect(saves()).toHaveLength(1);
    const snap = (saves()[0][1] as { snapshot: PromptBundle }).snapshot;
    expect(snap.variables).toEqual([{ name: 'TONE', values: ['Formal', 'Casual'] }]);
    expect(snap.variableValues).toEqual({ TONE: 'Casual' });
  });

  it('on_initial_sync_called_after_remote_apply', async () => {
    setup({
      revision: 2,
      selectedTemplateId: null,
      customPrompts: [],
      builtinOverrides: {},
      variables: [{ name: 'TONE', values: ['A', 'B'] }],
      variableValues: {},
    });
    const onInitialSync = vi.fn();
    stop = startPromptStateSync({ onInitialSync });
    await vi.advanceTimersByTimeAsync(10);
    expect(onInitialSync).toHaveBeenCalledTimes(1);
    expect(getVariables()[0].name).toBe('TONE');
  });
});

describe('apply pruning', () => {
  it('remote_definitions_drop_matching_local_choices', () => {
    saveVariables([
      { name: 'LANGUAGE', values: ['Java', 'Python'] },
      { name: 'TONE', values: ['Formal', 'Casual'] },
    ]);
    setChosenValue('LANGUAGE', 'Python');
    setChosenValue('TONE', 'Casual');
    applySharedPromptBundle(
      bundle({ variables: [{ name: 'LANGUAGE', values: ['Java'] }] }),
    );
    expect(getChosenValues()).toEqual({});
  });
});
