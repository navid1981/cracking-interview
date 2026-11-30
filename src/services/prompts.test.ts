import { beforeEach, describe, expect, it } from 'vitest';
import {
  PromptTemplate,
  ProgrammingLanguage,
  buildPrompt,
  getAllTemplates,
  getConversationPrompts,
  normalizeTemplateId,
  findPromptsUsingVariable,
  CustomPromptsManager,
} from './prompts';

beforeEach(() => {
  localStorage.clear();
});

describe('normalizeTemplateId', () => {
  it('normalizes_legacy_code_review', () => {
    expect(normalizeTemplateId('code_review')).toBe('algorithm_optimal');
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
    const prompt = buildPrompt(PromptTemplate.ExamQuiz, ProgrammingLanguage.Java, page);
    expect(prompt).toContain(page);
    expect(prompt).toContain('EXPLANATION_START');
    expect(prompt).toContain('SOLUTION_END');
  });

  it('exam_quiz_prompt_explains_each_marker', () => {
    // Page text deliberately has no markers, so these can only come from the prompt's own rules.
    const prompt = buildPrompt(PromptTemplate.ExamQuiz, ProgrammingLanguage.Java, 'PAGE');
    expect(prompt).toContain('( )');
    expect(prompt).toContain('[ ]');
    expect(prompt).toContain('[choose:');
    expect(prompt).toContain('[blank]');
    expect(prompt).toContain('exact text');
    expect(prompt).toContain('leave SOLUTION empty');
  });

  it('exam_quiz_user_template_keeps_question_numbers', () => {
    const prompt = buildPrompt(PromptTemplate.ExamQuiz, ProgrammingLanguage.Java, 'PAGE');
    expect(prompt).toContain("question number");
    expect(prompt).not.toContain('exact option text only');
  });

  it('exam_quiz_puts_answers_in_explanation', () => {
    const prompt = buildPrompt(PromptTemplate.ExamQuiz, ProgrammingLanguage.Java, 'PAGE');
    expect(prompt).toContain('put the answers in EXPLANATION');
    expect(prompt).toContain('Put the answers in EXPLANATION');
    expect(prompt).not.toContain('leave EXPLANATION empty');
    expect(prompt).not.toContain('Leave EXPLANATION empty');
  });

  it('leftover_code_review_overrides_are_ignored', () => {
    localStorage.setItem('custom_code_review_system', 'LEFTOVER-SYSTEM-TEXT');
    localStorage.setItem('custom_code_review_user', 'LEFTOVER-USER-TEXT');
    expect(() => getAllTemplates()).not.toThrow();
    const prompt = buildPrompt(PromptTemplate.ExamQuiz, ProgrammingLanguage.Java, 'x');
    expect(prompt).not.toContain('LEFTOVER');
  });
});

describe('page text is inserted verbatim', () => {
  const TRICKY = "Cost $$5, match $&, before $`, after $', group $1, named $<n>, braces {PROBLEM} and {LANGUAGE}";

  it('buildPrompt_keeps_dollar_patterns_and_placeholders', () => {
    const prompt = buildPrompt(PromptTemplate.ExamQuiz, ProgrammingLanguage.Java, TRICKY);
    expect(prompt).toContain(TRICKY);
    expect(prompt.split(TRICKY).length - 1).toBe(1);
  });

  it('getConversationPrompts_keeps_dollar_patterns_and_placeholders', () => {
    const { userMessage } = getConversationPrompts(PromptTemplate.ExamQuiz, 'en', TRICKY);
    expect(userMessage).toContain(TRICKY);
    expect(userMessage.split(TRICKY).length - 1).toBe(1);
  });

  it('buildPrompt_fallback_without_template_keeps_text', () => {
    const prompt = buildPrompt('no_such_template', ProgrammingLanguage.Java, TRICKY);
    expect(prompt).toContain(TRICKY);
  });
});

describe('findPromptsUsingVariable', () => {
  it('finds_prompts_using_language', () => {
    const names = findPromptsUsingVariable('LANGUAGE');
    expect(names).toContain('Algorithm - Optimal');
    expect(names).toContain('Algorithm - Beginner');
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
