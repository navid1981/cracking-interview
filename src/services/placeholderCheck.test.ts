import { describe, expect, it } from 'vitest';
import { classifyPlaceholders, insertChips, type PlaceholderContext } from './placeholderCheck';
import { validateGenerated } from './promptBuilder';

const ctx: PlaceholderContext = {
  variables: [{ name: 'LANGUAGE', value: 'Python' }, { name: 'TONE', value: 'Formal' }],
  documents: [{ name: 'MY_RESUME', fileName: 'resume.pdf' }],
};
const one = (text: string, field: 'system' | 'user' = 'user') => classifyPlaceholders(text, field, ctx)[0];

describe('classifyPlaceholders', () => {
  it('content_ok_in_user_case_insensitive', () => {
    expect(one('Solve {content}')).toMatchObject({ token: '{content}', status: 'ok', hover: 'The page text (or what was said in Live Audio)' });
    expect(one('{PROBLEM}').status).toBe('ok');
  });

  it('content_in_system_is_wrong_field', () => {
    expect(one('Use {CONTENT}', 'system')).toMatchObject({
      status: 'wrong_field',
      hover: 'Only filled in the User prompt — here it is sent as the text {CONTENT}',
    });
  });

  it('variable_exact_case', () => {
    expect(one('{LANGUAGE}', 'system')).toMatchObject({ status: 'ok', hover: 'Variable · Python' });
    expect(one('{language}').status).toBe('unknown');
  });

  it('document_exact_case', () => {
    expect(one('{MY_RESUME}', 'system')).toMatchObject({ status: 'ok', hover: 'Document · resume.pdf' });
    expect(one('{my_resume}').status).toBe('unknown');
  });

  it('unknown_hover_text', () => {
    expect(one('Read {RESUME}')).toMatchObject({
      name: 'RESUME',
      status: 'unknown',
      hover: 'Not set up — sent to the AI as the text {RESUME}. Upload a document or create a variable named RESUME.',
    });
  });

  it('case_mismatch_suggests_the_right_name', () => {
    expect(one('{my_resume}')).toMatchObject({
      status: 'unknown',
      hover: 'Placeholders are case-sensitive — did you mean {MY_RESUME}? Here it is sent as the text {my_resume}.',
    });
    expect(one('{language}').hover).toContain('did you mean {LANGUAGE}?');
  });

  it('variable_value_with_a_token_is_not_substituted', () => {
    const bad = { ...ctx, variables: [{ name: 'TONE', value: 'use {CONTENT}' }] };
    expect(classifyPlaceholders('{TONE}', 'user', bad)[0].status).toBe('unknown');
  });

  it('interview_language_hover_shows_current_label', () => {
    expect(one('{INTERVIEW_LANGUAGE}', 'system')).toMatchObject({
      status: 'ok',
      hover: 'Interview language · Auto-detect (Multilingual) (filled during Live Audio; otherwise sent as the text {INTERVIEW_LANGUAGE})',
    });
    expect(classifyPlaceholders('{INTERVIEW_LANGUAGE}', 'user', { ...ctx, interviewLanguage: 'Spanish' })[0]).toMatchObject({
      status: 'ok',
      hover: 'Interview language · Spanish (filled during Live Audio; otherwise sent as the text {INTERVIEW_LANGUAGE})',
    });
  });

  it('dedupe_and_order', () => {
    expect(classifyPlaceholders('{B} {A} {B}', 'user', ctx).map(i => i.token)).toEqual(['{B}', '{A}']);
    expect(classifyPlaceholders('no tokens here', 'user', ctx)).toEqual([]);
  });

  it('parity_with_builder_warnings', () => {
    const systemPrompt = 'EXPLANATION_START EXPLANATION_END SOLUTION_START SOLUTION_END in {LANGUAGE} {TONE} {CV} {my_resume}';
    const userPrompt = 'Solve {CONTENT} using {MY_RESUME} and {NOTES}';
    const r = validateGenerated({ systemPrompt, userPrompt, notes: [] }, {
      variableNames: ctx.variables.map(v => v.name),
      documentNames: ctx.documents.map(d => d.name),
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const builderUnknown = new Set(
      r.warnings.filter(w => w.includes('is not a built-in placeholder')).map(w => w.split(' ')[0]),
    );
    const editorUnknown = new Set(
      [...classifyPlaceholders(systemPrompt, 'system', ctx), ...classifyPlaceholders(userPrompt, 'user', ctx)]
        .filter(i => i.status === 'unknown').map(i => i.token),
    );
    expect(editorUnknown).toEqual(builderUnknown);
    expect(editorUnknown).toEqual(new Set(['{CV}', '{my_resume}', '{NOTES}']));
  });
});

describe('insertChips', () => {
  it('no_duplicates_and_no_reserved_names', () => {
    const messy: PlaceholderContext = {
      variables: [{ name: 'TONE', value: 'Formal' }],
      documents: [{ name: 'TONE', fileName: 'x.pdf' }, { name: 'CONTENT', fileName: 'y.pdf' }, { name: 'INTERVIEW_LANGUAGE', fileName: 'z.pdf' }],
    };
    expect(insertChips(messy, 'user')).toEqual(['{CONTENT}', '{TONE}', '{INTERVIEW_LANGUAGE}']);
  });

  it('insert_chips_per_field', () => {
    expect(insertChips(ctx, 'user')).toEqual(['{CONTENT}', '{LANGUAGE}', '{TONE}', '{MY_RESUME}', '{INTERVIEW_LANGUAGE}']);
    expect(insertChips(ctx, 'system')).toEqual(['{LANGUAGE}', '{TONE}', '{MY_RESUME}', '{INTERVIEW_LANGUAGE}']);
  });
});
