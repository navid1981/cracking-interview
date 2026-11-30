import { describe, expect, it } from 'vitest';
import { parseResponse, renderMarkdown } from './AIResponseDisplay';

describe('parseResponse with an empty EXPLANATION (Exam / Quiz answers)', () => {
  it('complete_response_has_empty_explanation_and_answers', () => {
    const r = parseResponse('EXPLANATION_START\nEXPLANATION_END\n\nSOLUTION_START\n1. Large\nSOLUTION_END');
    expect(r).toEqual({ explanation: '', solution: '1. Large' });
  });

  it('missing_solution_end_keeps_explanation_empty', () => {
    const r = parseResponse('EXPLANATION_START\nEXPLANATION_END\n\nSOLUTION_START\n1. Large\n2. Red');
    expect(r).toEqual({ explanation: '', solution: '1. Large\n2. Red' });
  });

  it('fenced_answers_with_missing_solution_end_keep_explanation_empty', () => {
    const r = parseResponse('EXPLANATION_START\nEXPLANATION_END\n\nSOLUTION_START\n```\n1. Large\n```');
    expect(r.explanation).toBe('');
    expect(r.solution).toContain('1. Large');
  });

  it('empty_sections_do_not_show_marker_text', () => {
    const r = parseResponse('EXPLANATION_START\nEXPLANATION_END\n\nSOLUTION_START\nSOLUTION_END');
    expect(r).toEqual({ explanation: '', solution: '' });
  });

  it('explanation_only_does_not_show_marker_text', () => {
    const r = parseResponse('EXPLANATION_START\nEXPLANATION_END');
    expect(r.explanation).toBe('');
    expect(r.solution).toBe('');
  });
});

describe('parseResponse truncation handling still works for real explanations', () => {
  it('truncated_explanation', () => {
    expect(parseResponse('EXPLANATION_START\nHello there').explanation).toBe('Hello there');
  });

  it('truncated_solution_after_real_explanation', () => {
    const r = parseResponse('EXPLANATION_START\nWhy\nEXPLANATION_END\nSOLUTION_START\ncode()');
    expect(r).toEqual({ explanation: 'Why', solution: 'code()' });
  });

  it('truncated_solution_without_explanation_markers', () => {
    const r = parseResponse('Some text\nSOLUTION_START\ncode()');
    expect(r).toEqual({ explanation: 'Some text', solution: 'code()' });
  });
});

describe('parseResponse with answers in EXPLANATION and an empty SOLUTION (Exam / Quiz)', () => {
  it('answers_in_explanation_with_empty_solution', () => {
    const r = parseResponse('EXPLANATION_START\n1. Large\n2. Red | Blue\nEXPLANATION_END\n\nSOLUTION_START\nSOLUTION_END');
    expect(r).toEqual({ explanation: '1. Large\n2. Red | Blue', solution: '' });
  });

  it('answers_in_explanation_without_solution_markers', () => {
    const r = parseResponse('EXPLANATION_START\n1. Large\nEXPLANATION_END');
    expect(r).toEqual({ explanation: '1. Large', solution: '' });
  });
});

describe('renderMarkdown', () => {
  it('shows_html_like_text_literally', () => {
    const html = renderMarkdown('5. <b>bold</b> tag & more');
    expect(html).toContain('&lt;b&gt;bold&lt;/b&gt;');
    expect(html).toContain('&amp; more');
    expect(html).not.toContain('<b>');
  });

  it('shows_generics_literally', () => {
    expect(renderMarkdown('Use List<String> here')).toContain('List&lt;String&gt;');
  });

  it('does_not_let_page_text_inject_elements', () => {
    const html = renderMarkdown('<img src=x onerror=alert(1)> <script>alert(1)</script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script');
  });

  it('escapes_inside_inline_code', () => {
    expect(renderMarkdown('`a<b`')).toContain('<code class="inline-code">a&lt;b</code>');
  });

  it('keeps_markdown_formatting', () => {
    const html = renderMarkdown('## Title\n**bold** *it* `code`');
    expect(html).toContain('<h3');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<em>it</em>');
    expect(html).toContain('<code class="inline-code">code</code>');
    expect(html).toContain('<br/>');
  });
});
