# Prompt Variables (replaces the Programming Language selector) — Design

## Intent
App v2 isn't only for software engineers, yet the prompt tab has a hard-wired "Programming Language"
dropdown and a per-prompt "Supports language selection" flag. Replace both with **user-defined
variables**: named placeholders (`{LANGUAGE}`, `{TONE}`, `{EXAM}` …), each with up to 10 dropdown values.
`LANGUAGE` is just the first, pre-filled variable. This is project 1 of 2; project 2 (AI prompt builder)
builds on it and is designed separately.

## Goals
- A **Variables** button next to **Upload Docs** (prompt list screen) opens a Variables screen where the
  user defines variables and their values (max **10 values** per variable, max **10 variables**).
- First variable `LANGUAGE`, pre-filled with the current 9 languages (Java, Python, JavaScript, C++, Swift,
  Go, PHP, Ruby, SQL). Its values are editable; it **cannot be deleted** (built-in Algorithm prompts use it).
- The **Variables screen is the only place** to view and set variables: each variable shows its **current
  value** (dropdown) and its list of values. The prompt list screen no longer has any language/variable
  dropdown (the Programming Language dropdown is removed); no per-prompt flag and no per-prompt detection needed.
- A read-only **summary line** under the prompt list buttons shows the current values of all variables,
  e.g. `LANGUAGE: Python · TONE: Formal` (first 3, then `· +N more`), so the user sees them without opening the
  Variables screen. No per-prompt logic.
- At solve time every `{NAME}` in the **system and user prompt** is replaced with the chosen value.
- Remove the "Supports language selection" checkbox from the prompt editor.
- Variables and chosen values are shared with the desktop worker.

## Non-goals / anti-goals
- No variable values typed freely at solve time (dropdown only). No per-prompt variable scoping.
- Page text must never be treated as a template: `{LANGUAGE}` etc. inside page/answer text stays verbatim.
- No change to document placeholders' behavior, `INTERVIEW_LANGUAGE`, or AI quota.
- The AI prompt builder is out of scope here.

## Constraints
- Names: `^[A-Z][A-Z0-9_]*$` (reuse `toPlaceholderKey` normalization from `DocumentManager`).
  Reserved (never usable as variable or document name): `CONTENT`, `PROBLEM`, `INTERVIEW_LANGUAGE`.
  `LANGUAGE` is reserved for documents (it is a variable now). Variable names and document names share
  one namespace — neither screen may accept the other's names.
- Values: trimmed, non-empty, unique within the variable, ≤ 60 chars; 1–10 per variable.
- Rust `CustomPromptEntry.supports_language` is a required field: keep writing `supportsLanguage: false`
  from TS (legacy, ignored on read) so the shared `prompt-state.json` stays valid for older builds.
- 512 KiB cap on `prompt-state.json` (`MAX_PROMPT_STATE_BYTES`) is unaffected in practice.

## Approaches considered (storage + worker sync)
1. **Extend `PromptState` / `prompt-state.json` with `variables` + `variableValues` — chosen.** The sync
   service already handles revisioning, polling, and remote apply for the worker's isolated WebView profile.
   Needs a small Rust change (two `#[serde(default)]` fields) and the TS bundle changes.
2. Separate Rust commands like `get_document_placeholders` (documents' pattern) — rejected: a second
   sync path to maintain, no revision/poll integration.
3. `localStorage` only — rejected: the worker would silently run with stale/default values
   (note: today's `language` has exactly this gap).

## Design
**Data (TS, `src/services/variables.ts`, new)**
- `interface PromptVariable { name: string; values: string[] }`; storage keys `prompt_variables` (JSON array)
  and `prompt_variable_values` (JSON object name → chosen value). Pure helpers:
  `getVariables()`, `saveVariables()`, `getSelectedValues()`, `setSelectedValue(name, value)`,
  `ensureSeeded()` (creates `LANGUAGE` if missing; migrates old `language` localStorage as its chosen
  value, default `Java`), `findPromptsUsingVariable(name)` (scans custom prompts and built-in overrides/defaults
  for `{NAME}`; used only by the delete confirmation), `applyVariables(text, variables, selected)`,
  `validateVariables(variables, forbiddenNames)`.
- `applyVariables`: one pass over all variable names, function replacer; a chosen value that is no longer
  in `values` falls back to the first value; unknown `{NAME}` stays literal.

**Prompt building (`src/services/prompts.ts`)**
- `buildPrompt(template, content?)` and `getConversationPrompts(...)` apply variables to the **system prompt
  and the user template before `{CONTENT}` is inserted** (so page text is never substituted). The
  `language` parameter and the `{LANGUAGE}` special case are removed; `ProgrammingLanguage` enum stays only as
  the seed list. `supportsLanguageSelection()` is removed (nothing replaces it).
- Built-in Algorithm prompts keep using `{LANGUAGE}`.

**UI**
- `VariablesManager.tsx` (new, modeled on `DocumentManager`): list of variables; per variable a name input
  (editable only while creating a new variable; read-only afterwards and always for `LANGUAGE`) and a values
  editor (add/remove, max 10); "Add variable" (max 10); delete button (not for `LANGUAGE`) with the usage
  confirmation above; Save/Cancel; inline validation messages. Opened from a **Variables** button beside **Upload Docs** in `PromptListView`
  (new `onOpenVariables` prop, state in `App.tsx` like `showDocumentManager`).
- `VariablesManager` also holds the **current value** dropdown of each variable (calls `setSelectedValue`;
  applied on Save with the rest of the screen's changes).
- `PromptListView`: remove the language selector and its props (`selectedLanguage`, `onLanguageChange`);
  add the **Variables** button and the read-only summary line (refreshes after the Variables screen saves and
  after a remote sync).
- `PromptEditor`: remove the supports-language checkbox and its state. `CustomPromptsManager.save` callers stop
  passing the flag (kept `false` for compatibility).
- `DocumentManager`: `RESERVED_NAMES` becomes a prop/union including all variable names.
- `App.tsx`: drop `selectedLanguage` state; derive the code-highlight language for `AIResponseDisplay` from the
  chosen `LANGUAGE` value (lowercased, same as today); session snapshot's `programmingLanguage` is the chosen
  `LANGUAGE` value (restore sets it if still a valid value). No Rust snapshot change.

**Sync**
- `PromptBundle` gains `variables: PromptVariable[]` and `variableValues: Record<string,string>`;
  `collectLocalPromptBundle`, `applySharedPromptBundle`, `isEmptyBundle`, `bundleOf`, `push` carry them.
  Rust `PromptState` gains `variables: Vec<PromptVariableEntry>` and `variable_values: BTreeMap<String,String>`,
  both `#[serde(default)]`; schema version stays 1. A bundle with no variables does not overwrite seeded ones.

**Chosen values are sparse** (builder-check ruling, my call): `prompt_variable_values` / `variableValues` stores
only values the user **explicitly picked** (or migrated from a real old `language` entry); the effective value is
`chosen ?? first value`. Nothing is stored for a seeded default. Applying a remote bundle **merges per key**
(remote keys win; absent keys never wipe local choices), definitions replace as a whole, and chosen values whose
variable/value no longer exists are pruned. Result on first run: the main window (real old `language`, e.g. Python)
pushes `{LANGUAGE: Python}`; the worker (no old value) stores nothing, so it can never push `Java` over the user's
choice, and both converge on the next poll whichever side syncs first.

**Rename / delete** (builder-check ruling, my call): a variable's **name is fixed after creation** (to rename:
delete and re-add); `LANGUAGE` can't be deleted. Deleting a variable first shows a confirmation naming the prompts
that use it ("{TONE} will stay as plain text in: …"); prompts are **not** rewritten. A leftover `{OLD_NAME}` is just
literal text.

**Migration** — first run after upgrade: `ensureSeeded()` creates `LANGUAGE` with the 9 languages and, only if a real
old `language` localStorage value exists, stores it as the chosen value; `supportsLanguage` on existing custom prompts
is ignored (usage is detected from text).

**Tests (Vitest)** — `variables.test.ts`: apply/replace rules (single pass, `$` safety, fallback value,
unknown literal, page text untouched via `buildPrompt`), name/value validation incl. namespace collisions with
documents and reserved names, seeding/migration, used-variable detection incl. built-in overrides.
Rust: serde defaults (old `prompt-state.json` without the new fields still loads). Manual: Variables screen
(set current value, add/edit/delete), solve uses the chosen value, worker picks up values.

**Docs** — update `docs/AI_PROJECT_GUIDE.md` (prompt tab, placeholders section, sync section, snapshot note).
Specs/plans stay out of the repo (user's call); the guide records result + implementation.

## Left to the builder
- Exact UI layout/styling of the Variables screen and the dropdown row; error wording.
- Debounce/persistence timing details for `setSelectedValue`.
