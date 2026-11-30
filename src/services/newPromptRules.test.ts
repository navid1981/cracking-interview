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

import { notesForPrompt, questionsComplete, buildAnswers } from './newPromptRules';
import type { BuilderQuestion } from './promptBuilder';

describe('notesForPrompt', () => {
  it('ai_notes_only_for_the_prompt_they_belong_to', () => {
    const st = { id: 'custom_1', notes: ['n'] };
    expect(notesForPrompt(st, 'custom_1')).toEqual(['n']);
    expect(notesForPrompt(st, 'custom_2')).toBeUndefined();
    expect(notesForPrompt(st, 'algorithm_optimal')).toBeUndefined();
    expect(notesForPrompt(st, null)).toBeUndefined();
    expect(notesForPrompt(null, 'custom_1')).toBeUndefined();
  });
});

describe('answers', () => {
  const qs: BuilderQuestion[] = [
    { id: 'a', text: 'Level?', type: 'choice', options: ['x', 'y'] },
    { id: 'b', text: 'Topics?', type: 'multi', options: ['p', 'q'] },
    { id: 'c', text: 'Else?', type: 'text' },
  ];

  it('only_choice_questions_are_required', () => {
    expect(questionsComplete(qs, {})).toBe(false);
    expect(questionsComplete(qs, { a: ' ' })).toBe(false);
    expect(questionsComplete(qs, { a: 'x' })).toBe(true); // multi none + text empty are fine
    expect(questionsComplete(qs, { a: 'x', b: [], c: '' })).toBe(true);
  });

  it('empty_answers_are_omitted_from_the_payload', () => {
    expect(buildAnswers(qs, { a: 'x', b: [], c: '  ' })).toEqual([{ id: 'a', question: 'Level?', answer: 'x' }]);
    expect(buildAnswers(qs, { a: 'x', b: ['p'], c: ' hi ' })).toEqual([
      { id: 'a', question: 'Level?', answer: 'x' },
      { id: 'b', question: 'Topics?', answer: ['p'] },
      { id: 'c', question: 'Else?', answer: 'hi' },
    ]);
  });
});
