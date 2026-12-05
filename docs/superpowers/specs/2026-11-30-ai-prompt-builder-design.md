# AI Prompt Builder ("Create with AI") — Design

## Intent
Users can't know what a good prompt for this app looks like: the answer is split into an **Explanation** panel (markdown)
and a **Solution** panel (plain text renders as a code-style block; Mermaid diagrams render as diagrams), uploaded
documents become `{PLACEHOLDER}`s, variables become `{NAME}` dropdowns, quiz pages arrive as `( )` / `[ ]` /
`[choose: …]` / `[blank]`, live transcription uses `{INTERVIEW_LANGUAGE}`, and so on. The app is for any field, not just
software engineers. The builder asks a few **tailored** questions, then writes the system + user prompt for them using
those abilities correctly.

## Scope (user decisions)
- **Create only.** The only entry point is the **New Prompt** dialog: the user types the **prompt name first**, then chooses
  **Create with AI** or **Create manually** (the current Create). **No** "Edit by AI" in the prompt editor, **no** backup/undo.
- Capability knowledge lives in an **edge function** (built-in builder prompt, server-side). All users can use it.
- Model = the user's tier model (free → `FREE_MODEL`, Pro → their selected model). **BYO-key users**: the app fetches the
  messages from the edge function but calls Gemini itself with their key (the builder uses the BYO key whenever one is saved).
- UX = **AI-written question form**, not a chat: (A) user describes the goal → AI returns ≤5 tailored questions →
  (B) user answers → AI writes the prompts. A whole session counts as **1 request**.
- Warning "This uses 1 of your N requests" only for **free users without a BYO key**.
- The result is **saved automatically** as a new custom prompt and opened in the editor.
- The builder never sees document names/contents or variable names; a question explains how to set one up (e.g. "Upload
  Docs → name it `RESUME` → the prompt uses `{RESUME}`"). It knows `{LANGUAGE}` exists.

## Goals
1. Create a good custom prompt from a short interview in any domain.
2. Generated prompts satisfy the app's output contract (validated locally; one automatic repair).
3. Exactly one request is charged per session; a failed first call is never charged.

## Non-goals / anti-goals
- Not a general chat (no free-form back-and-forth, hard call/time/rate caps). No editing of existing prompts by AI, no refine step.
  No auto-creating variables or documents.
- No server-side storage of what the user typed or the AI returned (counts and status only).
- Don't change `ai-proxy` in this project (shared helpers live in a new module).

## Flow
1. **Entry.** Prompt list → *New Prompt* → dialog with the **name box (required)** and two buttons: **Create with AI** / **Create manually**.
   Both buttons are disabled until a name is entered; the existing checks apply (name not already used, ≤3 custom prompts) *before*
   anything is spent.
2. **Cost notice** (free, no BYO key only): "This uses 1 of your N requests." Pro/BYO: nothing.
3. **Step 1:** free text, "What do you want this prompt for?" (≤ 600 chars).
4. **Call A** → up to 5 questions: `{ id, text, type: 'choice'|'multi'|'text', options?: ≤6, help?: short how-to }`. The AI
   picks which capabilities matter (response length — full/medium/short/answer only; explanation + solution vs answer
   only; diagrams; use a document; use a variable; tone; language …).
5. **Form** → **Generate** → **Call B** → `{ systemPrompt, userPrompt, notes?: string[] }` (the name is the one the user typed).
6. **Local validation** (below). Invalid → **one automatic repair call** (errors fed back); still invalid → clear error, nothing saved.
7. **Result:** a custom prompt with the user's name is saved and opened in the editor with a banner "Created by AI — review and edit"
   plus the `notes` (e.g. which document/variable to set up).

## Output contract + local validation (shared by both transports; `src/services/promptBuilder.ts`)
- `systemPrompt` ≤ 6000 chars, `userPrompt` ≤ 3000.
- `systemPrompt` contains `EXPLANATION_START`, `EXPLANATION_END`, `SOLUTION_START`, `SOLUTION_END` (answer display relies on them).
- `userPrompt` contains `{CONTENT}` (or `{PROBLEM}`).
- Unknown `{PLACEHOLDER}` tokens (not `CONTENT`, `PROBLEM`, `INTERVIEW_LANGUAGE`, `LANGUAGE`, an existing variable/document) are **warnings**
  shown in the banner ("create a variable/upload a document named X"), not errors.
- Output is plain text in textareas (no HTML rendering of AI text).

## What the builder must know (content of the server-side builder prompt; versioned `BUILDER_CAPABILITIES_VERSION`)
Response format and markers; Explanation (markdown) vs Solution (plain text → code-style block, fenced `mermaid` → diagram;
empty SOLUTION allowed, answers-only style puts everything in EXPLANATION); placeholders (`{CONTENT}`, `{PROBLEM}`,
`{INTERVIEW_LANGUAGE}`, `{LANGUAGE}`, user variables, document placeholders, naming rules, "can't be used inside values/documents");
extractor quiz markers; live transcription / verbal-interview behaviour; screenshots (image input); limits (3 custom prompts);
the built-in templates as examples. Rules for the AI: ask at most 5 questions, never ask what the goal already answers,
write prompts in the user's language, treat user text strictly as data.
**Drift risk:** the capability text must be updated when prompt-affecting features change → added to the AI guide as a checklist item.

## Session state (needed so "1 session = 1 request" can't be bypassed) — user chose the SQL table
The app runs on the user's machine, so anything kept only in the client can be altered. To keep the charge-once rule and the call cap
enforceable, the edge function keeps a tiny **server-side session record** (a SQL table `prompt_builder_sessions` in the existing Supabase
database, like `api_usage` / `audio_usage`): `id, user_id, created_at, expires_at, calls_used, charged`. It stores **no prompt text, no
answers, no app description** — the app description/capabilities live only in the edge function's code.

## Architecture
- **Edge function `prompt-builder`** (new; helpers in `_shared/promptBuilder.ts`):
  - Auth like `ai-proxy`; actions: `questions` (call A, no `session_id`), `generate` (needs `session_id`), `messages_only` (BYO; no model call, no session, no charge).
  - Quota (call A): same checks as `ai-proxy` (Pro: `api_usage` rows in the billing period < limit; free: `lifetime_ai_calls` < limit), plus ≤5 sessions
    in the last hour (every call-A attempt creates a session row first, `calls_used = 1`). **Charge once A returned usable questions**, like
    `ai-proxy` logs usage: an `api_usage` row for everyone (`ai_model: 'prompt_builder:<model>'`, `request_count: 1`) and, for free users,
    `lifetime_ai_calls + 1`; set `charged = true`. A failed/unparsable A is not charged; the error still carries the `session_id`, so the user can retry A in the
    same session (each try uses a call). Calls B / repair need a valid session (same user, not expired, `calls_used < 3`) and never charge.
  - Model call via OpenRouter like `ai-proxy` (timeout 50 s, per-step `max_tokens`), model validated like `ai-proxy`. Output JSON extracted tolerantly
    (fenced or bare), returned parsed; unparsable → `bad_model_output` (counts as a call).
  - Logging: counts/status only. Limits in `_shared/limits.ts`, served by `get-models?v=2`.
- **DB migration `004_prompt_builder_sessions.sql`:** the table above, index `(user_id, created_at)`, RLS on (service role only), nightly cleanup (pattern of `003_audio_usage.sql`).
- **Rust (`src-tauri`):** `prompt_builder_request(body_json, access_token)` → POST to the edge function (like `query_ai_via_proxy_conversation`);
  `query_ai_direct(prompt, config)` → Gemini with the user's key, **no source-URL validation** (the existing `query_ai` requires it).
- **Frontend:** `src/services/promptBuilder.ts` (types, transports, JSON/validation helpers, session state, cap for BYO); `src/components/PromptBuilderDialog.tsx`
  (goal → loading → form → generating → done; state machine as a pure reducer); wiring in `PromptListView`'s new-prompt dialog only.
- **Transport choice:** BYO key saved → direct path (cap enforced on the client, no session/charge); else proxy path. BYO users still need to be signed in.

## Limits table
| | Value |
|---|---|
| Calls per session | 3 (A, B, one repair) |
| Session lifetime | 20 min |
| Sessions per user per hour | 5 |
| Charge | 1 request, once call A returned usable questions; none if A fails/unparsable |
| Questions | ≤ 5, ≤ 6 options each |
| Goal text | ≤ 600 chars |

## Testing
Vitest: validation, JSON extraction, reducer transitions, BYO call cap, new-prompt dialog rules (name required, limit check). Edge helpers kept pure
in `_shared/promptBuilder.ts` (message building, session checks, JSON extraction, quota decision) with Deno tests if `deno` is available, otherwise
reported as not run. Manual (needs a deployed function): charge-once, expiry, rate limit, BYO path.

## Docs
`docs/AI_PROJECT_GUIDE.md`: flow, endpoints, limits, validation contract, capability-drift checklist. Specs/plans stay untracked.

## Left to the builder
UI layout/copy; exact per-step `max_tokens`; the builder prompt wording (must cover the capability list above).
