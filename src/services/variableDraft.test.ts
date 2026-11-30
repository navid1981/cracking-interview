import { describe, expect, it } from 'vitest';
import { addValueToDraft, removeValueFromDraft, renameValueInDraft } from './variableDraft';

const isError = (r: unknown): r is { error: string } => typeof r === 'object' && r !== null && 'error' in r;

describe('addValueToDraft', () => {
  it('add_trims_and_appends', () => {
    expect(addValueToDraft(['Java'], null, '  Go ')).toEqual({ values: ['Java', 'Go'], pick: null });
  });

  it('add_does_not_change_pick', () => {
    expect(addValueToDraft(['Java'], 'Java', 'Go')).toEqual({ values: ['Java', 'Go'], pick: 'Java' });
  });

  it('add_rejects_empty_duplicate_too_long_and_eleventh', () => {
    const ten = Array.from({ length: 10 }, (_, i) => `v${i}`);
    const results = [
      addValueToDraft(['a'], null, '   '),
      addValueToDraft(['a'], null, ' a '),
      addValueToDraft(['a'], null, 'x'.repeat(61)),
      addValueToDraft(ten, null, 'new'),
    ];
    expect(results.every(isError)).toBe(true);
    const messages = results.map((r) => (r as { error: string }).error);
    expect(new Set(messages).size).toBe(4);
    expect(messages[1]).toContain('a');
    expect(messages[3]).toContain('10');
  });

  it('add_accepts_exactly_sixty_characters_and_the_tenth_value', () => {
    expect(isError(addValueToDraft(['a'], null, 'x'.repeat(60)))).toBe(false);
    expect(isError(addValueToDraft(Array.from({ length: 9 }, (_, i) => `v${i}`), null, 'tenth'))).toBe(false);
  });
});

describe('renameValueInDraft', () => {
  it('rename_keeps_pick_on_the_renamed_value', () => {
    expect(renameValueInDraft(['Java', 'Go'], 'Go', 1, ' Golang ')).toEqual({
      values: ['Java', 'Golang'],
      pick: 'Golang',
    });
  });

  it('rename_leaves_pick_when_another_value_is_renamed', () => {
    expect(renameValueInDraft(['Java', 'Go'], 'Java', 1, 'Golang')).toEqual({
      values: ['Java', 'Golang'],
      pick: 'Java',
    });
  });

  it('rename_rejects_duplicate_of_another_value_but_allows_same_text', () => {
    expect(isError(renameValueInDraft(['Java', 'Go'], null, 1, 'Java'))).toBe(true);
    expect(renameValueInDraft(['Java', 'Go'], null, 1, ' Go ')).toEqual({ values: ['Java', 'Go'], pick: null });
  });

  it('rename_rejects_empty_and_too_long', () => {
    expect(isError(renameValueInDraft(['a'], null, 0, ''))).toBe(true);
    expect(isError(renameValueInDraft(['a'], null, 0, 'x'.repeat(61)))).toBe(true);
  });
});

describe('removeValueFromDraft', () => {
  it('remove_clears_pick_when_it_was_the_removed_value', () => {
    expect(removeValueFromDraft(['Java', 'Go'], 'Go', 1)).toEqual({ values: ['Java'], pick: null });
  });

  it('remove_keeps_pick_otherwise', () => {
    expect(removeValueFromDraft(['Java', 'Go'], 'Java', 1)).toEqual({ values: ['Java'], pick: 'Java' });
  });
});

describe('placeholders inside values', () => {
  it('add_and_rename_reject_values_containing_a_placeholder', () => {
    const add = addValueToDraft(['a'], null, 'use {CONTENT}');
    expect(isError(add)).toBe(true);
    expect((add as { error: string }).error).toContain('{CONTENT}');
    expect(isError(renameValueInDraft(['a', 'b'], null, 1, '{MY_RESUME}'))).toBe(true);
    expect(isError(addValueToDraft(['a'], null, 'C{}'))).toBe(false);
  });
});

describe('digit-led placeholder tokens', () => {
  it('add_rejects_a_digit_led_token', () => {
    expect(isError(addValueToDraft(['a'], null, '{123}'))).toBe(true);
  });
});
