import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  DEFAULT_LANGUAGES,
  applyVariables,
  effectiveValues,
  ensureSeeded,
  getChosenValues,
  getVariables,
  mergeChosenValues,
  saveVariables,
  setChosenValue,
  summarizeVariables,
  summarizeDocuments,
  namesForbiddenToDocuments,
  snapshotVariables,
  changedSince,
  findNameConflicts,
  findPlaceholderToken,
  sanitizeVariables,
  MAX_VARIABLES,
  toPlaceholderKey,
  validateVariables,
  BUILT_IN_NAMES,
  getInterviewLanguagePick,
  migrateInterviewLanguage,
  canAddVariable,
  type PromptVariable,
} from './variables';

const LANGUAGE: PromptVariable = { name: 'LANGUAGE', values: ['Java', 'Python', 'Go'] };
const TONE: PromptVariable = { name: 'TONE', values: ['Formal', 'Casual'] };

beforeEach(() => {
  localStorage.clear();
});

describe('toPlaceholderKey', () => {
  it('normalizes like document placeholder names', () => {
    expect(toPlaceholderKey('  my var! ')).toBe('MY_VAR');
    expect(toPlaceholderKey('a-b')).toBe('AB');
  });
});

describe('seeding', () => {
  it('seed_creates_language_with_nine_languages', () => {
    ensureSeeded();
    expect(DEFAULT_LANGUAGES).toHaveLength(9);
    expect(getVariables()).toEqual([{ name: 'LANGUAGE', values: [...DEFAULT_LANGUAGES] }]);
  });

  it('seed_migrates_real_old_language', () => {
    localStorage.setItem('language', 'Python');
    ensureSeeded();
    expect(getChosenValues()).toEqual({ LANGUAGE: 'Python' });
  });

  it('seed_without_old_language_stores_nothing', () => {
    ensureSeeded();
    expect(getChosenValues()).toEqual({});
    expect(effectiveValues(getVariables(), getChosenValues()).LANGUAGE).toBe('Java');
  });

  it('seed_is_idempotent', () => {
    ensureSeeded();
    const edited = [{ name: 'LANGUAGE', values: ['Rust'] }, { name: 'TONE', values: ['a'] }];
    localStorage.setItem('prompt_variables', JSON.stringify(edited));
    localStorage.setItem('language', 'Python');
    ensureSeeded();
    expect(JSON.parse(localStorage.getItem('prompt_variables')!)).toEqual(edited);
    expect(getChosenValues()).toEqual({});
  });
});

describe('applyVariables', () => {
  it('apply_replaces_in_system_style_text', () => {
    expect(
      applyVariables('Use {LANGUAGE} in a {TONE} tone', [LANGUAGE, TONE], { LANGUAGE: 'Go' }),
    ).toBe('Use Go in a Formal tone');
  });

  it('apply_is_single_pass_and_dollar_safe', () => {
    // `$&` / `$$` in a value are inserted verbatim (function replacer); text is scanned in one pass.
    const lang: PromptVariable = { name: 'LANGUAGE', values: ['$& cost $$'] };
    expect(applyVariables('Use {LANGUAGE} now {TONE}', [lang, TONE], {})).toBe('Use $& cost $$ now Formal');
    expect(applyVariables('cost $$', [lang, TONE], {})).toBe('cost $$');
    // A value that contains a {TOKEN} is never substituted (it would otherwise inject a placeholder).
    const sneaky: PromptVariable = { name: 'LANGUAGE', values: ['$& {TONE}'] };
    expect(applyVariables('Use {LANGUAGE} now', [sneaky, TONE], {})).toBe('Use {LANGUAGE} now');
  });

  it('apply_falls_back_when_chosen_value_removed', () => {
    expect(
      applyVariables('{LANGUAGE} {FOO} {language}', [LANGUAGE], { LANGUAGE: 'COBOL' }),
    ).toBe('Java {FOO} {language}');
  });
});

describe('validateVariables', () => {
  it('validate_accepts_valid_set', () => {
    expect(validateVariables([LANGUAGE, TONE, { name: 'my var', values: ['a'] }], [])).toBeNull();
  });

  it('validate_rejects', () => {
    const msgs = [
      validateVariables([{ name: '1ABC', values: ['a'] }], []),
      validateVariables([{ name: '', values: ['a'] }], []),
      validateVariables([TONE, { name: 'tone', values: ['a'] }], []),
      validateVariables([{ name: 'CONTENT', values: ['a'] }], []),
      validateVariables([{ name: 'DOCX', values: ['a'] }], ['DOCX']),
      validateVariables(
        Array.from({ length: 6 }, (_, i) => ({ name: `V${i}`, values: ['a'] })),
        [],
      ),
      validateVariables([{ name: 'EMPTYSET', values: [] }], []),
      validateVariables(
        [{ name: 'MANY', values: Array.from({ length: 11 }, (_, i) => `v${i}`) }],
        [],
      ),
      validateVariables([{ name: 'BLANKVAL', values: ['a', '  '] }], []),
      validateVariables([{ name: 'DUPVAL', values: ['a', ' a '] }], []),
      validateVariables([{ name: 'LONGVAL', values: ['x'.repeat(61)] }], []),
    ];
    for (const m of msgs) {
      expect(typeof m).toBe('string');
      expect(m).toBeTruthy();
    }
    expect(new Set(msgs).size).toBe(msgs.length);
    expect(msgs[0]).toContain('1ABC');
    expect(msgs[3]).toContain('CONTENT');
    expect(msgs[4]).toContain('DOCX');
    expect(msgs[6]).toContain('EMPTYSET');
    expect(msgs[8]).toContain('BLANKVAL');
    expect(msgs[10]).toContain('LONGVAL');
  });
});

describe('saveVariables / chosen values', () => {
  it('save_prunes_chosen_for_removed_variable_or_value', () => {
    saveVariables([LANGUAGE, TONE]);
    setChosenValue('LANGUAGE', 'Go');
    setChosenValue('TONE', 'Formal');
    expect(getChosenValues()).toEqual({ LANGUAGE: 'Go', TONE: 'Formal' });
    // TONE removed → its choice is pruned; LANGUAGE's values are fixed, so its choice stays.
    saveVariables([{ name: 'LANGUAGE', values: ['Java', 'Python'] }]);
    expect(getChosenValues()).toEqual({ LANGUAGE: 'Go' });
    saveVariables([{ name: 'LANGUAGE', values: [] }, { name: 'TONE', values: ['Casual'] }]);
    setChosenValue('TONE', 'Casual');
    saveVariables([{ name: 'LANGUAGE', values: [] }, { name: 'TONE', values: ['Formal'] }]);
    expect(getChosenValues()).toEqual({ LANGUAGE: 'Go' });
  });

  it('setChosenValue null removes', () => {
    setChosenValue('LANGUAGE', 'Go');
    setChosenValue('LANGUAGE', null);
    expect(getChosenValues()).toEqual({});
  });
});

describe('mergeChosenValues', () => {
  it('merge_keeps_local_when_remote_absent', () => {
    expect(mergeChosenValues({ LANGUAGE: 'Python' }, undefined, [LANGUAGE])).toEqual({ LANGUAGE: 'Python' });
    expect(mergeChosenValues({ LANGUAGE: 'Python' }, {}, [LANGUAGE])).toEqual({ LANGUAGE: 'Python' });
  });

  it('merge_remote_keys_win_and_invalid_pruned', () => {
    expect(
      mergeChosenValues({ LANGUAGE: 'Python' }, { LANGUAGE: 'Go', GHOST: 'x' }, [LANGUAGE]),
    ).toEqual({ LANGUAGE: 'Go' });
  });
});

describe('limit of variables', () => {
  it('validate_rejects_sixth_variable', () => {
    expect(MAX_VARIABLES).toBe(5);
    const five = Array.from({ length: 5 }, (_, i) => ({ name: `V${i}`, values: ['a'] }));
    expect(validateVariables(five, [])).toBeNull();
    const msg = validateVariables([...five, { name: 'V5', values: ['a'] }], []);
    expect(msg).not.toBeNull();
    expect(msg).toContain('5');
  });
});

describe('summaries', () => {
  it('summarize_variables_shows_braces_and_all_items', () => {
    const IL = ' · {INTERVIEW_LANGUAGE}: Auto-detect (Multilingual)';
    expect(summarizeVariables([LANGUAGE, TONE], {})).toBe('{LANGUAGE}: Java · {TONE}: Formal' + IL);
    expect(summarizeVariables([LANGUAGE, TONE], { TONE: 'Casual' })).toBe('{LANGUAGE}: Java · {TONE}: Casual' + IL);
    const five = ['A', 'B', 'C', 'D', 'E'].map((name) => ({ name, values: ['x'] }));
    expect(summarizeVariables(five, {})).toBe('{A}: x · {B}: x · {C}: x · {D}: x · {E}: x' + IL);
    expect(summarizeVariables([], {})).toBe('{INTERVIEW_LANGUAGE}: Auto-detect (Multilingual)');
  });

  it('summary_includes_interview_language', () => {
    expect(summarizeVariables([LANGUAGE], {})).toBe('{LANGUAGE}: Java · {INTERVIEW_LANGUAGE}: Auto-detect (Multilingual)');
    expect(summarizeVariables([LANGUAGE], { INTERVIEW_LANGUAGE: 'Spanish' })).toBe(
      '{LANGUAGE}: Java · {INTERVIEW_LANGUAGE}: Spanish',
    );
    // An unknown pick reads as the default.
    expect(summarizeVariables([], { INTERVIEW_LANGUAGE: 'Klingon' })).toBe('{INTERVIEW_LANGUAGE}: Auto-detect (Multilingual)');
  });

  it('add_variable_hidden_at_five_user_variables', () => {
    expect(canAddVariable(0)).toBe(true);
    expect(canAddVariable(MAX_VARIABLES - 1)).toBe(true);
    expect(canAddVariable(MAX_VARIABLES)).toBe(false);
    expect(canAddVariable(MAX_VARIABLES + 1)).toBe(false);
  });

  it('summarize_documents_shows_file_names', () => {
    expect(
      summarizeDocuments([
        { name: 'MY_RESUME', file_name: 'resume.pdf' },
        { name: 'LETTER', file_name: 'cover.docx' },
      ]),
    ).toBe('{MY_RESUME}: resume.pdf · {LETTER}: cover.docx');
    expect(summarizeDocuments([])).toBe('');
  });
});

describe('normalization on save (review round 1)', () => {
  it('save_normalizes_names_and_trims_values', () => {
    saveVariables([{ name: 'my var', values: [' a ', 'b'] }]);
    expect(getVariables()).toEqual([{ name: 'MY_VAR', values: ['a', 'b'] }]);
    expect(applyVariables('x {MY_VAR}', getVariables(), {})).toBe('x a');
  });

  it('save_prunes_chosen_against_normalized_names', () => {
    saveVariables([{ name: 'tone', values: ['Formal', 'Casual'] }]);
    setChosenValue('TONE', 'Casual');
    saveVariables([{ name: 'my tone', values: ['Casual'] }]);
    expect(getChosenValues()).toEqual({});
    saveVariables([{ name: 'tone', values: ['Formal', 'Casual'] }]);
    setChosenValue('TONE', 'Casual');
    saveVariables([{ name: 'Tone', values: [' Casual ', 'Formal'] }]);
    expect(getChosenValues()).toEqual({ TONE: 'Casual' });
  });

  it('validate_rejects_post_normalization_duplicate', () => {
    const m = validateVariables(
      [{ name: 'my var', values: ['a'] }, { name: 'MY_VAR', values: ['a'] }],
      [],
    );
    expect(m).toContain('MY_VAR');
  });
});

describe('reseeding corrupt state (review round 1)', () => {
  it('reseeds_on_corrupt_json', () => {
    localStorage.setItem('prompt_variables', '{not json');
    ensureSeeded();
    expect(getVariables()).toEqual([{ name: 'LANGUAGE', values: [...DEFAULT_LANGUAGES] }]);
  });

  it('reseeds_on_non_array_json', () => {
    localStorage.setItem('prompt_variables', '{}');
    ensureSeeded();
    expect(getVariables()).toEqual([{ name: 'LANGUAGE', values: [...DEFAULT_LANGUAGES] }]);
  });

  it('keeps_valid_edited_array', () => {
    const edited = [{ name: 'LANGUAGE', values: ['Rust'] }, { name: 'TONE', values: ['a'] }];
    localStorage.setItem('prompt_variables', JSON.stringify(edited));
    ensureSeeded();
    expect(JSON.parse(localStorage.getItem('prompt_variables')!)).toEqual(edited);
    expect(getVariables()).toEqual([{ name: 'LANGUAGE', values: [...DEFAULT_LANGUAGES] }, { name: 'TONE', values: ['a'] }]);
  });
});

describe('placeholder name conflicts', () => {
  const ok = [{ name: 'X', values: ['a'] }];

  it('app_placeholders_are_reserved_even_typed_with_braces_or_lowercase', () => {
    for (const name of ['CONTENT', '{CONTENT}', 'content', '{Problem}', 'interview_language', '{INTERVIEW_LANGUAGE}']) {
      const msg = validateVariables([{ name, values: ['a'] }], []);
      expect(msg, name).not.toBeNull();
      expect(msg, name).toContain('reserved');
    }
    expect(validateVariables(ok, [])).toBeNull();
  });

  it('document_names_conflict_case_and_brace_insensitively', () => {
    for (const doc of ['TONE', 'tone', '{Tone}', ' to ne ']) {
      const msg = validateVariables([{ name: doc === ' to ne ' ? 'TO_NE' : 'TONE', values: ['a'] }], [doc]);
      expect(msg, doc).not.toBeNull();
      expect(msg, doc).toContain('document');
    }
  });

  it('names_forbidden_to_documents_cover_app_placeholders_language_and_variables', () => {
    const forbidden = namesForbiddenToDocuments(['TONE', 'tone']);
    for (const n of ['CONTENT', 'PROBLEM', 'INTERVIEW_LANGUAGE', 'LANGUAGE', 'TONE']) {
      expect(forbidden).toContain(n);
    }
  });

  it('find_name_conflicts_reports_names_used_twice_or_reserved', () => {
    expect(findNameConflicts(['TONE', 'LANGUAGE'], ['tone', 'MY_RESUME'])).toEqual(['TONE']);
    expect(findNameConflicts(['CONTENT'], [])).toEqual(['CONTENT']);
    expect(findNameConflicts([], ['{problem}', 'LANGUAGE'])).toEqual(['LANGUAGE', 'PROBLEM']);
    expect(findNameConflicts(['LANGUAGE', 'TONE'], ['MY_RESUME'])).toEqual([]);
  });
});

describe('placeholders inside values', () => {
  it('find_placeholder_token', () => {
    expect(findPlaceholderToken('hello')).toBeNull();
    expect(findPlaceholderToken('{ x }')).toBeNull();
    expect(findPlaceholderToken('C{}')).toBeNull();
    expect(findPlaceholderToken('use {CONTENT} here')).toBe('{CONTENT}');
    expect(findPlaceholderToken('{my_resume}')).toBe('{my_resume}');
  });

  it('values_cannot_contain_placeholders', () => {
    for (const val of ['{CONTENT}', 'see {MY_RESUME}', 'a {TONE} b', '{INTERVIEW_LANGUAGE}']) {
      const msg = validateVariables([{ name: 'X', values: [val] }], []);
      expect(msg, val).not.toBeNull();
      expect(msg, val).toContain('placeholder');
    }
    expect(validateVariables([{ name: 'X', values: ['C++', 'a { b', '{}'] }], [])).toBeNull();
  });
});

describe('blocked or full storage', () => {
  afterEach(() => vi.restoreAllMocks());

  const block = () =>
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });

  it('ensure_seeded_never_throws_when_storage_is_blocked', () => {
    block();
    expect(() => ensureSeeded()).not.toThrow();
  });

  it('save_variables_and_set_chosen_report_failure', () => {
    ensureSeeded();
    expect(saveVariables([{ name: 'TONE', values: ['a'] }])).toBe(true);
    expect(setChosenValue('TONE', 'a')).toBe(true);
    block();
    expect(saveVariables([{ name: 'TONE', values: ['a', 'b'] }])).toBe(false);
    expect(setChosenValue('TONE', 'b')).toBe(false);
  });
});

describe('changes made elsewhere while a screen is open', () => {
  beforeEach(() => ensureSeeded());

  it('snapshot_detects_definition_and_choice_changes', () => {
    const snap = snapshotVariables();
    expect(changedSince(snap)).toBe(false);
    saveVariables([{ name: 'LANGUAGE', values: [] }, { name: 'TONE', values: ['a'] }]);
    expect(changedSince(snap)).toBe(true);
    const snap2 = snapshotVariables();
    expect(changedSince(snap2)).toBe(false);
    setChosenValue('LANGUAGE', 'Go');
    expect(changedSince(snap2)).toBe(true);
  });

  it('snapshot_is_stable_across_key_order', () => {
    saveVariables([{ name: 'LANGUAGE', values: ['Java', 'Go'] }, { name: 'TONE', values: ['a'] }]);
    setChosenValue('TONE', 'a');
    setChosenValue('LANGUAGE', 'Go');
    const a = snapshotVariables();
    localStorage.setItem('prompt_variable_values', JSON.stringify({ LANGUAGE: 'Go', TONE: 'a' }));
    expect(changedSince(a)).toBe(false);
  });
});

describe('guarantee backstops', () => {
  it('find_placeholder_token_includes_digit_led_names', () => {
    expect(findPlaceholderToken('{123}')).toBe('{123}');
    expect(findPlaceholderToken('x {2024_CV} y')).toBe('{2024_CV}');
    const msg = validateVariables([{ name: 'X', values: ['{123}'] }], []);
    expect(msg).not.toBeNull();
    expect(msg).toContain('placeholder');
  });

  it('apply_variables_skips_reserved_names_and_placeholder_values', () => {
    const variables = [
      { name: 'CONTENT', values: ['HIJACK'] },
      { name: 'X', values: ['{CONTENT}'] },
      { name: 'OK', values: ['fine'] },
    ];
    expect(applyVariables('{CONTENT} {X} {OK}', variables, {})).toBe('{CONTENT} {X} fine');
  });

  it('sanitize_variables_drops_bad_names_values_and_duplicates', () => {
    const out = sanitizeVariables([
      { name: 'content', values: ['a'] },
      { name: 'my var', values: ['x', '{CONTENT}', '', ' x ', 'y', 'z'.repeat(61)] },
      { name: '1bad', values: ['a'] },
      { name: 'MY_VAR', values: ['dup'] },
      { name: 'EMPTYSET', values: ['{CONTENT}'] },
    ]);
    expect(out).toEqual([{ name: 'MY_VAR', values: ['x', 'y'] }]);
  });

  it('sanitize_variables_caps_variables_and_values', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ name: `V${i}`, values: Array.from({ length: 14 }, (_, j) => `v${j}`) }));
    const out = sanitizeVariables(many);
    expect(out).toHaveLength(5);
    expect(out[0].values).toHaveLength(10);
  });
});

describe('built-in variables (LANGUAGE fixed, INTERVIEW_LANGUAGE pick)', () => {
  it('built_in_names', () => {
    expect(BUILT_IN_NAMES).toEqual(['LANGUAGE', 'INTERVIEW_LANGUAGE']);
  });

  it('language_values_are_fixed', () => {
    localStorage.setItem('prompt_variables', JSON.stringify([{ name: 'LANGUAGE', values: ['Dart'] }, TONE]));
    expect(getVariables()).toEqual([{ name: 'LANGUAGE', values: [...DEFAULT_LANGUAGES] }, TONE]);
    // A stored pick that is not one of the fixed values falls back to the first.
    expect(effectiveValues(getVariables(), { LANGUAGE: 'Dart' }).LANGUAGE).toBe('Java');
    // Saving an edited LANGUAGE also stores the fixed list.
    saveVariables([{ name: 'LANGUAGE', values: ['Rust'] }]);
    expect(getVariables()).toEqual([{ name: 'LANGUAGE', values: [...DEFAULT_LANGUAGES] }]);
  });

  it('migrate_interview_language_once', () => {
    localStorage.setItem('interview_language', 'es');
    migrateInterviewLanguage();
    expect(getChosenValues().INTERVIEW_LANGUAGE).toBe('Spanish');
    expect(getInterviewLanguagePick()).toBe('Spanish');
    expect(localStorage.getItem('interview_language')).toBe('es');
    // Runs once: a later explicit reset to Auto-detect (pick removed) is not undone.
    setChosenValue('INTERVIEW_LANGUAGE', null);
    migrateInterviewLanguage();
    expect(getChosenValues().INTERVIEW_LANGUAGE).toBeUndefined();

    localStorage.clear();
    setChosenValue('INTERVIEW_LANGUAGE', 'French');
    localStorage.setItem('interview_language', 'es');
    migrateInterviewLanguage();
    expect(getChosenValues().INTERVIEW_LANGUAGE).toBe('French');

    localStorage.clear();
    localStorage.setItem('interview_language', 'garbage');
    migrateInterviewLanguage();
    expect(getChosenValues()).toEqual({});
    expect(getInterviewLanguagePick()).toBe('Auto-detect (Multilingual)');

    localStorage.clear();
    localStorage.setItem('interview_language', 'de');
    ensureSeeded();
    expect(getChosenValues()).toEqual({ INTERVIEW_LANGUAGE: 'German' });
  });

  it('interview_language_pick_defaults_and_ignores_invalid', () => {
    expect(getInterviewLanguagePick()).toBe('Auto-detect (Multilingual)');
    setChosenValue('INTERVIEW_LANGUAGE', 'Klingon');
    expect(getInterviewLanguagePick()).toBe('Auto-detect (Multilingual)');
    setChosenValue('INTERVIEW_LANGUAGE', 'Japanese');
    expect(getInterviewLanguagePick()).toBe('Japanese');
  });

  it('merge_keeps_interview_language_pick', () => {
    expect(
      mergeChosenValues({ LANGUAGE: 'Python' }, { INTERVIEW_LANGUAGE: 'Spanish' }, [LANGUAGE]),
    ).toEqual({ LANGUAGE: 'Python', INTERVIEW_LANGUAGE: 'Spanish' });
    expect(
      mergeChosenValues({ INTERVIEW_LANGUAGE: 'Spanish' }, { INTERVIEW_LANGUAGE: 'Klingon' }, [LANGUAGE]),
    ).toEqual({});
    // Saving definitions keeps a valid pick too.
    setChosenValue('INTERVIEW_LANGUAGE', 'Hindi');
    saveVariables([TONE]);
    expect(getChosenValues()).toEqual({ INTERVIEW_LANGUAGE: 'Hindi' });
  });

  it('validate_allows_five_user_variables_besides_language', () => {
    const lang = { name: 'LANGUAGE', values: [...DEFAULT_LANGUAGES] };
    const five = Array.from({ length: 5 }, (_, i) => ({ name: `V${i}`, values: ['a'] }));
    expect(validateVariables([lang, ...five], [])).toBeNull();
    const msg = validateVariables([lang, ...five, { name: 'V5', values: ['a'] }], []);
    expect(msg).not.toBeNull();
    expect(msg).toContain('5');
  });

  it('sanitize_keeps_language_plus_five', () => {
    const users = Array.from({ length: 7 }, (_, i) => ({ name: `V${i}`, values: ['a'] }));
    const out = sanitizeVariables([...users.slice(0, 3), { name: 'LANGUAGE', values: ['Dart'] }, ...users.slice(3)]);
    expect(out.map((v) => v.name)).toEqual(['V0', 'V1', 'V2', 'LANGUAGE', 'V3', 'V4']);
    expect(out.find((v) => v.name === 'LANGUAGE')?.values).toEqual([...DEFAULT_LANGUAGES]);
  });

  it('interview_language_name_still_reserved', () => {
    const msg = validateVariables([{ name: 'INTERVIEW_LANGUAGE', values: ['a'] }], []);
    expect(msg).toContain('reserved');
    expect(sanitizeVariables([{ name: 'interview language', values: ['a'] }])).toEqual([]);
    expect(applyVariables('{INTERVIEW_LANGUAGE}', [{ name: 'INTERVIEW_LANGUAGE', values: ['x'] }], {})).toBe(
      '{INTERVIEW_LANGUAGE}',
    );
    expect(namesForbiddenToDocuments([])).toContain('INTERVIEW_LANGUAGE');
  });
});
