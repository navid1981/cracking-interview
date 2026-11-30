import { beforeAll, describe, expect, it } from 'vitest';
import mermaid from 'mermaid';
import { detectDiagramType, fixMermaid, renderWithAutoFix } from './mermaidFix';

const isValid = (s: string) => mermaid.parse(s).then(() => true, () => false);

beforeAll(() => {
  mermaid.initialize({ startOnLoad: false });
});

/** Asserts `src` is broken, then that fixMermaid returns a valid variant. */
async function expectFixed(src: string): Promise<string> {
  expect(await isValid(src)).toBe(false);
  const fixed = await fixMermaid(src, isValid);
  expect(fixed).not.toBeNull();
  expect(await isValid(fixed!)).toBe(true);
  return fixed!;
}

describe('detectDiagramType', () => {
  it('detects_types', () => {
    expect(detectDiagramType('graph TD\nA-->B')).toBe('flowchart');
    expect(detectDiagramType('flowchart LR\nA-->B')).toBe('flowchart');
    expect(detectDiagramType('sequenceDiagram\nA->>B: x')).toBe('sequence');
    expect(detectDiagramType('erDiagram\nA ||--o{ B : x')).toBe('er');
    expect(detectDiagramType('classDiagram\nclass A')).toBe('class');
    expect(detectDiagramType('stateDiagram-v2\n[*] --> A')).toBe('state');
    expect(detectDiagramType('stateDiagram\n[*] --> A')).toBe('state');
    expect(detectDiagramType('mindmap\n  root')).toBe('other');
    expect(detectDiagramType('%% comment\ngraph TD\nA-->B')).toBe('flowchart');
  });
});

describe('fixMermaid', () => {
  it('common_strips_leading_text_and_fences', async () => {
    const fixed = await expectFixed('Here is the diagram:\n```mermaid\ngraph TD\n A-->B\n```');
    expect(fixed.startsWith('graph TD')).toBe(true);
    expect(fixed).not.toContain('`');
  });

  it('common_replaces_smart_quotes', async () => {
    const fixed = await expectFixed('graph TD\n A[“Web (UI)”] --> B');
    expect(fixed).toContain('A["Web (UI)"]');
  });

  it('flowchart_quotes_special_labels', async () => {
    const fixed = await expectFixed(
      'graph TD\n LB[Load Balancer (L7)] --> DB[(Postgres (primary))]\n C{Is it ok?} --> D(Cache: Redis (LRU))'
    );
    expect(fixed).toContain('LB["Load Balancer (L7)"]');
    expect(fixed).toContain('DB[("Postgres (primary)")]');
    expect(fixed).toContain('D("Cache: Redis (LRU)")');
  });

  it('flowchart_keeps_quoted_labels', async () => {
    const fixed = await expectFixed('graph TD\n A["x (y)"] --> B[a (b)]');
    expect(fixed.split('A["x (y)"]').length - 1).toBe(1);
    expect(fixed).not.toContain('""');
    expect(fixed).toContain('B["a (b)"]');
  });

  it('flowchart_escapes_inner_quotes', async () => {
    const fixed = await expectFixed('graph TD\n A[Say "hi" (now)] --> B');
    expect(fixed).toContain('A["Say #quot;hi#quot; (now)"]');
  });

  it('flowchart_quotes_edge_labels', async () => {
    const fixed = await expectFixed('graph TD\n A -->|calls (REST)| B');
    expect(fixed).toContain('|"calls (REST)"|');
  });

  it('flowchart_renames_only_bare_end_id', async () => {
    const fixed = await expectFixed('graph TD\n start --> end\n backend[The end] --> end');
    expect(fixed).toContain('--> end_');
    expect(fixed).not.toContain('backend_');
    expect(fixed).not.toContain('back end_');
    expect(fixed).toMatch(/backend\["?The end"?\]/);
  });

  it('sequence_replaces_semicolons_in_messages', async () => {
    const fixed = await expectFixed('sequenceDiagram\n A->>B: hi; there #1\n Note over A: wait; retry');
    expect(fixed).toContain('A->>B: hi, there #1');
    expect(fixed).toContain('Note over A: wait, retry');
  });

  it('er_simplifies_types_with_commas', async () => {
    const fixed = await expectFixed('erDiagram\n PRODUCT {\n decimal(10,2) price\n varchar(255) name\n }');
    expect(fixed).toContain('decimal price');
  });

  it('class_converts_generics_in_names_and_relations', async () => {
    const fixed = await expectFixed('classDiagram\n class Repo<T>\n Repo<T> <|-- UserRepo\n Repo<T> --> Item');
    expect(fixed).toContain('class Repo~T~');
    expect(fixed).toContain('Repo~T~ <|-- UserRepo');
    expect(fixed).toContain('Repo~T~ --> Item');
  });

  it('valid_input_returned_unchanged', async () => {
    const src = 'graph TD\n A["ok"] --> B';
    expect(await fixMermaid(src, isValid)).toBe(src);
  });

  it('other_type_unfixable_returns_null', async () => {
    expect(await fixMermaid('pie\n "a" 10 "b"', isValid)).toBeNull();
  });

  it('validator_throw_is_invalid', async () => {
    const throwing = async () => {
      throw new Error('boom');
    };
    await expect(fixMermaid('graph TD\n A[x (y)] --> B', throwing)).resolves.toBeNull();
  });
});

describe('renderWithAutoFix', () => {
  // Stand-in for mermaid.render (needs browser layout): succeeds only for valid diagrams.
  const render = async (s: string) => {
    await mermaid.parse(s);
    return `<svg>${s}</svg>`;
  };

  it('renders_original_when_valid', async () => {
    const src = 'graph TD\n A --> B';
    expect(await renderWithAutoFix(src, render, isValid)).toEqual({ svg: `<svg>${src}</svg>`, fixed: false });
  });

  it('renders_fixed_variant_after_failure', async () => {
    const result = await renderWithAutoFix('graph TD\n A[x (y)] --> B', render, isValid);
    expect(result).toMatchObject({ fixed: true });
    expect('svg' in result && result.svg).toContain('A["x (y)"]');
  });

  it('returns_first_error_line_when_unfixable', async () => {
    const result = await renderWithAutoFix('pie\n "a" 10 "b"', render, isValid);
    expect(result).toHaveProperty('error');
    const error = (result as { error: string }).error;
    expect(error.length).toBeGreaterThan(0);
    expect(error).not.toContain('\n');
  });
});
