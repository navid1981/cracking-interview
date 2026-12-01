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
    // LANGUAGE's values are fixed: a synced edited list reads back as the defaults.
    expect(getVariables()[0].values).toEqual([...DEFAULT_LANGUAGES]);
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

describe('applySharedPromptBundle sanitizes incoming variables', () => {
  it('apply_remote_drops_reserved_and_placeholder_entries_and_keeps_language', () => {
    ensureSeeded();
    applySharedPromptBundle(
      bundle({
        variables: [
          { name: 'CONTENT', values: ['x'] },
          { name: 'TONE', values: ['{CONTENT}', 'ok'] },
        ],
      }),
    );
    const names = getVariables().map((v) => v.name);
    expect(names).toEqual(['LANGUAGE', 'TONE']);
    expect(getVariables().find((v) => v.name === 'TONE')?.values).toEqual(['ok']);
    expect(getVariables().find((v) => v.name === 'LANGUAGE')?.values).toEqual([...DEFAULT_LANGUAGES]);
  });
});

describe('startPromptStateSync first push', () => {
  const mockInvoke = vi.mocked(invoke);
  let stop: (() => void) | null = null;

  function setup(remote: unknown = null, isWorker = false) {
    mockInvoke.mockReset();
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'is_desktop_worker') return isWorker as never;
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
    // LANGUAGE is undeletable: kept (seed) even though the remote bundle doesn't list it.
    expect(getVariables().map((v) => v.name)).toEqual(['LANGUAGE', 'TONE']);
  });

  it('worker_with_its_own_prompt_data_never_creates_shared_file', async () => {
    // A desktop worker can hold a selected template (audio auto-switch) or prompts of its own;
    // seeding a missing shared file from it would hand the main window an empty/foreign prompt list.
    setup(null, true);
    localStorage.setItem('prompt_template', 'verbal_interview_audio');
    localStorage.setItem(
      'custom_prompts',
      JSON.stringify([{ id: 'custom_1', name: 'Mine', systemPrompt: 's', userPrompt: 'u {CONTENT}', supportsLanguage: false }]),
    );
    stop = startPromptStateSync();
    await vi.advanceTimersByTimeAsync(3500);
    expect(saves()).toHaveLength(0);
    // ... and a later local edit still must not create it while no shared state exists.
    localStorage.setItem('custom_algorithm_optimal_user', 'edited {CONTENT}');
    await vi.advanceTimersByTimeAsync(3500);
    expect(saves()).toHaveLength(0);
  });

  it('worker_still_pushes_edits_once_the_shared_file_exists', async () => {
    setup({ schemaVersion: 1, revision: 3, updatedAtUnixMs: 1, selectedTemplateId: null, customPrompts: [], builtinOverrides: {}, variables: [], variableValues: {} }, true);
    stop = startPromptStateSync();
    await vi.advanceTimersByTimeAsync(3500);
    localStorage.setItem('custom_algorithm_optimal_user', 'edited {CONTENT}');
    await vi.advanceTimersByTimeAsync(3500);
    expect(saves().length).toBeGreaterThan(0);
  });

  it('worker_drops_edits_then_pulls_the_file_the_main_window_creates_without_pushing', async () => {
    let remote: unknown = null;
    mockInvoke.mockReset();
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'is_desktop_worker') return true as never;
      if (cmd === 'get_prompt_state') return remote as never;
      if (cmd === 'save_prompt_state') return { revision: 9 } as never;
      return undefined as never;
    });
    localStorage.setItem('prompt_template', 'verbal_interview_audio');
    stop = startPromptStateSync();
    await vi.advanceTimersByTimeAsync(3500);
    localStorage.setItem('custom_algorithm_optimal_user', 'worker edit {CONTENT}');
    await vi.advanceTimersByTimeAsync(3500);
    expect(saves()).toHaveLength(0);

    // The main window now creates the shared file with its own prompts.
    remote = {
      schemaVersion: 1,
      revision: 2,
      updatedAtUnixMs: 1,
      selectedTemplateId: 'custom_main',
      customPrompts: [{ id: 'custom_main', name: 'Main', systemPrompt: 's', userPrompt: 'u {CONTENT}', supportsLanguage: false }],
      builtinOverrides: {},
      variables: [],
      variableValues: {},
    };
    await vi.advanceTimersByTimeAsync(3500);
    expect(saves()).toHaveLength(0); // pulled, not pushed
    expect(JSON.parse(localStorage.getItem('custom_prompts') || '[]').map((p: { id: string }) => p.id)).toEqual(['custom_main']);
    expect(localStorage.getItem('prompt_template')).toBe('custom_main');
  });

  it('unknown_is_desktop_worker_command_is_treated_as_main_window', async () => {
    mockInvoke.mockReset();
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'is_desktop_worker') throw new Error('unknown command');
      if (cmd === 'get_prompt_state') return null as never;
      if (cmd === 'save_prompt_state') return { revision: 1 } as never;
      return undefined as never;
    });
    localStorage.setItem('prompt_template', 'system_design');
    stop = startPromptStateSync();
    await vi.advanceTimersByTimeAsync(3500);
    expect(saves()).toHaveLength(1);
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
    // TONE is gone → its choice is dropped; LANGUAGE's values are fixed, so Python is still offered.
    expect(getChosenValues()).toEqual({ LANGUAGE: 'Python' });
  });
});

describe('built-in variables over sync', () => {
  it('apply_keeps_interview_language_pick', () => {
    ensureSeeded();
    setChosenValue('INTERVIEW_LANGUAGE', 'Spanish');
    applySharedPromptBundle(bundle({ variables: [...seeded(), { name: 'TONE', values: ['a'] }] }));
    expect(getChosenValues()).toEqual({ INTERVIEW_LANGUAGE: 'Spanish' });
    applySharedPromptBundle(bundle({ variables: seeded(), variableValues: { INTERVIEW_LANGUAGE: 'German' } }));
    expect(getChosenValues().INTERVIEW_LANGUAGE).toBe('German');
    applySharedPromptBundle(bundle({ variables: seeded(), variableValues: { INTERVIEW_LANGUAGE: 'Klingon' } }));
    expect(getChosenValues().INTERVIEW_LANGUAGE).toBe('German');
  });

  it('apply_keeps_language_plus_five_user_variables', () => {
    ensureSeeded();
    const users = Array.from({ length: 6 }, (_, i) => ({ name: `V${i}`, values: ['a'] }));
    applySharedPromptBundle(bundle({ variables: users }));
    expect(getVariables().map((v) => v.name)).toEqual(['LANGUAGE', 'V0', 'V1', 'V2', 'V3', 'V4']);
    applySharedPromptBundle(bundle({ variables: [...seeded(), ...users] }));
    expect(getVariables().map((v) => v.name)).toEqual(['LANGUAGE', 'V0', 'V1', 'V2', 'V3', 'V4']);
  });

  it('collected_bundle_of_seeded_profile_is_still_empty', () => {
    ensureSeeded();
    localStorage.setItem('prompt_variables', JSON.stringify([{ name: 'LANGUAGE', values: ['Dart'] }]));
    expect(isEmptyBundle(collectLocalPromptBundle())).toBe(true);
  });
});
