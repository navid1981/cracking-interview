import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), parse: vi.fn(), render: vi.fn() } }));
vi.mock('../services/mermaidFix', () => ({ renderWithAutoFix: vi.fn() }));

import AIResponseDisplay from './AIResponseDisplay';

const withDiagram =
  'EXPLANATION_START\nA design.\nEXPLANATION_END\n\nSOLUTION_START\nOverview\n```mermaid\ngraph TD\n  A-->B\n```\nSOLUTION_END';

describe('AIResponseDisplay streaming', () => {
  it('streaming_shows_mermaid_as_code', () => {
    const html = renderToStaticMarkup(<AIResponseDisplay response={withDiagram} streaming />);
    expect(html).not.toContain('mermaid-diagram');
    expect(html).toContain('mermaid-streaming');
    expect(html).toContain('graph TD');
    expect(html).toContain('A--&gt;B');
  });

  it('not_streaming_renders_mermaid_as_before', () => {
    const html = renderToStaticMarkup(<AIResponseDisplay response={withDiagram} />);
    expect(html).toContain('class="mermaid-diagram"');
    expect(html).not.toContain('mermaid-streaming');
    expect(html).not.toContain('graph TD');
    expect(renderToStaticMarkup(<AIResponseDisplay response={withDiagram} streaming={false} />)).toBe(html);
  });
});
