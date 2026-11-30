import { describe, it, expect } from 'vitest';
import { checkNewPrompt, costNotice } from './newPromptRules';

const base = { name: 'My prompt', existingNames: ['Algorithm'], customCount: 0, maxCustom: 3 };

describe('checkNewPrompt', () => {
  it('new_prompt_rules_require_a_name', () => {
    expect(checkNewPrompt({ ...base, name: '   ' })).toEqual({ ok: false, message: 'Please enter a prompt name' });
    expect(checkNewPrompt(base)).toEqual({ ok: true, name: 'My prompt' });
    expect(checkNewPrompt({ ...base, name: '  Trim me ' })).toEqual({ ok: true, name: 'Trim me' });
  });

  it('new_prompt_rules_reject_duplicate_name', () => {
    expect(checkNewPrompt({ ...base, name: '  aLGOrithm ' })).toEqual({
      ok: false,
      message: 'A prompt with this name already exists. Please choose a different name.',
    });
  });

  it('new_prompt_rules_reject_when_three_custom_prompts_exist', () => {
    expect(checkNewPrompt({ ...base, customCount: 3 })).toEqual({
      ok: false,
      message: 'Maximum 3 custom prompts allowed. Please delete an existing custom prompt first.',
    });
    expect(checkNewPrompt({ ...base, customCount: 2 }).ok).toBe(true);
  });
});

describe('costNotice', () => {
  it('cost_notice_only_for_free_without_byo_key', () => {
    expect(costNotice({ isPro: true, hasByoKey: false, lifetimeUsed: 0, freeLimit: 5 })).toBeNull();
    expect(costNotice({ isPro: false, hasByoKey: true, lifetimeUsed: 0, freeLimit: 5 })).toBeNull();
    expect(costNotice({ isPro: false, hasByoKey: false, lifetimeUsed: 1, freeLimit: 5 })).toBe('This uses 1 of your 4 remaining requests.');
  });

  it('cost_notice_singular_and_plural_and_zero', () => {
    expect(costNotice({ isPro: false, hasByoKey: false, lifetimeUsed: 4, freeLimit: 5 })).toBe('This uses 1 of your 1 remaining request.');
    expect(costNotice({ isPro: false, hasByoKey: false, lifetimeUsed: 2, freeLimit: 5 })).toBe('This uses 1 of your 3 remaining requests.');
    expect(costNotice({ isPro: false, hasByoKey: false, lifetimeUsed: 5, freeLimit: 5 })).toBe('You have no free requests remaining.');
    expect(costNotice({ isPro: false, hasByoKey: false, lifetimeUsed: 9, freeLimit: 5 })).toBe('You have no free requests remaining.');
  });
});
