// Local repair of common AI mistakes in Mermaid diagrams. Used only after mermaid.render()
// failed, so a diagram that renders is never touched. Rules may quote labels, rename an ID or
// simplify text, but never drop nodes or edges.

export type DiagramType = 'flowchart' | 'sequence' | 'er' | 'class' | 'state' | 'other';

type Rule = (src: string) => string;

const DIAGRAM_KEYWORD =
  /^\s*(graph|flowchart|sequenceDiagram|erDiagram|classDiagram(-v2)?|stateDiagram(-v2)?|mindmap|pie|gantt|timeline|journey|gitGraph|quadrantChart|requirementDiagram|xychart-beta|sankey-beta|block-beta|packet-beta|architecture-beta|kanban|C4\w+)\b/;

/** First line that isn't blank, a `%%` comment/directive, or inside a leading `---` frontmatter block. */
function firstContentLine(src: string): string {
  let inFrontmatter = false;
  let seenContent = false;
  for (const line of src.split('\n')) {
    const t = line.trim();
    if (!seenContent && t === '---') {
      inFrontmatter = !inFrontmatter;
      continue;
    }
    if (inFrontmatter || t === '' || t.startsWith('%%')) continue;
    seenContent = true;
    return line;
  }
  return '';
}

export function detectDiagramType(src: string): DiagramType {
  const line = firstContentLine(src).trim();
  if (/^(graph|flowchart)\b/.test(line)) return 'flowchart';
  if (/^sequenceDiagram\b/.test(line)) return 'sequence';
  if (/^erDiagram\b/.test(line)) return 'er';
  if (/^classDiagram\b/.test(line)) return 'class';
  if (/^stateDiagram\b/.test(line)) return 'state';
  return 'other';
}

// ── Common ──────────────────────────────────────────────────────────────────

/**
 * Drops ``` fences and prose before the diagram keyword (e.g. "Here is the diagram:"), keeping
 * Mermaid's own preamble: a `---` frontmatter block and `%%` directive/comment lines.
 */
const stripWrapper: Rule = src => {
  const lines = src.split('\n').filter(l => !/^\s*```/.test(l));
  const start = lines.findIndex(l => DIAGRAM_KEYWORD.test(l));
  if (start <= 0) return lines.join('\n');
  const preamble: string[] = [];
  let inFrontmatter = false;
  for (const line of lines.slice(0, start)) {
    const t = line.trim();
    if (t === '---') {
      inFrontmatter = !inFrontmatter;
      preamble.push(line);
    } else if (inFrontmatter || t.startsWith('%%')) {
      preamble.push(line);
    }
  }
  return [...preamble, ...lines.slice(start)].join('\n');
};

const plainQuotes: Rule = src => src.replace(/[“”„]/g, '"').replace(/[‘’]/g, "'");

// ── Flowchart ───────────────────────────────────────────────────────────────

// Node shapes, longest openers first. A label ends at the closer that is followed by
// whitespace, end of line, or an edge/separator, so labels may contain ( ) themselves.
const SHAPES: ReadonlyArray<[string, string]> = [
  ['[(', ')]'], ['((', '))'], ['{{', '}}'], ['[[', ']]'], ['[/', '/]'], ['[\\', '\\]'],
  ['([', '])'], ['[', ']'], ['(', ')'], ['{', '}'], ['>', ']'],
];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
// One alternative per shape (tried in order), each with its own label group, so an opener only
// pairs with its own closer.
const NODE_LABEL = new RegExp(
  '\\b([A-Za-z0-9_]+)(?:' + SHAPES.map(([o, c]) => `${esc(o)}(.*?)${esc(c)}`).join('|') +
    ')(?=\\s|$|;|&|-|=|~|\\.|:)',
  'gm',
);

/** `A[Load Balancer (L7)]` → `A["Load Balancer (L7)"]`; inner `"` → `#quot;`. */
const quoteNodeLabels: Rule = src =>
  src.replace(NODE_LABEL, (m, id: string, ...rest: unknown[]) => {
    const i = rest.findIndex(g => typeof g === 'string');
    if (i < 0 || i >= SHAPES.length) return m;
    let label = rest[i] as string;
    if (label.trim().startsWith('"') || label.trim() === '') return m;
    let [open, close] = SHAPES[i];
    // `A[(x) and (y)]` matches the `[(`…`)]` cylinder with label `x) and (y`. An unbalanced
    // label means the opener grabbed part of it: read it as the plain one-char shape instead.
    if (open.length === 2 && !isBalanced(label)) {
      label = open.slice(1) + label + close.slice(0, -1);
      open = open[0];
      close = close.slice(-1);
      if (!isBalanced(label)) return m;
    }
    return `${id}${open}"${label.replace(/"/g, '#quot;')}"${close}`;
  });

/** `()` and `[]` in `s` are balanced (never close before open, all closed). */
function isBalanced(s: string): boolean {
  let paren = 0;
  let bracket = 0;
  for (const ch of s) {
    if (ch === '(') paren++;
    else if (ch === ')' && --paren < 0) return false;
    else if (ch === '[') bracket++;
    else if (ch === ']' && --bracket < 0) return false;
  }
  return paren === 0 && bracket === 0;
}

/** `-->|calls (REST)|` → `-->|"calls (REST)"|`. */
const quoteEdgeLabels: Rule = src =>
  src.replace(/\|([^|"\n][^|\n]*)\|/g, (_m, label: string) => `|"${label.replace(/"/g, '#quot;')}"|`);

/** A node ID `end` (reserved word) next to an edge or shape → `end_`; a lone `end` closing a subgraph stays. */
const renameEndId: Rule = src =>
  src
    .replace(/(-->|---|==>|-\.->|--[xo]|\|)(\s*)end\b(?!_)/g, '$1$2end_')
    .replace(/^(\s*)end(\s*(?:-->|---|==>|-\.->|--[xo]|[[({>]))/gm, '$1end_$2');

// ── Sequence ────────────────────────────────────────────────────────────────

/** In message/note text after the first `:`, `;` (a statement separator) → `,`. */
const cleanTextAfterColon = (pattern: RegExp): Rule => src =>
  src
    .split('\n')
    .map(line => {
      const i = line.indexOf(':');
      if (i < 0 || !pattern.test(line)) return line;
      return line.slice(0, i + 1) + line.slice(i + 1).replace(/;/g, ',');
    })
    .join('\n');

// ── ER ──────────────────────────────────────────────────────────────────────

// Mermaid 11 accepts multi-word relationship labels, spaces/hyphens in entity names and
// `varchar(255)`; it rejects a comma inside a type, e.g. `decimal(10,2)`.

/** Attribute type `decimal(10,2)` → `decimal`. */
const simplifyErTypes: Rule = src => src.replace(/^(\s*)([A-Za-z]\w*)\([^)\n]*\)(\s+\w)/gm, '$1$2$3');

// ── Class ───────────────────────────────────────────────────────────────────

/**
 * Generics `Repo<T>` → `Repo~T~` (Mermaid 11 rejects `<>` in class names and relations).
 * Only a `<...>` pair directly after a word is converted (innermost first, for nesting), so
 * `<<interface>>`, arrows like `<|--`, and label text after `:` are untouched.
 */
const tildeGenerics: Rule = src =>
  src
    .split('\n')
    .map(line => {
      const i = line.indexOf(':');
      let head = i < 0 ? line : line.slice(0, i);
      const tail = i < 0 ? '' : line.slice(i);
      for (let prev = ''; prev !== head; ) {
        prev = head;
        head = head.replace(/(\w)<([\w ,~]+)>/g, '$1~$2~');
      }
      return head + tail;
    })
    .join('\n');

// ── Pipeline ────────────────────────────────────────────────────────────────

const COMMON_RULES: Rule[] = [stripWrapper, plainQuotes];

const TYPE_RULES: Record<DiagramType, Rule[]> = {
  flowchart: [quoteNodeLabels, quoteEdgeLabels, renameEndId],
  sequence: [cleanTextAfterColon(/(-|--)(>>|>|x|\))|^\s*Note\b/i)],
  er: [simplifyErTypes],
  class: [tildeGenerics],
  state: [], // Mermaid 11 accepts ; # {} in transition labels — common rules only
  other: [],
};

/**
 * Returns the first variant of `src` that `isValid` accepts: the original, then the common
 * rules and the diagram type's rules applied cumulatively in order. `null` if none is valid.
 * A validator that throws counts as "invalid".
 */
export async function fixMermaid(src: string, isValid: (s: string) => Promise<boolean>): Promise<string | null> {
  const check = async (s: string) => {
    try {
      return await isValid(s);
    } catch {
      return false;
    }
  };

  const tried = new Set<string>();
  const attempt = async (s: string) => {
    if (tried.has(s)) return false;
    tried.add(s);
    return check(s);
  };

  let current = src;
  if (await attempt(current)) return current;
  for (const rule of COMMON_RULES) {
    current = rule(current);
    if (await attempt(current)) return current;
  }
  for (const rule of TYPE_RULES[detectDiagramType(current)]) {
    current = rule(current);
    if (await attempt(current)) return current;
  }
  return null;
}

export type RenderResult = { svg: string; fixed: boolean } | { error: string };

/**
 * Renders `chart`; if that fails, renders the first auto-fixed variant. Otherwise returns the
 * original render error (first line only) for the fallback UI.
 */
export async function renderWithAutoFix(
  chart: string,
  render: (src: string) => Promise<string>,
  isValid: (s: string) => Promise<boolean>,
): Promise<RenderResult> {
  try {
    return { svg: await render(chart), fixed: false };
  } catch (e) {
    const firstError = summarizeError(String((e as Error)?.message ?? e ?? ''));
    const fixed = await fixMermaid(chart, isValid);
    if (fixed !== null && fixed !== chart) {
      try {
        return { svg: await render(fixed), fixed: true };
      } catch {
        // fall through to the original error
      }
    }
    return { error: firstError || 'Failed to render diagram' };
  }
}

/** One-line error: Mermaid's multi-line parse errors become "Parse error on line N: <expectation>". */
function summarizeError(message: string): string {
  const lines = message.split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.length === 0) return '';
  if (lines.length > 1 && lines[0].endsWith(':')) return `${lines[0]} ${lines[lines.length - 1]}`;
  return lines[0];
}
