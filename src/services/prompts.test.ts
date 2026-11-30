import { beforeEach, describe, expect, it } from 'vitest';
import {
  PromptTemplate,
  ProgrammingLanguage,
  buildPrompt,
  getAllTemplates,
  normalizeTemplateId,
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
    expect(prompt).toContain('leave EXPLANATION empty');
  });

  it('exam_quiz_user_template_keeps_question_numbers', () => {
    const prompt = buildPrompt(PromptTemplate.ExamQuiz, ProgrammingLanguage.Java, 'PAGE');
    expect(prompt).toContain("question number");
    expect(prompt).not.toContain('exact option text only');
  });

  it('leftover_code_review_overrides_are_ignored', () => {
    localStorage.setItem('custom_code_review_system', 'LEFTOVER-SYSTEM-TEXT');
    localStorage.setItem('custom_code_review_user', 'LEFTOVER-USER-TEXT');
    expect(() => getAllTemplates()).not.toThrow();
    const prompt = buildPrompt(PromptTemplate.ExamQuiz, ProgrammingLanguage.Java, 'x');
    expect(prompt).not.toContain('LEFTOVER');
  });
});
