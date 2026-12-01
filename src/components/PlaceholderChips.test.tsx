import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { InsertChips, UsedPlaceholders, insertAt } from './PlaceholderChips';
import type { PlaceholderInfo } from '../services/placeholderCheck';

const noop = () => {};

describe('insertAt', () => {
  it('insert_at_replaces_selection_and_returns_cursor', () => {
    expect(insertAt('ab', 1, 1, '{X}')).toEqual({ value: 'a{X}b', cursor: 4 });
    expect(insertAt('hello world', 6, 11, '{X}')).toEqual({ value: 'hello {X}', cursor: 9 });
    expect(insertAt('', 0, 0, '{X}')).toEqual({ value: '{X}', cursor: 3 });
  });
  it('out_of_range_selection_is_clamped', () => {
    expect(insertAt('ab', 9, 9, '{X}')).toEqual({ value: 'ab{X}', cursor: 5 });
  });
});

describe('InsertChips', () => {
  it('insert_row_lists_tokens', () => {
    const html = renderToStaticMarkup(<InsertChips tokens={['{CONTENT}', '{LANGUAGE}']} onInsert={noop} />);
    expect(html).toContain('{CONTENT}');
    expect(html).toContain('{LANGUAGE}');
    expect(html).toContain('Insert:');
  });
});

describe('UsedPlaceholders', () => {
  const items: PlaceholderInfo[] = [
    { token: '{CONTENT}', name: 'CONTENT', status: 'ok', hover: 'The page text' },
    { token: '{RESUME}', name: 'RESUME', status: 'unknown', hover: 'Not set up' },
    { token: '{PROBLEM}', name: 'PROBLEM', status: 'wrong_field', hover: 'Only filled in the User prompt' },
  ];
  it('used_row_renders_status_classes', () => {
    const html = renderToStaticMarkup(<UsedPlaceholders items={items} onFixUnknown={noop} />);
    expect(html).toContain('Placeholders used:');
    expect(html).toMatch(/class="ph-chip is-ok"[^>]*title="The page text"/);
    expect(html).toMatch(/class="ph-chip is-unknown"[^>]*title="Not set up"/);
    expect(html).toMatch(/class="ph-chip is-wrong-field"[^>]*title="Only filled in the User prompt"/);
  });
  it('used_row_hidden_when_empty', () => {
    expect(renderToStaticMarkup(<UsedPlaceholders items={[]} onFixUnknown={noop} />)).toBe('');
  });
});
