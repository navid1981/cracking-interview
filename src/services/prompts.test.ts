import { beforeEach, describe, expect, it } from 'vitest';
import {
  promptMentionsInterviewLanguage,
  PromptTemplate,
  buildPrompt,
  getAllTemplates,
  getConversationPrompts,
  normalizeTemplateId,
  findPromptsUsingVariable,
  CustomPromptsManager,
  newCustomPrompt,
} from './prompts';
import { ensureSeeded, saveVariables, setChosenValue } from './variables';

beforeEach(() => {
  localStorage.clear();
  ensureSeeded();
});

describe('normalizeTemplateId', () => {
  it('normalizes_legacy_code_review', () => {
    expect(normalizeTemplateId('code_review')).toBe('algorithm_optimal');
    expect(normalizeTemplateId('algorithm_beginner')).toBe('algorithm_optimal');
    expect(normalizeTemplateId(null)).toBe('algorithm_optimal');
    expect(normalizeTemplateId('')).toBe('algorithm_optimal');
    expect(normalizeTemplateId('exam_quiz')).toBe('exam_quiz');
    expect(normalizeTemplateId('system_design')).toBe('system_design');
    expect(normalizeTemplateId('custom_123')).toBe('custom_123');
  });
});

describe('Exam / Quiz template', () => {
  it('exam_quiz_is_listed_instead_of_code_review', () => {
    const labels = getAllTemplates().map(t => t.label);
    expect(labels).toContain('Exam / Quiz');
    expect(labels).not.toContain('Code Review');
    expect(labels.indexOf('Exam / Quiz')).toBe(labels.indexOf('System Design') + 1);
    expect(labels.indexOf('Explain Concept')).toBe(labels.indexOf('Exam / Quiz') + 1);
  });

  it('exam_quiz_prompt_keeps_choice_markers', () => {
    const page = 'Q1 ( ) Large ( ) Small\nQ2 [ ] Red [ ] Blue\nQ3 [choose: was | were]';
    const prompt = buildPrompt(PromptTemplate.ExamQuiz, page);
    expect(prompt).toContain(page);
    expect(prompt).toContain('EXPLANATION_START');
    expect(prompt).toContain('SOLUTION_END');
  });

  it('exam_quiz_prompt_explains_each_marker', () => {
    // Page text deliberately has no markers, so these can only come from the prompt's own rules.
    const prompt = buildPrompt(PromptTemplate.ExamQuiz, 'PAGE');
    expect(prompt).toContain('( )');
    expect(prompt).toContain('[ ]');
    expect(prompt).toContain('[choose:');
    expect(prompt).toContain('[blank]');
    expect(prompt).toContain('exact text');
    expect(prompt).toContain('leave SOLUTION empty');
  });

  it('exam_quiz_user_template_keeps_question_numbers', () => {
    const prompt = buildPrompt(PromptTemplate.ExamQuiz, 'PAGE');
    expect(prompt).toContain("question number");
    expect(prompt).not.toContain('exact option text only');
  });

  it('exam_quiz_puts_answers_in_explanation', () => {
    const prompt = buildPrompt(PromptTemplate.ExamQuiz, 'PAGE');
    expect(prompt).toContain('put the answers in EXPLANATION');
    expect(prompt).toContain('Put the answers in EXPLANATION');
    expect(prompt).not.toContain('leave EXPLANATION empty');
    expect(prompt).not.toContain('Leave EXPLANATION empty');
  });

  it('leftover_code_review_overrides_are_ignored', () => {
    localStorage.setItem('custom_code_review_system', 'LEFTOVER-SYSTEM-TEXT');
    localStorage.setItem('custom_code_review_user', 'LEFTOVER-USER-TEXT');
    expect(() => getAllTemplates()).not.toThrow();
    const prompt = buildPrompt(PromptTemplate.ExamQuiz, 'x');
    expect(prompt).not.toContain('LEFTOVER');
  });
});

describe('page text is inserted verbatim', () => {
  const TRICKY = "Cost $$5, match $&, before $`, after $', group $1, named $<n>, braces {PROBLEM} and {LANGUAGE}";

  it('buildPrompt_keeps_dollar_patterns_and_placeholders', () => {
    const prompt = buildPrompt(PromptTemplate.ExamQuiz, TRICKY);
    expect(prompt).toContain(TRICKY);
    expect(prompt.split(TRICKY).length - 1).toBe(1);
  });

  it('getConversationPrompts_keeps_dollar_patterns_and_placeholders', () => {
    const { userMessage } = getConversationPrompts(PromptTemplate.ExamQuiz, TRICKY);
    expect(userMessage).toContain(TRICKY);
    expect(userMessage.split(TRICKY).length - 1).toBe(1);
  });

  it('buildPrompt_fallback_without_template_keeps_text', () => {
    const prompt = buildPrompt('no_such_template', TRICKY);
    expect(prompt).toContain(TRICKY);
  });
});

describe('findPromptsUsingVariable', () => {
  it('finds_prompts_using_language', () => {
    const names = findPromptsUsingVariable('LANGUAGE');
    expect(names).toContain('Algorithm - Optimal');
    expect(names).not.toContain('Algorithm - Beginner');
    expect(names).not.toContain('Exam / Quiz');
  });

  it('finds_custom_prompt_and_builtin_override_usage', () => {
    CustomPromptsManager.save({
      id: 'custom_1',
      name: 'Mine',
      systemPrompt: 'sys',
      userPrompt: 'Use a {TONE} tone: {CONTENT}',
      supportsLanguage: false,
    });
    localStorage.setItem('custom_system_design_system', 'Be {TONE}.');
    const names = findPromptsUsingVariable('TONE');
    expect(names).toContain('📝 Mine');
    expect(names).toContain('System Design');
    expect(names).toHaveLength(2);
  });

  it('finds_none_for_unused_name', () => {
    expect(findPromptsUsingVariable('NOPE_NOT_USED')).toEqual([]);
  });
});

describe('variables in prompts', () => {
  it('variables_replaced_in_system_and_user_prompt', () => {
    saveVariables([
      { name: 'LANGUAGE', values: ['Java', 'Go'] },
      { name: 'TONE', values: ['Formal'] },
    ]);
    setChosenValue('LANGUAGE', 'Go');
    CustomPromptsManager.save({
      id: 'custom_v',
      name: 'V',
      systemPrompt: 'Answer in {TONE}.',
      userPrompt: 'Use {LANGUAGE}: {CONTENT}',
      supportsLanguage: false,
    });
    const prompt = buildPrompt('custom_v', 'PAGE');
    expect(prompt).toContain('Answer in Formal.');
    expect(prompt).toContain('Use Go: PAGE');
  });

  it('language_defaults_to_first_value_without_choice', () => {
    const prompt = buildPrompt(PromptTemplate.AlgorithmOptimal, 'x');
    expect(prompt).toContain('Java');
    expect(prompt).not.toContain('{LANGUAGE}');
  });

  it('page_text_with_variable_names_stays_verbatim', () => {
    const text = 'see {LANGUAGE} and {TONE} and $&';
    saveVariables([
      { name: 'LANGUAGE', values: ['Java'] },
      { name: 'TONE', values: ['Formal'] },
    ]);
    const prompt = buildPrompt(PromptTemplate.AlgorithmOptimal, text);
    expect(prompt.split(text).length - 1).toBe(1);
    const { userMessage } = getConversationPrompts(PromptTemplate.AlgorithmOptimal, text);
    expect(userMessage.split(text).length - 1).toBe(1);
  });

  it('old_custom_prompt_with_supports_language_flag_still_works', () => {
    CustomPromptsManager.save({
      id: 'custom_old',
      name: 'Old',
      systemPrompt: 'sys',
      userPrompt: 'Solve in {LANGUAGE}: {CONTENT}',
      supportsLanguage: true,
    });
    expect(buildPrompt('custom_old', 'P')).toContain('Solve in Java: P');
  });

  it('new_custom_prompts_write_supports_language_false', () => {
    const p = newCustomPrompt({ id: 'c1', name: 'N', systemPrompt: 's', userPrompt: 'u' });
    expect(p.supportsLanguage).toBe(false);
    CustomPromptsManager.save(p);
    expect(CustomPromptsManager.getById('c1')?.supportsLanguage).toBe(false);
  });
});

describe('document placeholders are single-pass', () => {
  it('document_text_is_never_re_expanded', () => {
    ensureSeeded();
    localStorage.setItem(
      'document_placeholders',
      JSON.stringify([
        { name: 'DOC_A', extractedText: 'A mentions {DOC_B} and {CONTENT} and $&' },
        { name: 'DOC_B', extractedText: 'BEE' },
      ]),
    );
    localStorage.setItem(
      'custom_prompts',
      JSON.stringify([{ id: 'custom_9', name: 'Docs', systemPrompt: 'sys', userPrompt: 'Use {DOC_A} then {DOC_B}: {CONTENT}', supportsLanguage: false }]),
    );
    const prompt = buildPrompt('custom_9', 'PAGE');
    expect(prompt).toContain('Use A mentions {DOC_B} and {CONTENT} and $& then BEE: PAGE');
  });
});

describe('findPromptsUsingVariable edge cases', () => {
  it('empty_name_matches_nothing', () => {
    localStorage.setItem(
      'custom_prompts',
      JSON.stringify([{ id: 'custom_1', name: 'Braces', systemPrompt: 'function f() {}', userPrompt: 'a {} b {CONTENT}', supportsLanguage: false }]),
    );
    expect(findPromptsUsingVariable('')).toEqual([]);
    expect(findPromptsUsingVariable('   ')).toEqual([]);
  });
});

describe('page text can never pull in documents or variables', () => {
  const docs = () =>
    localStorage.setItem('document_placeholders', JSON.stringify([{ name: 'MY_RESUME', extractedText: 'RESUME' }]));
  const custom = (userPrompt: string, systemPrompt = 'sys') =>
    localStorage.setItem('custom_prompts', JSON.stringify([{ id: 'custom_7', name: 'T', systemPrompt, userPrompt, supportsLanguage: false }]));

  it('buildPrompt_keeps_document_tokens_in_page_text_literal', () => {
    ensureSeeded();
    docs();
    custom('Q: {CONTENT} / resume {MY_RESUME}');
    expect(buildPrompt('custom_7', 'see {MY_RESUME} and {CONTENT}')).toContain(
      'Q: see {MY_RESUME} and {CONTENT} / resume RESUME',
    );
  });

  it('getConversationPrompts_keeps_document_tokens_in_page_text_literal', () => {
    ensureSeeded();
    docs();
    custom('Q: {CONTENT} / resume {MY_RESUME}');
    expect(getConversationPrompts('custom_7', 'see {MY_RESUME}').userMessage).toBe(
      'Q: see {MY_RESUME} / resume RESUME',
    );
  });

  it('system_prompt_still_gets_documents_and_variables', () => {
    ensureSeeded();
    docs();
    custom('u {CONTENT}', 'sys {MY_RESUME} {LANGUAGE}');
    expect(buildPrompt('custom_7', 'x')).toContain('sys RESUME Java');
  });

  it('stored_variables_cannot_hijack_content_or_inject_placeholders', () => {
    ensureSeeded();
    localStorage.setItem(
      'prompt_variables',
      JSON.stringify([
        { name: 'LANGUAGE', values: ['Java'] },
        { name: 'CONTENT', values: ['HIJACK'] },
        { name: 'X', values: ['{CONTENT}'] },
      ]),
    );
    custom('page={CONTENT} x={X}');
    expect(buildPrompt('custom_7', 'PAGE')).toContain('page=PAGE x={X}');
  });
});

describe('stored documents cannot take over app placeholders', () => {
  const custom = (userPrompt: string) =>
    localStorage.setItem('custom_prompts', JSON.stringify([{ id: 'custom_8', name: 'T', systemPrompt: 'sys', userPrompt, supportsLanguage: false }]));

  it('document_named_like_an_app_placeholder_cannot_take_over_content', () => {
    ensureSeeded();
    localStorage.setItem(
      'document_placeholders',
      JSON.stringify([
        { name: 'CONTENT', extractedText: 'DOCTEXT' },
        { name: 'problem', extractedText: 'DOCTEXT2' },
      ]),
    );
    custom('q={CONTENT} p={PROBLEM}');
    expect(buildPrompt('custom_8', 'PAGE')).toContain('q=PAGE p=PAGE');
  });

  it('document_without_text_keeps_its_token', () => {
    ensureSeeded();
    localStorage.setItem('document_placeholders', JSON.stringify([{ name: 'MY_RESUME' }]));
    custom('r={MY_RESUME}');
    expect(buildPrompt('custom_8', 'PAGE')).toContain('r={MY_RESUME}');
  });
});


describe('interview language from Variables', () => {
  const custom = () =>
    localStorage.setItem(
      'custom_prompts',
      JSON.stringify([
        { id: 'custom_9', name: 'T', systemPrompt: 'sys {INTERVIEW_LANGUAGE}', userPrompt: 'u {INTERVIEW_LANGUAGE} {CONTENT}', supportsLanguage: false },
      ]),
    );

  it('conversation_prompt_uses_the_variable_pick', () => {
    custom();
    setChosenValue('INTERVIEW_LANGUAGE', 'Spanish');
    const spanish = 'The interview is conducted in Spanish. You MUST respond entirely in Spanish.';
    const picked = getConversationPrompts('custom_9', 'hola');
    expect(picked.systemPrompt).toContain(spanish);
    expect(picked.userMessage).toContain(spanish);

    setChosenValue('INTERVIEW_LANGUAGE', null);
    const auto = 'Respond in the same language the interviewer is using.';
    const none = getConversationPrompts('custom_9', 'hi');
    expect(none.systemPrompt).toContain(auto);
    expect(none.userMessage).toContain(auto);
  });
});

describe('promptMentionsInterviewLanguage', () => {
  beforeEach(() => localStorage.clear());
  it('verbal_interview_prompt_mentions_it', () => {
    expect(promptMentionsInterviewLanguage(PromptTemplate.VerbalInterviewAudio)).toBe(true);
  });
  it('algorithm_prompt_does_not', () => {
    expect(promptMentionsInterviewLanguage(PromptTemplate.AlgorithmOptimal)).toBe(false);
  });
  it('edited_built_in_and_custom_prompts_are_checked', () => {
    localStorage.setItem(`custom_${PromptTemplate.AlgorithmOptimal}_user`, 'Answer in {INTERVIEW_LANGUAGE}: {CONTENT}');
    expect(promptMentionsInterviewLanguage(PromptTemplate.AlgorithmOptimal)).toBe(true);
    CustomPromptsManager.save({ id: 'custom_x', name: 'X', systemPrompt: 'sys {INTERVIEW_LANGUAGE}', userPrompt: '{CONTENT}', supportsLanguage: false });
    expect(promptMentionsInterviewLanguage('custom_x')).toBe(true);
    CustomPromptsManager.save({ id: 'custom_y', name: 'Y', systemPrompt: 'sys', userPrompt: '{CONTENT}', supportsLanguage: false });
    expect(promptMentionsInterviewLanguage('custom_y')).toBe(false);
  });
});
