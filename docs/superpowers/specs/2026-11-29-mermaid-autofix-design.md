# Mermaid Diagram Auto-Fix — Design

## Intent
AI answers (from any prompt, built-in or user-edited) can contain ```mermaid blocks. When the
syntax is malformed, `MermaidDiagram` (`src/components/AIResponseDisplay.tsx`) dumps the raw
source in a grey box. Repair the common AI mistakes locally so the diagram renders, and make the
remaining failures readable.

## Goals
- On render failure only, try local fix-up rules for the diagram's type; render the first variant
  that `mermaid.parse()` accepts.
- Clearer fallback when nothing works: "Diagram couldn't be rendered", Mermaid's error message
  (one line), the raw source, and a Copy button.

## Non-goals / anti-goals
- No AI retry / "Fix Diagram" button, no extra AI request, no quota impact.
- Never modify a diagram that already renders.
- No prompt changes (prompts are user-editable; any diagram type may appear).
- No silent content loss: rules may quote, rename IDs, or simplify types, but never drop nodes/edges.

## Approaches considered
1. **Per-type rules after a failed render, re-validating with `mermaid.parse()` after each rule — chosen.**
2. Rules targeted at Mermaid's reported error line — rejected for now: error lines are often off by one; more complexity, lower hit rate.
3. Always sanitize before render — rejected: can alter valid diagrams.

## Design
**`src/services/mermaidFix.ts`** (pure, no React)
- `detectDiagramType(src): 'flowchart' | 'sequence' | 'er' | 'class' | 'state' | 'other'` from the first non-comment line (`graph`/`flowchart`, `sequenceDiagram`, `erDiagram`, `classDiagram`, `stateDiagram[-v2]`).
- `fixMermaid(src, isValid: (s: string) => Promise<boolean>): Promise<string | null>` — applies the
  common rules, then the type's rules, **cumulatively in order**, calling `isValid` after each;
  returns the first valid variant, or `null`.
- Rules:
  - **Common (all types):** strip leading text / stray `mermaid` line before the diagram keyword;
    remove leftover ``` fences; replace smart quotes (“ ” ‘ ’) with plain ones.
  - **Flowchart:** quote node labels containing special characters (`A[Load Balancer (L7)]` →
    `A["Load Balancer (L7)"]`, for `[] () {} [()] (()) {{}} [/ /]` shapes; inner `"` → `#quot;`);
    quote edge labels (`-->|text (x)|` → `-->|"text (x)"|`); rename a node ID that is the reserved
    word `end` → `end_`.
  - **Sequence:** in message/note text after `:`, replace `;` with `,` (`#` is valid, kept).
  - **ER:** type with a comma in parens → its base word (`decimal(10,2)` → `decimal`). (Mermaid 11
    already accepts multi-word labels, spaces/hyphens in names and `varchar(255)` — no rules for those.)
  - **Class:** generics in class names/relations `Repo<T>` → `Repo~T~` (member generics are valid).
  - **State:** none beyond common (Mermaid 11 accepts `; # {}` in transition labels).
  - **Other types** (mindmap, gantt, pie, timeline, …): common rules only.

**`MermaidDiagram`**
- Render as today. On failure: `fixMermaid(chart, s => mermaid.parse(s).then(() => true, () => false))`;
  if it returns a variant, render it (and `console.info` that it was auto-fixed). Otherwise show the
  new fallback (CSS class `.mermaid-error`, keeps existing style).

**Tests** — add Vitest (dev dependency only) and `yarn test`. Unit-test each rule and `fixMermaid`
with real AI-style broken samples. Validator: real `mermaid.parse` if it runs under Vitest (jsdom),
else a stub — builder's call.

**Docs** — update the Mermaid section and the "client-side only" known-limitation note in
`docs/AI_PROJECT_GUIDE.md`.

## Left to the builder
- Exact regexes; rule order within a type; Copy button reuse of existing copy-feedback pattern.
