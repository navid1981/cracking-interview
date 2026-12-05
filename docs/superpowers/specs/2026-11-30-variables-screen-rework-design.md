# Variables Screen Rework — Design

Follow-up to `2026-11-30-prompt-variables-design.md` (feature already built). User feedback after trying it:
the screen is hard to use, limits changed, wording is inconsistent between Variables and Upload Docs, and the
prompt-list summary line should show placeholders with braces and also uploaded documents.

## Goals
1. **Max 5 variables** (counting `LANGUAGE`). Everything else about limits is unchanged (≤10 values each, ≤60 chars).
2. **Variables screen**: one row per variable — `{NAME}` on the left, its **value dropdown** on the right (side by
   side), a trash icon at the end (not for `LANGUAGE`).
   - Closed dropdown shows the **current value**.
   - Open dropdown lists **every value** (current one ticked). Clicking a value makes it current. Each value row has a
     small ✎ (rename inline) and ✕ (remove). The **last row is "+ Add value"** (hidden at 10 values); it turns into a
     text box (Enter adds, Esc cancels).
   - **"+ Add variable"** (hidden at 5 variables) appends a row: an editable name box and a dropdown that shows only
     "+ Add value" (trigger text: "Add value").
   - Save / Cancel / delete confirmation / validation stay as built.
3. **One vocabulary**: the word is "placeholder", always shown with braces and a real example — `{LANGUAGE}` on the
   Variables screen and button tooltip, `{MY_RESUME}` on Upload Docs and its tooltip (replace the `@placeholders`
   tooltip and the `{NAME}` hint). Audit every visible string on both screens and the prompt list.
4. **Prompt-list summary** (read-only): a variables row `{LANGUAGE}: Python · {TONE}: Formal` and a documents row
   `{MY_RESUME}: resume.pdf` (file name). Show everything (≤5 variables, 3 document slots), wrap if needed, no "+N more".
   A row with nothing to show is hidden. Refreshes after the Variables screen saves and after Upload Docs saves.

## Non-goals
- No change to storage, sync, substitution, validation rules (other than the 5 cap), or Rust.
- No new native dependencies; the dropdown is a small custom React component (pattern: `TabDropdown`).

## Approaches considered
1. **Custom dropdown with ✎/✕ per value and "+ Add value" row — chosen (user confirmed).**
2. Native `<select>` plus "Add value…" option and a separate edit control — rejected: a native list can't hold per-value buttons.

## Design
- `src/services/variables.ts`: `MAX_VARIABLES = 5`; `summarizeVariables(variables, chosen)` → `{NAME}: value` items joined
  by ` · ` (the `max` cap and "+N more" go away); new `summarizeDocuments(docs)` → `{NAME}: file_name` items joined by ` · `.
- `src/services/variableDraft.ts` (new, pure, tested): `addValueToDraft`, `renameValueInDraft`, `removeValueFromDraft`
  with the value rules (trim, non-empty, ≤60, unique, ≤10) and pick-follow rules (rename keeps the pick on the same
  value; removing the picked value clears the pick so it follows the first value). Errors are returned as messages.
- `src/components/ValueDropdown.tsx` (new): trigger + popover, outside-click and Escape close it (Escape closes the
  dropdown before it closes the dialog), inline error text for rejected values, `aria-haspopup`/`aria-expanded`,
  uses theme tokens like the rest of the screen.
- `VariablesManager.tsx/.css` rebuilt around the row layout; the draft/Save/Cancel/delete logic stays.
- `PromptListView`: new prop for documents (`name`, `file_name`); two summary rows; recomputed when `variablesVersion`
  or the documents prop changes. `App.tsx` passes `documentPlaceholders`.
- Docs: `docs/AI_PROJECT_GUIDE.md` Variables section + summary line + limits updated. Specs/plans stay out of the repo.

## Left to the builder
- Exact styling; keyboard details beyond Tab/Enter/Escape; icon glyphs.
