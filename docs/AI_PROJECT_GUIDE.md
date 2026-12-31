# CrackingInterview — AI Project Guide (for Coding Agents)

This document is written for an AI coding agent (and future maintainers) to quickly understand **what this repo is**, **how data flows**, and **where to make changes**.

## What this app does (current behavior)

CrackingInterview is a **Tauri (Rust) + React** desktop app that helps a software engineer solve algorithm questions in sites like LeetCode/HackerRank by:

- **Listing the active Chrome tab of each window** (via **Chrome DevTools Protocol** / CDP) and letting the user choose an input source
- **Extracting content** from the selected source either as:
  - **Text** (run `src-tauri/src/chrome/extract.js` in the tab: a structure-aware page reader that returns the question text, code-editor contents, and question images; images/charts are sent to the AI along with the text), or
  - **Screenshot** (CDP tab screenshot or OS display capture)
  - **Audio (System)** (Pro): Deepgram transcribes system sound. The selected LLM receives text and optional captures, never raw audio. See flow D.
  - **Selected text** (`Cmd+4` / `Alt+4`: reads the text highlighted in the frontmost app via macOS Accessibility / Windows UI Automation, clipboard fallback; no Input Source needed — see "Selected-text capture")
- Sending that content into an **LLM** (via OpenRouter proxy or user's own API key)
- Showing the **AI response** inside the app UI

There is also an explicit goal to support a "LeetCode Wizard"-style workflow (see `https://leetcodewizard.io/`) where the user can trigger "Solve" using a **global hotkey** without leaving Chrome.

## Repo structure (ignore generated dirs)

Do **not** try to "read everything" including generated artifacts. In this repo, these dirs are generated/large:

- `node_modules/`
- `dist/` (frontend build output)
- `src-tauri/target/` (Rust build output)

The primary source code is:

- **Frontend**: `src/`
  - `src/main.tsx`: React entry point (mounts `App`)
  - `src/App.tsx`: main UI + orchestration (CDP status, source list, solve flow, settings modal, hotkey listener, auth state)
  - `src/App.css`: global app styles
  - `src/services/prompts.ts`: prompt templates, per-template system prompts, `buildPrompt(...)`, `getTemplateLabel(templateId)`
  - `src/services/supabase.ts`: Supabase client, auth helpers, usage stats
  - `src/services/modelConfig.ts`: `ModelConfig` type, validation, cache, and `fetchRemoteModelConfig()` for the `get-models` response (models + subscription limits)
  - `src/services/tabExtraction.ts`: `TabExtraction` type (result of `extract_tab_text`), `MAX_QUESTION_IMAGES` (4), and the rules for when text mode adds a tab screenshot (`needsTabScreenshot`, `isWhiteboard`)
  - `src/components/TabDropdown.tsx`: custom dropdown for **InputSource** with thumbnails
  - `src/components/TabDropdown.css`: styles for `TabDropdown.tsx`
  - `src/components/AIResponseDisplay.tsx`: renders AI response, parses common markers/blocks, syntax-highlights code
  - `src/components/PromptEditor.tsx` + `.css`: UI for editing prompt templates. Each prompt box has **insert chips** above it (`InsertChips` in `src/components/PlaceholderChips.tsx`; click inserts at that box's cursor, replacing a selection; `{CONTENT}` only for the User prompt) and a **"Placeholders used"** row below it (`UsedPlaceholders`): ✓ known (hover: `Variable · value` / `Document · file name` / page text), **red** = not set up — the token is sent to the AI as literal text; click opens Upload Docs (a case-only mismatch like `{my_resume}` vs `MY_RESUME` says "did you mean {MY_RESUME}?"; a variable whose value contains a `{TOKEN}` is red because `applyVariables` skips it; `{INTERVIEW_LANGUAGE}` is ✓ but only filled during Live Audio), **orange** = `{CONTENT}`/`{PROBLEM}` in the System prompt (only filled in the User prompt). Rules live in `classifyPlaceholders` (`src/services/placeholderCheck.ts`), which matches the real substitution (`fillPlaceholders`/`applyVariables`) and the AI builder's warnings (parity test). Save is never blocked. Data comes from App (`placeholderContext`: variables with current values, documents with file names). Colors: `--ph-red`, `--ph-orange` (light + dark)
  - `src/components/PromptListView.tsx` + `.css`: UI for selecting templates and entering edit mode
  - `src/components/DocumentManager.tsx` + `.css`: UI for uploading documents and managing `{PLACEHOLDER}` names
  - `src/components/PromptBuilderDialog.tsx` + `.css`: "Create with AI" dialog (goal, questions, generate, auto-save); `src/services/promptBuilder.ts`: types, validation, reducer, proxy/direct transports; `src/services/newPromptRules.ts`: New Prompt name/limit checks, cost notice, AI-notes scoping, answer building (see "AI Prompt Builder")
  - `src/components/AuthScreen.tsx` + `.css`: Sign in/sign up container
  - `src/components/SignInForm.tsx`: Email/password sign in form
  - `src/components/SignUpForm.tsx`: Email/password sign up form
  - `src/components/SetupChecklist.tsx` + `.css`: setup steps (main-screen card + compact Settings → App panel)
  - `src/components/settings/AppSettingsTab.tsx`: Settings → App (Transparency, Stealth Mode, Setup & Permissions incl. the Dark mode switch and the Live Audio streaming switch); Stealth boxes use `.stealth-box.is-active|is-inactive|is-locked` (theme-aware via `--tone` + `color-mix`)
  - `src/components/settings/HotkeysSettingsTab.tsx`: Settings → HotKeys, data-driven field list (`SECTIONS`)
  - `src/components/settings/AccountSettingsTab.tsx`: Settings → Account (usage, upgrade, early renewal invoice review, billing portal and sign out)
  - `src/components/settings/ModelsSettingsTab.tsx`: Settings → AI Models (Pro model select, free/BYO model line, Bring Your Own API Key box, Free Tier Limitations / Pro Features); BYO draft/error/verifying state stays in App
  - `src/components/settings/PromptsSettingsTab.tsx`: Settings → Prompts; renders `PromptListView` (remount key `prompt-list-${promptSyncVersion}`) or `PromptEditor` (key = editing prompt id)
  - `src/components/settings/usageBar.ts`: `usageBarBackground(pct)` gradient (<50 green, <80 green→amber, else orange→red)
  - `src/hooks/useAuth.ts`: signed-in user (`authUser`, `authUserIdRef`, `authLoading`), clears the stored session on launch then restores it from the app's data folder (`session-token.json`) when "Keep me signed in" is on (`restoreMessage` on failure), the Supabase auth listener (saves each rotated refresh token) (skips a duplicate `SIGNED_IN` for the same user), `signInFromStoredSession()` (Sign In form) and `signOut()`. Reports to App through `onSignedIn({ user, accessToken, source: 'listener' | 'signin' })` / `onSignedOut()`, kept in a ref so the once-registered listener always calls the latest version
  - `src/hooks/useSubscription.ts`: `subscription`, `subscriptionRef` (read by hotkey handlers), `usageStats`, `isPro`; `loadForUser`, `refreshUsageCounts` (after builder calls), `applyProxyUsage` (after a solve), `clear`, `loadStatsIfMissing`. `refreshUsageCounts` and the free-user re-fetch in `applyProxyUsage` re-check the current user id and drop results for a previous user (`loadForUser`, `loadStatsIfMissing` and the `requests_used` update are not guarded). `isProStatus(sub)` = `active` or `cancelling`. Model config comes in through a `getModelConfig` callback (still owned by App)
  - Hooks are tested with `src/hooks/testing/renderHook.tsx` (`createRoot` + `act`, no testing-library)
  - `src/services/inputSources.ts`: input-source types (`ChromeTab`, `DisplayInfo`, `AudioSource`, `InputSource`), guards (`isDisplay`/`isChromeTab`/`isAudio`), `pickDefaultSource`, `activeTabForSelection`, `decodeHtmlEntities`, `CHROME_HIDDEN_MESSAGE`
  - `src/hooks/useAudioSession.ts`: listening lifecycle, connected-time accounting, draft, Auto-Solve, reconnects and timeouts
  - `src/services/audioTurns.ts`: `SpeechBuffer`, `TurnQueue`, `captureAudioContext` and multimodal `audioPayload`
  - `src/services/conversationHistory.ts`: `trimConversationHistory`, `estimateTokens` and `withCurrentSystemPrompt` (up to 20 recent Q&A pairs plus a bounded summary)
  - `src/components/StealthPreview.tsx` + `.css`: Settings → App live display preview for both plans; independent of saved Stealth Mode
  - `src/services/proxyQuota.ts`: `checkProxyQuota({ subscription, usageStats, geminiApiKey, freeCallLimit })` — the pre-solve quota check (App's `canUseAIProxy` wraps it)
  - `src/services/sessionToken.ts`: `getStoredAccessToken()` (App's `getAccessToken`)
  - `src/components/main/`: presentational pieces of the main screen — `AppHeader` (mode segment, quota badge, setup badge, Chrome status, settings button), `SourceBar` (input source dropdown, refresh or Listen/Stop, Solve button; App's `handleSelectSource` handles a selection), `ListeningStrip` (listening message, live transcript, conversation controls), `AnnouncementCard`, `SolveProgress` (capture steps or Thinking…), `StatusMessage` (message + next-step buttons), `ResponseArea` (conversation view or `AIResponseDisplay`), `SettingsModal` (overlay + tab buttons; App passes the active tab as children). App coordinates source selection and AI requests; `useAudioSession` owns listening state; the scroll container (`contentScrollRef`) stays in App
  - The settings tab components are tested with `renderToStaticMarkup` (`*.test.tsx`; `vitest.config.ts` includes `.test.ts` and `.test.tsx`)
  - `src/hooks/useSetupStatus.ts`: setup status state, focus re-check, grant/hide/show, "all set" flash
  - `src/services/hotkeys.ts`: `HotkeysConfig` type + `formatHotkey` ("Cmd+Shift+1" → "⌘⇧1" on macOS). Solve button and Text/Screenshot segment tooltips show the saved hotkeys (`activeHotkeys`, loaded at startup)
  - `src/services/messageActions.ts`: maps `❌`/`⚠️` status messages to next-step buttons under the message (Add your API key, Upgrade to Pro, View usage, Open/Download Chrome, Sign in again, Open Screen Recording settings). Add a rule to `RULES` when introducing a new actionable error
- **Backend (Tauri/Rust)**: `src-tauri/src/`
  - `main.rs`: Tauri commands (IPC), window lifecycle, and global hotkey orchestration
  - `stealth_hotkey.rs`: OS-level key swallowing (`CGEventTap` on macOS, `WH_KEYBOARD_LL` on Windows), non-activating window raising, and hook lifecycle teardown
  - `chrome/*`: Chrome CDP integration (tabs, activate, execute JS, screenshots); `chrome/extract.js` is the page reader used by text mode (embedded via `include_str!`)
  - `ai/*`: Gemini HTTP client for bring-your-own-key calls
  - `audio.rs`: macOS Swift audio helper lookup/compile + warm/cooldown (used by live transcription)
  - `transcription.rs`: Real-time audio capture → Deepgram WebSocket streaming → live transcript events
  - `documents.rs`: Document text extraction (PDF, DOCX, DOC, TXT) and placeholder persistence
  - `prompt_builder.rs`: pure helpers for the builder commands (`parse_request_body`, `error_text_for_status`, `messages_to_prompt`); never logs bodies
  - `screenshot.rs`: OS display capture (screenshots crate), thumbnails (`DynamicImage::thumbnail`, fast), Lanczos3 downscaling for full screenshots & JPEG compression
- **Resources**: `src-tauri/resources/`
  - `audio_recorder.swift`: Swift helper for macOS audio recording + live PCM streaming (compiled at runtime)
- **Supabase Edge Functions**: `supabase/functions/`
  - `ai-proxy/index.ts`: OpenRouter proxy with quota enforcement (supports single prompt + multi-turn messages array)
  - `deepgram-key/index.ts`: Securely provides a temporary Deepgram key to authenticated Pro users, plus `remaining_seconds` and the transcription `model` (`TRANSCRIPTION_MODEL`)
  - App v1: `create-checkout`, `create-billing-portal` and their `-test` variants remain unchanged.
  - App v2: `create-checkout-v2`, `create-billing-portal-v2`, `renew-subscription-v2` and their `-v2-test` counterparts require signed-in users.
  - `stripe-webhook` and `stripe-webhook-test`: one Stripe destination per mode for both desktop versions. See rollout below.
  - `notification/index.ts`: Announcement system (returns announcements based on user type + app version). Versions older than `LATEST_APP_VERSION` (numeric semver compare) get "Update Available"; Pro welcome lists `PRO_MODELS` names
  - `prompt-builder/index.ts`: "Create with AI" for custom prompts (actions `questions`, `generate`, `messages_only`; session-based charging; see "AI Prompt Builder")
  - `get-models/index.ts`: Returns LLM model configuration (pro models, free model, BYO model, default) from shared constants; `?v=2` gets the current shape, no version gets the frozen legacy shape for older releases
  - `log-audio-usage/index.ts`: Logs audio recording duration for usage tracking
  - `_shared/promptBuilder.ts` (+ `promptBuilder_test.ts`): builder capability text and `BUILDER_CAPABILITIES_VERSION`, message building, JSON extraction, question/result/answer validation, session and charge rules for `prompt-builder`
  - `_shared/models.ts`: Shared LLM model constants (IDs, names, providers, OpenRouter mapping) used by `ai-proxy` and `get-models`, plus the Deepgram `TRANSCRIPTION_MODEL` (`nova-3`) used by `deepgram-key`
  - `_shared/limits.ts`: Subscription limits — `FREE_LIFETIME_CALL_LIMIT` (4), `PRO_MONTHLY_REQUEST_LIMIT` (150), `PRO_MONTHLY_AUDIO_SECONDS` (36000 = 10h), `PRO_AUDIO_SESSION_MAX_SECONDS` (5400 = 90 min), `FREE_TIER_ALLOWED_DOMAINS` (free/BYO site allow-list; `['all']` removes the site restriction, an empty list is treated as "config not loaded" and blocks), `MAX_OUTPUT_TOKENS` (16384), `PROMPT_BUILDER_*` (max calls 3, session 20 min, 5 sessions/hour, goal 600 chars). Used by `ai-proxy`, `deepgram-key`, `log-audio-usage`, `get-models`, and `notification`
- **Supabase migrations**: `supabase/migrations/`
  - `002_cleanup_old_api_usage.sql`: pg_cron job deleting `api_usage` rows older than 3 months
  - `003_audio_usage.sql`: `audio_usage` table, `sum_audio_seconds` RPC, and its pg_cron cleanup job
  - `004_prompt_builder_sessions.sql`: `prompt_builder_sessions` table (counters only) and its pg_cron cleanup job
- **Scripts**:
  - `restart-app.sh` (project root): Kill and restart the Tauri dev app
  - `scripts/build-macos.sh`: End-to-end macOS release — universal build, codesign (hardened runtime), DMG creation + styling, DMG signing, notarization, stapling
  - `scripts/build-windows.ps1`: Windows release — NSIS build via Tauri, sign app `.exe` and installer with SSL.com eSigner (CodeSignTool), verify signatures
- **Tests**:
  - `tests/extract/run.mjs` + `tests/extract/fixtures/*.html` / `*.expect.json`: automated tests for `extract.js`, run in headless Google Chrome (no npm dependencies). `yarn test:extract` runs all fixtures; `yarn test:extract --show <name>` prints one fixture's full output; `yarn test:extract --url <url>` prints the extraction of a live page (manual smoke test; some sites, e.g. HackerRank, block headless Chrome)
  - Fixtures cover Monaco via `window.monaco` (`monaco-api-multifile`, `coding-monaco`, `monaco-models-fallback`, `monaco-no-api`), Monaco via React fiber (`monaco-react-multifile`, `-two-editors`, `-wrong-editor-first`, `-file-count-cap`, `-size-cap`, `-no-editor-found`, `-extensionless`), pictures (`image-question`, `image-three-options`), and skipped-frame reasons (`frames-skipped-reasons`, via `skippedFrameReasons` in the `.expect.json`). Currently 20/20 pass
  - `cargo test` (in `src-tauri/`): image fitting/data-URL unit tests in `chrome/mod.rs`. `cargo test -- --ignored chrome_integration` runs the real Rust extraction, page-image and scroll code against headless Chrome, plus a cross-origin frame scenario (two local servers on different sites; the embedded page's text and editor line must appear in `text`)

### "Is this file used?" — how to verify quickly

In this repo, most runtime wiring is via **imports**:

- A TS/TSX file is "used" if it is imported (directly or transitively) from `src/main.tsx`.
- A CSS file is "used" if it is imported by some TS/TSX module that is imported from `src/main.tsx`.

Example: `TabDropdown.tsx` is imported by `src/App.tsx`, and `TabDropdown.css` is imported by `TabDropdown.tsx`, so both are in the runtime bundle.

## Frontend file map (what calls what)

### Desktop controls (2.0.0)

- `src/components/Icon.tsx` maps shared actions to `lucide-react` SVGs. The header, source controls, listening strip, solve progress, results, settings, sign-in, onboarding and prompt tools use these icons alongside labels or accessible button names. Keep icon-only actions named and test behavior rather than emoji characters.
- `App.tsx` supplies `QuickSelector` to `AppHeader`. The trigger shows the active prompt. The panel contains only **Prompt** and **AI Model**. Opening it does not change the selection. Escape restores trigger focus; outside clicks and focus changes dismiss it. Both choices are locked during a solve.
- Quick settings and full Settings share `selectPrompt` and `selectModel`. The prompt persists as `prompt_template` and refreshes the interview-language tip while recording. Model changes are restricted to configured Pro models. Free and BYO users see their fixed model. Changes apply to the next question; manage language placeholders under **Prompts → Variables**.
- Regression tests: `src/components/main/QuickSelector.test.tsx`, `src/components/PromptListView.test.tsx`, and the component tests beside the header, source bar, model settings and account panel.

Entry:

- `src/main.tsx` → renders `<App />` from `src/App.tsx`

App composition (current):

- `src/App.tsx`
  - imports `TabDropdown` for Input Source selection
  - imports `AIResponseDisplay` to render the final LLM output
  - renders `LiveTranscript` through `ListeningStrip` using the draft from `useAudioSession`
  - imports `PromptEditor` / `PromptListView` for prompt-template UX
  - imports `AuthScreen` for sign in/sign up flow
  - calls Tauri commands using `invoke(...)` for CDP, screenshots, AI, auth
  - listens for backend-emitted hotkey events (`hotkey-solve-text`, `hotkey-solve-screenshot`, `hotkey-audio-toggle`, `hotkey-solve-selection`)

Component responsibilities:

- `src/components/TabDropdown.tsx`
  - renders a dropdown list of `InputSource` entries
  - supports thumbnail previews (`thumbnail` is expected to be a base64 data URL)
  - imports its own styles from `src/components/TabDropdown.css`
- `src/components/AIResponseDisplay.tsx`
  - Parses response using markers (EXPLANATION_START/END, SOLUTION_START/END), falls back to markdown code fences or heuristics (`class Solution`)
  - **Handles truncated AI responses**: If EXPLANATION_START present but no EXPLANATION_END (or same for SOLUTION), gracefully extracts partial content instead of showing raw markers
  - Uses `react-syntax-highlighter` for code formatting
  - **Mermaid diagram rendering**: Detects ` ```mermaid ` code blocks in solution and renders them as interactive SVG diagrams using the `mermaid` library. Malformed diagrams are auto-fixed locally when possible; otherwise a readable error with the raw source and a Copy button is shown (see "Mermaid Diagram Rendering").
  - **Mixed content mode**: When solution contains Mermaid diagrams, renders blocks sequentially (text → diagram → text → code), with header showing "🏗️ Design" instead of "⚡ Solution"
  - **Markdown rendering**: `renderMarkdown()` HTML-escapes the text first (`& < >`, so `<b>`, `List<String>` and page/AI-supplied tags show literally and can't inject elements), then converts `**bold**`, `*italic*`, `` `code` ``, `# headings` to HTML via `dangerouslySetInnerHTML`
  - **Collapsible Explanation**: Expanded by default, toggleable via clickable header with rotating chevron (`▶`)
  - **Close buttons (✕)**: Each section (Explanation, Solution) has a dismiss button in its header
  - **Auto-reappear on new solve**: `useEffect` resets `showExplanation`, `showSolution`, `explanationVisible` to `true` when `response` prop changes
  - **Copy Code with feedback**: "📋 Copy Code" button → "✅ Copied!" for 2 seconds (copies only code blocks, not Mermaid diagram syntax)
- `src/components/LiveTranscript.tsx`
  - Displays real-time transcription from Deepgram during live recording
  - Shows pulse dot + "Listening..." / "Silence detected — sending in Xs..." status
  - Renders final text (normal) and interim text (dimmed, italic)
  - Auto-scrolls to bottom as new text arrives
- `src/components/AuthScreen.tsx`
  - Container for authentication views (sign in, sign up, forgot password)
  - Light theme with app branding
- `src/components/SignInForm.tsx`
  - Email/password sign in
  - Auto-fills email (always); the password is never stored
  - "Keep me signed in" checkbox (default on) — keeps the session in the app's data folder (see Auth Flow)
  - Show/hide password toggle (eye icon)
  - "Forgot password" calls `resetPasswordForEmail` with `https://crackinginterview.org/reset-password`. Keep this URL in the Supabase redirect allowlist. The separate website repo serves `reset-password.html` and `reset-password.js` (commit `673f197`) to complete recovery in the browser. Test with a fresh link; never record the recovery URL or its tokens.
- `src/components/SignUpForm.tsx`
  - Email/password sign up with confirmation
  - Show/hide password toggle (eye icon)
  - Compact benefits summary (free tier vs Pro tier)

## Backend file map (Rust/Tauri)

- `src-tauri/src/main.rs`
  - defines all Tauri commands exposed to the frontend (`invoke_handler`)
  - registers global hotkeys and emits events (frontend listens)
  - domain validation for free tier restrictions
- `src-tauri/src/chrome/mod.rs`
  - All CDP operations dispatch to HTTP or WS implementation based on current mode
  - HTTP mode: tab listing via `GET /json/list`, per-tab WS for JS/screenshots
  - WS mode: `Target.getTargets` for tabs, `Target.attachToTarget` (flat protocol) + `sessionId` for JS/screenshots
  - `cdp_http_base()` helper uses `get_cdp_port()` — never hardcodes port 9222
  - `extract_page(tab_id)` — runs `extract.js` (via `extract_script(offset)`), parses its JSON result, then reads cross-origin frames (`read_embedded_frames`) if the page reported any
  - `get_resource_images(tab_id, urls)` — question images from Chrome's own resource cache (`Page.enable` → `Page.getResourceTree` → `Page.getResourceContent`); no new download, so login-gated images work. `data:` URLs are decoded directly. Uses `TabSession` (one CDP connection for several commands, HTTP or WS mode)
  - `fit_image_bytes(bytes, max_bytes)` — keeps png/jpeg/gif/webp within budget unchanged; otherwise decodes and re-encodes as JPEG (transparent areas on white), shrinking until it fits; fails for formats the `image` crate can't decode (e.g. SVG). Also used by tab screenshots
  - `scroll_drawing_into_view(tab_id, rect)` — scrolls a chart/drawing into view before the tab screenshot if less than half of it is visible
- `src-tauri/src/chrome/extract.js`
  - The text-mode page reader (see "Text extraction details" below). Evaluated with `Runtime.evaluate` + `awaitPromise`; resolves to a JSON string
- `src-tauri/src/chrome/launcher.rs`
  - `detect_user_chrome_port()` — reads `DevToolsActivePort` from system Chrome profile dirs
  - `WsBrowserHandle` — cloneable handle wrapping an `mpsc::UnboundedSender`; all CDP commands go through one persistent WS connection
  - Background Tokio task owns the WS stream, routes responses to callers by message ID via `oneshot` channels
  - `is_cdp_accessible()` — TCP port check only in WS mode (never opens a new WS connection)
  - `launch_chrome_cdp_window()` — tries user Chrome (HTTP → WS), falls back to launching new Chrome
  - `get_cdp_port()` / `get_ws_browser_handle()` — runtime accessors for the active connection
- `src-tauri/src/ai/mod.rs`
  - BYO-key direct calls (Gemini key only); `config.selected_model` (`byo_model`) and `config.max_output_tokens` come from the server
  - MIME sniffing helper for image bytes
- `src-tauri/src/ai/gemini.rs`
  - calls Google Generative Language API
  - API key authentication only (`?key=` query param)
- `src-tauri/src/audio.rs`
  - macOS audio helper management for live transcription: locates/compiles the Swift helper (`audio_recorder.swift`, ScreenCaptureKit) used by `transcription.rs`
  - `warm_audio_capture` / `cooldown_audio_capture` are native helper commands, not triggered by selecting Audio.
  - Windows audio capture lives in `transcription.rs` (WASAPI)
- `src-tauri/src/screenshot.rs`
  - OS display enumeration + capture (screenshots crate)
  - encodes capture as JPEG bytes and (optionally) downsizes for limits
- `src-tauri/src/stealth_hotkey.rs`
  - `HotkeyAction` enum + `dispatch_action()` (emits `hotkey-*` events, handles move/visibility/quit)
  - macOS `CGEventTap` and Windows `WH_KEYBOARD_LL` hooks; matched actions are dispatched via `app.run_on_main_thread(...)` so AppKit/Win32 window calls never run on the hook thread (calling `NSWindow` APIs off the main thread caused assertion crashes)
  - Accessibility checks (`AXIsProcessTrusted` / `AXIsProcessTrustedWithOptions`), `bring_to_front_without_focus`, hook teardown
- `src-tauri/src/resilience/` (anti-kiosk / process resilience — see "Anti-Kiosk & Process Resilience Architecture" below)
  - `mod.rs` — shared state atomics (`AUTHORIZED_QUIT`, `USER_HIDDEN`, `KEYBOARD_INPUT_ACTIVE`, saved window coords, frontend heartbeat), `ResilienceConfig` from `resilience.json`, atomic write-temp-rename file writes, authorized-quit / killed-by-OS markers, 1 MiB log rotation (`resilience.log`), URL validation, pure decision helpers (`should_block_external_hide`, `strip_hide_window_flag`, `should_yield_to_lockdown`, `is_webview_render_surface_class`, `frontend_heartbeat_is_stale`), Windows desktop-switch state machine
  - `guardian.rs` — `--guardian` / `--gui` / `--desktop-worker` CLI bootstrap, detached guardian spawn, `GuardianPolicy` respawn/backoff decisions, single-instance file locks (`guardian.lock` / `gui.lock` / `desktop-worker.lock`)
  - `windows.rs` — window-proc hide-protection subclass, 250 ms self-healer (visibility / topmost / stealth ex-styles / display affinity / WebView child healing), Win32 desktop-switch monitor + shadow-worker spawn, Explorer-independent URL opening, experimental process-DACL hardening (default off)
  - `macos.rs` — kiosk window level 1001 + collection behavior, SIGTERM guard, guardian SIGTERM ignore, 300 ms self-healer, proactive lockdown yield, LaunchAgent keepalive helpers (default off)
  - `session.rs` — bounded non-sensitive `SessionSnapshot` (atomic save, corrupt-file quarantine, window-geometry + `user_hidden` restore)
- `src/services/recoveryState.ts` — frontend session checkpointing (debounced snapshot emit, secret/data-URL stripping) and `fetchRestoredSessionSnapshot()`
- `tools/proctor-sim/` — proctor attack simulators (`win-proctor.rs`, `mac-proctor.swift`) used to reproduce kiosk attacks without real proctoring software
- `src-tauri/src/transcription.rs`
  - Deepgram WebSocket session + platform PCM capture (see "Real-time Transcription" below)
- `src-tauri/src/documents.rs`
  - PDF/DOCX/DOC/TXT text extraction and `documents.json` persistence
## Key runtime concepts

### 1) Chrome integration via CDP (not a Chrome extension)

The app supports two Chrome connection modes, tried in priority order:

#### Mode A — Your Chrome (auto-detect)

If you enable **"Allow remote debugging"** in Chrome at `chrome://inspect/#remote-debugging` (Chrome 144+), the app connects to your existing browser window automatically — no new window is opened.

**How detection works:**

Chrome writes a `DevToolsActivePort` file to its user-data-dir whenever remote debugging is active. The file contains the port number and the browser WebSocket path:

```
9222
/devtools/browser/<UUID>
```

Checked paths (macOS):
- `~/Library/Application Support/Google/Chrome/DevToolsActivePort`
- `~/Library/Application Support/Google/Chrome Beta/DevToolsActivePort`
- (+ Dev, Canary, Chromium variants)

Windows: `%LOCALAPPDATA%\Google\Chrome\User Data\DevToolsActivePort`

**Two sub-modes within Mode A:**

| Sub-mode | When | HTTP API |
|---|---|---|
| HTTP mode | Chrome launched with `--remote-debugging-port` | Available (`/json/list`) |
| WS mode | `chrome://inspect` toggle | Not available (404) |

In **WS mode**, the app creates a **single persistent WebSocket connection** to the browser endpoint (`ws://localhost:PORT/devtools/browser/<UUID>`) and multiplexes ALL CDP commands through it using a background Tokio task + mpsc channels. This is critical — Chrome shows a permission dialog for every new WS connection, so one connection = one dialog.

The permission dialog ("Allow remote debugging?") appears the first time only. Once allowed, all tab listing, JS execution, and screenshots flow through the same connection silently.

#### Mode B — App Chrome (fallback)

If no user Chrome is detected (or the port is closed), the app launches a dedicated Chrome window:
- `--remote-debugging-port=9222`
- `--user-data-dir=/tmp/cracking-interview-chrome` (macOS) or `C:\Temp\cracking-interview-chrome` (Windows)
- Opens `https://leetcode.com` as the initial page

**Decision flow when "Open Chrome" is clicked:**

```
DevToolsActivePort file found?
  → NO  → launch new Chrome (Mode B)
  → YES → port open?
      → NO  → stale file, launch new Chrome (Mode B)
      → YES → HTTP /json/list works?
          → YES → HTTP mode connected (Mode A)
          → NO  → try WebSocket (20s timeout for user to click Allow)
              → connected  → WS mode connected (Mode A)
              → WS error   → launch new Chrome (Mode B)
              → timeout    → error: "check Chrome for permission dialog"
```

**Implementation files:**
- `src-tauri/src/chrome/launcher.rs` — detection, WsBrowserHandle, persistent WS task, fallback launcher
- `src-tauri/src/chrome/mod.rs` — all CDP operations dispatch to HTTP or WS implementation
- Tauri command: `open_chrome_cdp` → `chrome::launch_chrome_cdp_window()`
- Tauri command: `get_chrome_connection_mode` → returns `"user"`, `"app"`, or `"none"`

**Status polling (every 3s):** Uses a TCP port check only (`TcpStream::connect(127.0.0.1:PORT)`). Never opens a new WebSocket — avoids triggering Chrome permission dialogs during polling.

### 2) Input sources in the UI

The frontend's `InputSource` is a union of:

- a **Chrome tab** (from CDP),
- an OS **display** (from `screenshots::Screen::all()`), or
- the **Audio (System)** source (`{ id: 'audio', source_type: 'audio' }`, always present)

This is why the UI shows "Input Source" rather than only tabs.

**Dropdown (`src/components/TabDropdown.tsx`):**
- Sections in fixed order **Displays → Audio → Active Chrome Tab** (one entry per Chrome window), each with a sticky header (icon, uppercase label, count when >1). The Chrome header uses an inline SVG Chrome logo (`ChromeIcon`); Audio uses 🎧. Sorting happens only in the dropdown — `allSources` in `App.tsx` keeps its own order (Chrome tabs, displays, audio).
- When Chrome is not connected, the Chrome section shows a "Chrome not connected · Open Chrome" row (`chromeConnected` / `onOpenChrome` props) instead of disappearing.
- Free users see a `PRO` badge (`.source-pro-badge`) on the Audio item (`isPro` prop).
- Thumbnails are 64×40; Audio gets a same-size 🎧 tile (`.item-audio-icon`). All colours use theme variables, so it follows dark mode.

**Default selection:** `pickDefaultSource()` in `App.tsx` picks the display with `is_main`, then any display, then the first source. Used at startup, when the selected source disappears, when Chrome disconnects, and when Solve runs with nothing selected. (Before this helper, Display 1 only won by startup timing: the first `fetchTabs()` runs before CDP is detected.)

**Chrome disconnect:** the `cdpReady === false` effect removes only Chrome tabs (`!isChromeTab`) — Displays and Audio stay. The selection only changes if a Chrome tab was selected.

### 3) Extraction modes

Frontend setting: `useScreenshot` (stored in `localStorage`)

- **Text mode** (Chrome tab only): `extract_tab_text` command → `chrome::extract_page(tab_id)`, which runs `extract.js` in the tab and returns structured JSON (`text`, `code`, `images`, `drawn`, ...). Text mode can also attach pictures (up to 4): see "Text extraction details" below.
- **Screenshot mode**
  - Chrome tab: `capture_tab_screenshot` (CDP `Page.captureScreenshot` as JPEG bytes; decoded, compressed, and written to a temp file via `spawn_blocking`)
  - Display: `capture_display_screenshot` (OS display capture via `screenshots` crate → Lanczos3 downscaled and encoded as JPEG bytes via `spawn_blocking`, written to a temp file)
  - All thumbnail generation (`get_tab_thumbnail`, `get_display_thumbnail`) is similarly offloaded to background thread pools to ensure sub-millisecond hotkey latency on high-DPI (4K/5K Retina) screens.
  - Display thumbnails use `DynamicImage::thumbnail(160, 120)`, not a Lanczos3 `resize`. Measured on a 4K frame in a debug build: Lanczos3 3.6s vs `thumbnail()` 0.5s. The frontend drops a display thumbnail after **5s**, and two `fetchTabs()` run at startup, so Lanczos3 made display thumbnails silently disappear on 4K screens.
- **Audio mode** (system audio, Pro only): live transcription via Deepgram — see flow D below
  - macOS: ScreenCaptureKit via compiled Swift helper (warm mode pre-initializes it)
  - Windows: WASAPI loopback capture

#### Text extraction details (`extract.js`)

Replaced the old `document.body.innerText` (2026-10). Background, test results and rejected alternatives: `superpowers/plans/EXTRACT_TEXT_ENHANCEMENT_PLAN.md`. Designed for **any** online exam (coding sites, language tests, LMS quizzes, aptitude tests, whiteboards), with no per-site code.

**Core rule: extract the question, not the user's answers.** Typed values, selected options and essay drafts are never included, because they can mislead the AI and some exams pre-select a default. The one exception is code editors: their content is always included.

What the reader does:
- **Readiness wait:** waits until the DOM has been quiet for 80ms, **hard cap 300ms** (the solve flow must never be slower than the old fixed 300ms sleep). Uses `MessageChannel` ticks because timers are throttled when the Chrome window is occluded.
- **Content root:** `<main>` / `[role=main]` if it holds most of the page text, else `<body>`.
- **Walks the DOM itself** (not `innerText`) and writes each element type explicitly:
  - text inputs → `[blank]` at their position in the sentence (search/email/password/phone fields and type-ahead `role=combobox` pickers are skipped)
  - `<select>` → `[choose: was | were | am]` (placeholder option dropped, nothing marked selected)
  - radio/checkbox groups (native and ARIA `role=radio/checkbox`) → `( ) Large` for single choice, `[ ] Large` for multi-select. **No A/B/C letters are invented** (changed 2026-10-22): the page doesn't show them, so an answer like "C" couldn't be matched to what the user sees. Letters that appear are the page's own label text. The built-in **Exam / Quiz** template (`src/services/prompts.ts`) tells the AI to answer with the option's exact text
  - `<textarea>` / `contenteditable` answer boxes → skipped. **Exception:** tiny (≤2px) editable elements are screen-reader/clipboard mirrors (e.g. Figma's `div[role=document].focus-target`), read as `[Hidden text copy kept by the page, unordered:]`
  - code editors → placeholder `[code editor N: see below]`; the full code is appended at the end as `--- Code editor N (lang) --- … --- End of code editor N ---`
  - collapsed `<details>` content is included, marked `[collapsed section]`; `display:none` / `visibility:hidden` content is skipped (this also drops responsive duplicates)
  - open shadow roots (including slots) and **same-origin iframes** are walked into. Iframe guardrails: denylist of widget hosts (reCAPTCHA, Twitter, Hotjar, chat widgets, …), ≥100×100px and visible, ≤20k chars per frame. Cross-origin iframes can't be read by the page script; they are recorded in `skippedFrames` (`{src, reason, width, height}`; reasons `cross-origin`, `too-small`, `denylisted`, `over-size-cap`, `no-body`) and read by Rust over the debugger (see "Cross-origin frames" below)
  - math: KaTeX → `$TeX$` from its annotation; MathJax → TeX source or MathML; MathML → linear text (`x + 3 = 7`). Server-pre-rendered MathJax SVG (no source in the page, e.g. HackerRank) can't be recovered
  - `<sup>`/`<sub>` → `^` / `_` (`10^4`, `O(n^2)`)
  - `<pre>` keeps spaces, tabs and blank lines
- **Junk removal:** `nav`, `footer`, `role=navigation|contentinfo`, cookie/consent banners (id/class match), **link lists** (≥5 links that are ≥75% of a block's text, e.g. Codility's menu/footer without semantic tags; never applied to blocks containing choices, blanks, dropdowns or editors), and common action buttons (Submit, Run, Next, Share on X, …).
- **Cleanup:** removes invisible bidi/zero-width characters, collapses whitespace, joins table cells with ` | `, dedupes adjacent identical lines, blank lines only around paragraph-level blocks. Page text is capped at **12k chars** (cut from the end; `truncated: true`), each code editor at 20k.

**Code editors** (read through each editor's own API, never the rendered lines when avoidable):
- Monaco: `monaco.editor.getEditors()` matched to the editor's DOM node via `getDomNode()` → `getModel().getValue()`. Without `getEditors()`: remaining non-empty models, code languages before `plaintext` (LeetCode has an extra empty plaintext model). Last resorts: the editor's textarea, then rendered `.view-line`s sorted by position
- CodeMirror 6: `.cm-content.cmView.view.state.doc` (LeetCode's test-case box). CodeMirror 5: `el.CodeMirror.getValue()`. Ace: `el.env.editor.getValue()`
- Editors outside the chosen content root are still included
- **Monaco without `window.monaco`** (e.g. CoderPad, a React app): `reactMonaco()` walks React's fiber tree (time-boxed 150ms, once per document) for editor-like objects (`getModel()` + `getDomNode()`), matches each to its on-screen editor by DOM node, and reads `getValue()`. `source` = `react-fiber`. Read-only: no scrolling, clicking or clipboard
- **Other files the editor holds** (open project tabs not on screen): all Monaco models (`monaco.editor.getModels()` if exposed, else the model service reached through the editor's own properties) are appended as `--- Project file <path> (<lang>) --- … ---`. Skipped: empty files, `node_modules`/`dist`/`build`/`.git`, lockfiles, `.min.*`, `.map`, `.svg`. Caps: 10k chars per extra file, 30k total, 20 files; the rest is reported as `[N more project files not included]`. Paths are shown relative to the folder the files share (a lone file shows just its name); in-memory models (`inmemory://…`) get no fake name
- Code entries carry `source` (`monaco-api`, `react-fiber`, `monaco-models`, `monaco-textarea`, `rendered-lines`, …), `file`, `kind` (`editor` | `file`) in the JSON/dump only; the AI sees only the labelled blocks in `text`
- **Limit:** editors whose instance can't be reached (no API, no React) fall back to the textarea / rendered lines, which only hold the visible window of a long file. Never solved by scrolling the user's tab (the user does not want the app to move their Chrome tab)

**Cross-origin frames** (`chrome/mod.rs`: `read_embedded_frames`, `list_child_frames`, `merge_embedded_frame`):
- A frame from another *site* is its own DevTools target of type `iframe` (parent = `parentFrameId` over WS `Target.getTargets`, `parentId` in HTTP `/json/list`). If the page reports a `cross-origin` skip, Rust lists the tab's child frame targets, runs the same `extract.js` inside each (`extract_script(offset)` sets `CODE_NUMBER_OFFSET` so code blocks keep counting) and appends `--- Embedded frame (host) --- … --- End of embedded frame ---` to `text`; code entries are merged; the JSON gets `embeddedFrames` and updated `framesRead`/`framesSkipped`
- Guardrails: widget denylist (`FRAME_DENYLIST`, same hosts as the page script), http(s) only, viewport ≥100×100, empty frames dropped, max 4 frames, depth 2, 6s total timeout; on any failure the parent page's result is kept. Frame images/canvases are not collected
- Not handled: **same-site** cross-origin frames (different port/subdomain of one site) share a process and are not separate targets; the WS ("chrome://inspect toggle") mode was not tested live (HTTP mode is covered by the integration test)
- **Known case, HackerRank project questions** (VS Code in the browser, frame on `*.hrcdn.net`): the frame is read, but only the active editor (via its textarea, `source: monaco-textarea`) comes through. VS Code only loads *opened* files into the browser (the rest live on a remote machine), exposes no global editor API (no `require`, `IDE_FS` is the FullStory recorder), and the task description is likely in an unopened `README.md`. Reaching those would need the IDE's `vscode-remote-resource` URLs or opening files through the UI; the user rejected both, so this is an accepted gap

**Debug aids (debug builds only, `cfg(debug_assertions)`)** — nothing here is compiled into release builds, and none of it reaches the AI:
- `chrome::log_extraction` prints a `📄 [extract]` summary (url, root, text length, code blocks, images, frames read/skipped with reasons, embedded frames) and writes the full result to `$TMPDIR/cracking_interview_extract.json`
- `dump_prompt` (`main.rs`) writes the exact prompt plus attached image paths to `$TMPDIR/cracking_interview_prompt.txt` for `query_ai`, `query_ai_with_image`, `query_ai_via_proxy`, `query_ai_via_proxy_with_image` (not the conversation command)
- `DEBUG_PROBE` in `extract.js` (flipped by `extract_script`) adds a `probe` object (editor environment: relevant window globals, tabs, explorer rows, editor ancestors, iframes, text sample) to the dump; embedded frames' probes are merged under `probes`. Use it to investigate a new site, then read the dump

**Pictures** (decided in `App.tsx` with `tabExtraction.ts`):
- `extract.js` reports large visuals (rendered area ≥ 40,000px², i.e. about 200×200; icons/logos are smaller): `images` = up to **4** largest `<img>` (placeholders `[image 1]`…`[image 4]` in page order), `drawn` = large `<canvas>`/`<svg>` (placeholder `[chart/drawing: see screenshot]`; SVG `<text>` labels are also written as text)
- Image files → `get_tab_images` (original bytes from Chrome's cache, saved to temp files, ≤1.5MB each)
- A **tab screenshot** is added when there is drawn content, when an image couldn't be retrieved, or when the page has almost no text (<80 chars) and no images/code (e.g. a PDF in Chrome's viewer). Before it, `scroll_drawing_into_view` brings the first chart into view. A canvas ≥300,000px² shows "Whiteboard detected — capturing the visible area"
- Max **4 pictures per question, same for free and Pro**. The AI commands split a total budget of 4.5MB across the pictures, so a request is never larger than one full screenshot used to be
- The text is **always** sent with the pictures (pictures cover what has no text; text gives exact words, numbers and off-screen parts)

Known limits: canvas apps without a hidden text copy (e.g. Miro view-only boards) only get the screenshot of the visible area; drag-and-drop answer state isn't read; same-site cross-origin iframes aren't read; sites that keep project files outside the browser (HackerRank's VS Code) only expose the active editor.

### 4) AI providers and payload formats

Routing happens in:

- `src-tauri/src/ai/mod.rs`

Provider:

- `src-tauri/src/ai/gemini.rs`

Important: screenshots are typically JPEG bytes. The code detects the real MIME type using "magic bytes" via:

- `ai::detect_image_mime_type(image_data)`

This prevents provider errors like "image data does not match media type image/png".

## End-to-end flows

### A) Fetch tabs (and thumbnails)

Frontend (`src/App.tsx`):

- Poll CDP status: `get_cdp_status` every 3s
- On refresh: `get_displays` + `get_display_thumbnail`
- If CDP ready: `get_active_chrome_tabs` + `get_tab_thumbnail`

Backend:

- `get_active_chrome_tabs(window_id?)` → `chrome::active_tab::get_active_tabs()`: lists page targets (`chrome::get_all_tabs()`), asks the **browser process** for each tab's window (`Browser.getWindowForTarget` on the browser connection — no attach, so frozen tabs can't stall it), then reads `document.visibilityState` of each tab in its own spawned task (1500 ms timeout; the session is always detached, even if the caller stopped waiting). It returns as soon as every window has a visible tab, so a frozen background tab doesn't add latency. Returns **one tab per Chrome window** — the visible one. Read-only: never activates/focuses/scrolls a tab.
  - Window with no visible tab (minimized/occluded): returns the last tab seen visible in that window (`LAST_KNOWN`), else its first tab, with `visible: false`. Failed/timed-out probes count as not visible.
  - `window_id` given: only that window's tabs get the visibility check (pre-send re-check measured ~8 ms).
  - Pure logic: `pick_active_per_window()` and `collect_visibility()` (unit-tested). Live check: `CDP_TEST_PORT=<port> cargo test live_active_tabs -- --ignored --nocapture`.
- Input Source therefore lists only the active Chrome tab of each window (plus displays and Audio). `get_chrome_tabs` (all tabs) still exists but the UI no longer uses it.
- thumbnails/screenshots are produced through CDP WebSocket per tab

### B) Solve (text mode)

Frontend:

- Pre-send re-check (see "Automatic Tab Refresh"), then — no `activate_tab`, the tab is already the visible one
- Chrome tab with `visible === false` (window minimized/hidden, tab is only last-known or guessed) → same "Chrome window is minimized or hidden…" error as screenshot mode; nothing is sent
- `extract_tab_text(tabId)` → `TabExtraction` (`extract.js`; waits up to 300ms for the page to settle)
- If `extraction.images` is non-empty: `get_tab_images(tabId, urls)` → temp file paths (null where unavailable)
- If `needsTabScreenshot(extraction)` or an image failed: optional `scroll_drawing_into_view(tabId, extraction.drawn[0])`, then `capture_tab_screenshot(tabId)`
- `buildPrompt(template, extraction.text)` (variables applied to the system and user prompt before the page text is inserted)
- No pictures: `query_ai_via_proxy(prompt, model, accessToken, sourceUrl)` (proxy users) or `query_ai(prompt, config, sourceUrl)` (BYO API key users)
- With pictures (max 4): `query_ai_via_proxy_with_image(prompt, imagePaths, …)` or `query_ai_with_image(prompt, imagePaths, …)`

### C) Solve (screenshot mode)

Frontend:

- Chrome tab with `visible === false` (window minimized/hidden) → error "Chrome window is minimized or hidden…", window is never restored
- `capture_tab_screenshot(tabId)` or `capture_display_screenshot(displayId)`
- `buildPrompt(template)` (prompt without injected text; variables still applied)
- `query_ai_via_proxy_with_image(prompt, imagePaths: [path], model, accessToken, sourceUrl)`
- or `query_ai_with_image(prompt, imagePaths: [path], config, sourceUrl)`

Backend:

- `load_images_for_ai` reads up to 4 files, shrinks any over their share of the 4.5MB budget (`chrome::fit_image_bytes`), and sends them after the prompt text with the correct MIME types (`ai::detect_image_mime_type`)

### D) Solve (live transcription mode — audio flow)

**Audio (System)** is a Pro input source. Selecting it does not start capture, connect to Deepgram or consume audio time. The selected prompt stays in effect. Listen, Solve and capture actions dismiss the welcome announcement.

- **Listen** replaces Refresh. It starts listening and becomes **Stop**. Manual Stop disconnects and records usage without sending. Unsent speech remains available to Solve or resume. No shortcut stops listening.
- **Solve** is a separate button, disabled for an empty draft. It submits immediately, even during the Auto-Solve countdown, without disconnecting.
- **Audio shortcut** (default `Cmd+3` on macOS): outside Audio, no action in the frontend. In Audio, submit pending speech first, even after Stop. With no draft, start only if idle; while listening, do nothing. `hotkey-audio-toggle` is the historical event name, not a start/stop toggle. Native hotkey handling is unchanged.
- **Auto-Solve** defaults on (`audio_auto_solve` in local storage). After 3 seconds of silence, show a 2-second countdown. New speech resets it. At 5 seconds submit once and keep listening. Off disables automatic sends, not inactivity limits. The adjacent ⓘ explains timing and shows the configured shortcut. Toggle the help button, click outside or press Esc to dismiss without changing listening or countdown state.
- **Capture while Audio is selected:** no second dropdown and no need to start listening. `Cmd+1` extracts Chrome content, `Cmd+2` captures the display under the pointer, and `Cmd+4` sends selected text. Each includes any pending speech in the same turn. Outside Audio these remain standalone solves. Shortcuts are configurable; see the platform defaults below.
- **New Session** clears the conversation, image context, draft and pending answers without stopping listening. Switching away stops listening, clears unsent speech and abandons in-flight/queued turns; completed Audio history is separate from standalone solves. Sign-out stops listening and clears history.

See **Real-time Transcription & Conversation Context** for limits, retries, queue ordering and history trimming.

Backend:

- `transcription.rs`: connects to Deepgram WebSocket, streams PCM audio, emits transcript events
- `main.rs`: `query_ai_via_proxy_conversation` sends the full `messages[]` array to `ai-proxy` edge function → OpenRouter
- `ai_stream.rs`: `query_ai_via_proxy_conversation_stream` does the same with `stream: true` (setting on), emitting `ai_stream_delta` events; `cancel_ai_stream` stops it
- Uses user's selected Pro model

## Tauri commands (API surface)

Defined in `src-tauri/src/main.rs` and used by the frontend via `invoke(...)`.

Chrome/CDP:

- `get_chrome_tabs() -> Vec<ChromeTab>` (all page tabs; not used by the UI)
- `get_active_chrome_tabs(window_id: Option<i64>) -> Vec<ActiveTab>` — active tab per window (`ActiveTab` = `ChromeTab` + `window_id`, `visible`)
- `get_cdp_status() -> String` — always returns `"🟢 Chrome Ready"` or `"🔴 Chrome Not Running"`
- `open_chrome_cdp() -> String` — auto-detects user Chrome first, falls back to launching new window
- `get_chrome_connection_mode() -> String` — returns `"user"` (your Chrome), `"app"` (launched by app), or `"none"`
- `activate_tab(tab_id: String) -> ()` (no longer called by Solve)
- `extract_tab_text(tab_id: String) -> serde_json::Value` (the `extract.js` result; typed as `TabExtraction` in `src/services/tabExtraction.ts`)
- `get_tab_images(tab_id: String, urls: Vec<String>) -> Vec<Option<String>>` (max 4; temp file path per URL, null if unavailable/undecodable)
- `scroll_drawing_into_view(tab_id: String, rect: serde_json::Value) -> String` (`"scrolled"` / `"visible"` / `"not-found"`)
- `capture_tab_screenshot(tab_id: String) -> String` (returns temp file path)
- `get_tab_thumbnail(tab_id: String) -> String` (data URL)

Displays:

- `get_displays() -> Vec<DisplayInfo>`
- `capture_display_screenshot(display_id: String) -> String` (returns temp file path)
- `get_display_thumbnail(display_id: String) -> String` (data URL)

AI (Direct calls - user's own API key):

- `query_ai(prompt: String, config: AIConfig, source_url: Option<String>) -> String`
- `query_ai_with_image(prompt: String, image_paths: Vec<String>, config: AIConfig, source_url: Option<String>) -> String` (1–4 images, sent after the prompt text)
- `AIConfig = { selected_model, gemini_api_key?, max_output_tokens? }` — `selected_model` is `modelConfig.byo_model.id`, `max_output_tokens` is `modelConfig.max_output_tokens` (both from the server)
- `validate_gemini_key(api_key: String, model: String) -> ()` — `GET models/{byo_model}?key=…` (no generation, no quota use). The AI Models tab's "Save & Verify" button (or Enter) only stores the key and shows "✓ Active" after this succeeds
- `source_url` is checked against `free_allowed_domains`, which Rust stores from the `fetch_models` response (and fetches itself with the anon key if not loaded yet)

Setup checklist (`src-tauri/src/setup.rs`, UI in `src/components/SetupChecklist.tsx`):

- `get_setup_status() -> { platform, chrome_installed, accessibility_granted?, screen_recording_granted? }` — permission fields are `null` off macOS. Screen Recording uses `CGPreflightScreenCaptureAccess`, which usually reports a new grant only after an app restart
- `request_screen_recording() -> bool`, `open_privacy_settings(pane: "accessibility" | "screen_recording")`, `restart_app()`
- Resilience/diagnostics: `save_session_snapshot(snapshot)`, `get_session_snapshot()` (also the frontend IPC-alive probe), `report_frontend_diagnostic(message: String)`, `frontend_heartbeat()` — see "Anti-Kiosk & Process Resilience Architecture"
- Steps: Chrome installed, Chrome connected, Accessibility (macOS), Screen & System Audio Recording (macOS, Pro only). Re-checked on window focus and via "Re-check" (no polling)
- Shown as a main-screen card and an amber "⚠ Setup n/total" header badge only while a one-time step (install/permission) is missing; "Chrome connected" alone never triggers them because the header already has "Open Chrome". The card can be hidden for the current session (in-memory, returns next launch). Always listed as a compact 2-column grid at the bottom of Settings → App ("Setup & Permissions"; step descriptions are tooltips) so the whole App tab fits the 750px Settings modal without scrolling
- After "Grant access" in this session, an ungranted permission shows "Open Settings" + "Restart app"
AI (Proxy calls - via Supabase Edge Function):

- `query_ai_via_proxy(prompt: String, model: String, access_token: String, source_url: Option<String>) -> AIProxyResponse`
- `query_ai_via_proxy_with_image(prompt: String, image_paths: Vec<String>, model: String, access_token: String, source_url: Option<String>) -> AIProxyResponse` (1–4 images as `image_url` content parts; `ai-proxy` passes the content array through unchanged)

Audio:

- `warm_audio_capture() -> ()` — optional macOS helper warm-up; not used on source selection
- `cooldown_audio_capture() -> ()` - (macOS only) releases warm audio capture resources
- `audio_chrome_tab()` — resolves the single visible Chrome tab or the visible tab in the last focused window; asks the user to focus Chrome if ambiguous
- `audio_tab_image(tabId)` — captures the resolved tab for visual context
- `audio_display_image()` — captures the display under the pointer; requires screen recording permission where applicable

Live Transcription (Deepgram):

- `start_live_transcription(deepgramKey: String, model: String, language: String, maxSessionSecs: Option<u64>) -> ()` - `model` comes from the `deepgram-key` response; `maxSessionSecs` = the session length the app computed (`min(audio_session_max_seconds, remaining)`, `maxSessionSecsArg` in `src/services/liveAudio.ts`); starts streaming system audio to Deepgram via WebSocket
- `stop_live_transcription() -> String` - stops transcription, returns accumulated final transcript
- `query_ai_via_proxy_conversation(messagesJson: String, model: String, accessToken: String) -> AIProxyResponse` - sends multi-turn conversation messages array to AI via proxy
- `query_ai_via_proxy_conversation_stream(requestId: String, messagesJson: String, model: String, accessToken: String) -> String` - same, with `stream: true`; emits `ai_stream_delta` `{ request_id, text }` per content delta and returns the full text (`src-tauri/src/ai_stream.rs`)
- `cancel_ai_stream(requestId: String) -> ()` - stops that stream (it returns `Err("cancelled")`); used internally by New Session / sign-out only

Document Placeholders:

- `extract_document_text(fileName: String, fileDataBase64: String) -> String` - extracts text from a base64-encoded file (PDF, DOCX, DOC, TXT)
- `save_document_placeholder(id, name, displayName, fileName, extractedText) -> ()` - persists a document placeholder to `documents.json`
- `get_document_placeholders() -> Vec<DocumentPlaceholder>` - loads all saved placeholders
- `delete_document_placeholder(id: String) -> ()` - removes a placeholder

Auth (Supabase - proxied through Rust to bypass corporate VPN SSL issues):

- `supabase_sign_up(email: String, password: String) -> SignUpResponse`
- `supabase_sign_in(email: String, password: String) -> SignInResponse`

Subscription:

- `create_checkout_session(user_id: String, user_email: String) -> CheckoutResponse`
- `create_billing_portal_session(customer_id: String) -> PortalResponse`

Utility:

- `open_url(url: String) -> ()` (opens URL in system browser)
- `open_external_url(url: String) -> ()` (opens URL in default browser, used by announcement link handler)
- `resize_window(window: Window, width: f64, height: f64) -> ()`
- `get_window_inner_size() -> { width, height }` (logical, DPI-independent pixels)
- `move_window_by(dx: i32, dy: i32) -> ()` (animated 10-step move; used by the move hotkeys with ±80px)
- `get_os() -> String` (`std::env::consts::OS`, e.g. `"macos"` / `"windows"`; used to show OS-specific hotkey defaults)
App Settings & Stealth:

- `set_window_opacity(opacity: f64) -> ()` (sets window transparency, 0.1–1.0)
- `capture_preview_frame(exclude)` and `preview_pointer()` — local display frame and cursor position for the Settings preview; neither changes the saved setting
- `set_stealth_mode(enabled: bool) -> ()` (toggles stealth protections + saves preference to stealth.json). macOS: turning it off makes the window capturable immediately (`restore_macos_screen_capture_visibility`, on the main thread); turning it on is applied by the self-healer; Dock/non-activating-panel changes only take effect at the next launch (changing them at runtime can terminate the process). The app calls it via `stealthSyncAction` (`src/services/stealthPolicy.ts`) only once the plan is known: free users always get `false` (the native side may still hold stealth from an earlier session), Pro gets `true` once by default
- `get_stealth_status() -> StealthStatus` (returns `{ swallowing_active, blur_prevention_active, macos_accessibility_granted }`)
- `request_accessibility() -> bool` (triggers native macOS accessibility permission prompt; macOS shows it only once per app, so when still not granted it also opens System Settings → Privacy & Security → Accessibility via `setup::pane_after_accessibility_request`)
- `refresh_stealth_status() -> StealthStatus` (dynamically attempts to activate event swallowing if user just granted accessibility)
- `fetch_models(access_token: String) -> Value` (fetches LLM model config from get-models edge function)
- `prompt_builder_request(body_json: String, access_token: String) -> Value` (POSTs to the `prompt-builder` edge function; non-2xx returns the raw JSON error body as the error string)
- `query_ai_direct(prompt: String, config: AIConfig) -> String` (plain-text Gemini call with the user's own key, used by the builder's BYO path)
- `flatten_builder_messages(messages_json: String) -> String` (joins builder `[{role,content}]` into one prompt: system messages first, then user)

Hotkeys:

- `get_hotkeys() -> HotkeysConfig`
- `get_default_hotkeys() -> HotkeysConfig` — this platform's defaults (`default_hotkeys()`); the UI uses it for every fallback/placeholder instead of hardcoding its own copy
- `set_hotkeys(...) -> HotkeysConfig`
- `reset_hotkeys_to_default() -> HotkeysConfig`

## Global hotkeys & Anti-Detection Architecture

The backend registers global hotkeys on startup (customizable in Settings → HotKeys). In addition to triggering actions, the hotkey subsystem is engineered with an anti-detection architecture designed to operate seamlessly without disturbing active web assessments:

1. **Blur Prevention / Focus protection (Stealth Mode only — Pro):**
   - The app operates as a non-activating floating overlay.
   - When hotkeys fire, the window is brought forward using `bring_to_front_without_focus`:
     - macOS: Uses raw AppKit runtime to invoke `orderFrontRegardless` on the `NSWindow`. The window floats to the top without activating `NSApplication` and without becoming key window.
     - Windows: Uses `ShowWindow(hwnd, SW_SHOWNOACTIVATE)` and `SetWindowPos(hwnd, HWND_TOPMOST, ..., SWP_NOACTIVATE | SWP_SHOWWINDOW)`.
   - With stealth on, the app avoids calling `set_focus()` for hotkey-driven shows, so Chrome remains the active OS foreground window and assessment pages don't fire `window.blur` / `visibilitychange`. With stealth off (always for free users) `show_from_hotkey` also calls `win.set_focus()` after showing, so the browser loses focus like with a normal app (see "Focus protection is a Stealth (Pro) feature"). **Exception:** on Windows in Stealth Mode, clicking into a text field runs `set_keyboard_input_mode` (`src/hooks/useKeyboardInputMode.ts` → Tauri command in `main.rs`), which removes `WS_EX_NOACTIVATE` and deliberately calls `win.set_focus()` so typing works; leaving the field restores non-activating mode. This focus flip is logged (`[window-diag]`) because it interacts with kiosk foreground watchers (see Resilience section).

2. **OS-Level Key Event Swallowing (Stealth Mode Only):**
   - When Stealth Mode is enabled, registered hotkey combinations are intercepted and dropped at the OS level:
     - macOS: Uses `CGEventTapCreate` at `kCGHeadInsertEventTap` (`kCGSessionEventTap`). When a shortcut matches, the tap callback dispatches the action and returns `NULL` (`std::ptr::null_mut()`), deleting the event before Chrome's event queue receives it. Chrome DOM never fires `keydown` and never switches tabs.
     - Windows: Uses `SetWindowsHookExW(WH_KEYBOARD_LL, ...)`. The hook callback returns `LRESULT(1)` to halt message dispatch. Modifier keyups are never swallowed to prevent desynchronizing the OS keyboard buffer (which causes stuck keys like Alt+Enter maximizing windows). Instead, when an Alt/Win combination is swallowed, a neutral keyup (mask key `VK_NONAME`/`VK_CONTROL`) is synthesized via `SendInput` so Windows clears its menu candidate state without activating the active window's menu bar or firing `window.blur`.
   - CoreGraphics modifier bits are isolated (`CG_FLAG_COMMAND`, `CG_FLAG_SHIFT`, `CG_FLAG_CONTROL`, `CG_FLAG_ALT`), filtering out Caps Lock (`AlphaShift`) and arrow-key NumPad bits.
   - When Stealth Mode is disabled, hotkeys pass through normally (only when the `CGEventTap` is installed, which needs macOS Accessibility permission; without it the app falls back to `tauri_plugin_global_shortcut`, which always consumes the key — for every user, whatever the stealth setting. An ad-hoc-signed build loses the permission on every rebuild; a Developer ID build keeps it) — **except** actions where `HotkeyAction::always_swallow()` is true (currently only `CaptureSelection`) and any hotkey that is also the browser's "go to tab N" shortcut (`ParsedHotkey::clashes_with_tab_switch`: Cmd+1–9 on macOS, Ctrl+1–9 on Windows, no other modifiers) — e.g. the default Solve hotkey `Cmd+1` would otherwise make Chrome jump to tab 1 before the app reads the active tab. On macOS the same flag is set for **every Cmd combo** (`clashes_with_browser_or_os`, user decision): Cmd combos are commands of Chrome or macOS (Cmd+Shift+H = Chrome Home turned the tab into a new tab, Cmd+Shift+Q = Log Out, Cmd+Up/Down scrolls, Cmd+Shift+arrows select text), so they are swallowed for free users too. Windows free users' Alt combos still pass through. Letting `Cmd/Alt+4` through made Chrome/the foreground app switch to tab 4 before the selection was read, so it is always swallowed (both the macOS event tap and the Windows hook check `STEALTH_ENABLED || action.always_swallow()`).
   - **Threading rule:** hook callbacks run on a background/OS hook thread. Matched actions are always dispatched with `app.run_on_main_thread(|| dispatch_action(...))` (both macOS and Windows). Never call window APIs (`NSWindow`, `show`/`hide`, positioning) directly from the hook callback — on macOS this triggers AppKit main-thread assertion crashes.

3. **Lifecycle Cleanup:**
   - Both macOS Event Taps and Windows low-level hook threads (`WM_QUIT`) are explicitly torn down on app exit via Tauri's `RunEvent::Exit` handler.

| Action | macOS Default | Windows Default | Linux Default |
|--------|---------------|-----------------|---------------|
| Chrome content → Solve | `Cmd+1` | `Alt+1` | `Ctrl+1` |
| Screenshot → Solve | `Cmd+2` | `Alt+2` | `Ctrl+2` |
| Audio only: Start Listening / Solve draft | `Cmd+3` | `Alt+3` | `Ctrl+3` |
| Capture Selected Text → Solve | `Cmd+4` | `Alt+4` | `Ctrl+4` |
| Scroll Up | `Cmd+Up` | `Ctrl+Up` | `Ctrl+Up` |
| Scroll Down | `Cmd+Down` | `Ctrl+Down` | `Ctrl+Down` |
| Move Up | `Cmd+Shift+Up` | `Alt+Shift+Up` | `Ctrl+Shift+Up` |
| Move Down | `Cmd+Shift+Down` | `Alt+Shift+Down` | `Ctrl+Shift+Down` |
| Move Left | `Cmd+Shift+Left` | `Alt+Shift+Left` | `Ctrl+Shift+Left` |
| Move Right | `Cmd+Shift+Right` | `Alt+Shift+Right` | `Ctrl+Shift+Right` |
| Toggle Visibility (stealth) | `Cmd+Shift+H` | `Alt+Shift+H` | `Ctrl+Shift+H` |
| Quit App | `Cmd+Shift+Q` | `Alt+Shift+Q` | `Ctrl+Shift+Q` |

When pressed, Rust emits events that the frontend listens for:

- `hotkey-solve-text`
- `hotkey-solve-screenshot`
- `hotkey-audio-toggle`
- `hotkey-solve-selection` — payload `{ text: string, reason: "no_accessibility" | "needs_admin" | "no_selection" | null }` (see "Selected-text capture")
- `hotkey-scroll-up` / `hotkey-scroll-down`
- `hotkey-move-up` / `hotkey-move-down` / `hotkey-move-left` / `hotkey-move-right`

Notes / limitations:

- This does **not** auto-detect "currently active Chrome tab"; it runs on the **tab selected in the app**.
- If Accessibility permission is pending on macOS, the app gracefully falls back to `tauri_plugin_global_shortcut` while keeping focus-blur prevention active.

## Anti-Kiosk & Process Resilience Architecture

Implemented on branch `fix-closing-by-others` (Nov 2026). Goal: the app must not lose the user's session when a kiosk/proctoring tool (e.g. Safe Exam Browser, SEB) closes, hides, kills, or desktop-switches it — and must never *block* a legitimate lockdown from starting. Design split: **Windows = stay alive and visible; macOS = yield cleanly and recover after**.

### Process model (both OSes)

Every launch goes through `resilience::guardian::handle_early_cli_and_bootstrap()` at the top of `main()`:

| Role | How started | Notes |
|------|-------------|-------|
| `--guardian` | Spawned detached by a normal launch (`CREATE_BREAKAWAY_FROM_JOB \| DETACHED_PROCESS` on Windows, `setsid()` on Unix), which then exits | Headless supervisor; no window. On macOS sets activation policy `2` (prohibited) and ignores `SIGTERM`. On Windows also runs the desktop-switch monitor |
| `--gui` | Spawned/respawned by the guardian | The normal Tauri app. First spawn has no extra args; respawns add `--restore-session` |
| `--desktop-worker <desk>` | Spawned by the guardian's Windows desktop monitor directly onto a foreign `WinSta0\<desk>` | Full GUI instance for a kiosk-created desktop; separate WebView2 profile + `desktop-worker.lock` |

⚠️ **Dev exception (`tauri dev`):** exiting the bootstrap process makes the Tauri CLI kill the Vite dev server, and the guardian's GUI then loads a dead dev URL — which the WebView paints as a solid white window. So in debug builds with `CI_FORCE_GUARDIAN=1` the bootstrap process *parks* instead of exiting (`should_park_after_guardian_spawn`; logs `Dev guardian mode … staying alive`). Release launches always exit immediately. Relatedly, restored window geometry is clamped onto a connected monitor (`clamp_rect_to_monitors` in `session.rs`) — a snapshot saved on a since-disconnected display must not restore the window off-screen.

Single-instance file locks (`guardian.lock`, `gui.lock`, `desktop-worker.lock`) prevent duplicates. All resilience state lives in the OS config dir (`com.crackinginterview.app`):

- `resilience.json` — config; defaults `{enabled: true, yield_to_assessment: true, harden_process_dacl: false, macos_launch_agent_enabled: false}`. `enabled: false` is the kill switch for the whole subsystem.
- `authorized-quit.json` / `killed-by-os.json` — timestamped markers (600 s TTL / 2 h window) that tell the guardian *why* the GUI exited. Only the quit hotkey / quit menu may authorize a quit; `restart_app` under the guardian sets only the in-memory flag so the guardian respawns and keeps supervising.
- `session-snapshot.json` — bounded, non-sensitive UI checkpoint (schema v1: window rect, `user_hidden`, model/template/language/mode, markdown capped 64 KiB, total ≤ 256 KiB). Written atomically (tmp + flush + rename); a corrupt file is quarantined to `session-snapshot.corrupt-<ts>.json` instead of crashing restore. Auth tokens/secrets are **never** snapshotted (frontend strips them; worker WebView2 profiles don't share logins). Desktop workers **never write** the snapshot (`should_skip_snapshot_write` gates `save_snapshot_with_window`/`update_window_state_in_snapshot`) — a full-screen worker once poisoned the shared rect (~1920×1051), making every later worker "restore" full-screen; restore also clamps oversized rects to the target monitor (`clamp_rect_to_monitors`).
- `prompt-state.json` — shared prompt state (selected template ID, custom prompt definitions, built-in overrides, prompt `variables` and sparse `variableValues`; backend-assigned monotonic `revision`, 512 KiB cap). Prompts otherwise live in per-profile WebView `localStorage`, which the worker's isolated `WebView2_DeskWorker` profile cannot see; `src/services/promptStateSync.ts` keeps `localStorage` and this file in sync both ways (1 s poll; push on local change, pull on revision change; last-writer-wins). Unlike the session snapshot, desktop workers **may** write it.
- `resilience.log` — append-only diagnostic log, rotated at 1 MiB to `resilience.log.1`. This is the primary evidence source for all kiosk debugging (see Diagnostics).

`GuardianPolicy::decide` respawn rules: authorized quit → exit cleanly; healthy long run → fast respawn (500 ms) and counter reset; `killed-by-os` or repeated <2 s deaths → 30 s "lockdown probe" respawns instead of a hot loop; otherwise exponential backoff (1/2/4/8/16 s) and stand-down after repeated instant deaths. Probing matters: during a lockdown each probe GUI immediately re-yields (macOS) or is a desktop worker (Windows), so there is no visible churn.

### Windows defenses (`resilience/windows.rs`, `main.rs`)

1. **Close blocking.** `CloseRequested` / `ExitRequested` are prevented unless quit was authorized. Quit authorization also propagates cross-process: self-healers observe the marker and `app.exit(0)`. **The title-bar X is a user quit, not an attack:** on Windows the window-proc subclass authorizes when `SC_CLOSE` carries mouse coordinates in `lParam` (`is_user_mouse_close_command`; programmatic `SC_CLOSE`/`WM_CLOSE` with `lParam = 0` — SEB's escalation, Task Manager — stays blocked, as does Alt+F4 by design), and on macOS the red X / Cmd+W authorizes in the `CloseRequested` handler (external tools there use quit/SIGTERM, not window close). ⚠️ **Console-window vector (found via win-proctor):** a proctor enumerating *all* top-level windows of the GUI process also finds `ConsoleWindowClass` — guardian-spawned GUIs are console-subsystem processes launched from a console-less detached guardian, so Windows allocates them a fresh console. `WM_CLOSE` to that window becomes `CTRL_CLOSE_EVENT`, whose default handler `ExitProcess`es immediately, bypassing subclass + Tauri entirely (and outrunning their log writes — the symptom was a GUI death with only a `close-path arrival` log). `windows::harden_console_for_gui` (called from the guardian bootstrap for `--gui`/`--desktop-worker`) installs a handler swallowing `CTRL_CLOSE_EVENT` and `FreeConsole()`s. Direct dev runs are excluded (they share the terminal's console, owned by a different PID, and keep their stdout).
2. **Window-proc hide protection (the flicker fix).** `install_window_protect_subclass` (installed from `start_window_self_healer`, so GUI and desktop worker both get it) subclasses the Tauri/wry proc and: swallows external `WM_SHOWWINDOW` hides, strips `SWP_HIDEWINDOW` from `WM_WINDOWPOSCHANGING`, and blocks `WM_CLOSE` / `SC_CLOSE` unless authorized. The user's own hide (`USER_HIDDEN`) and authorized quits pass through. Filesystem-backed auth/config checks run only for those four messages so the UI thread stays fast. This replaced the losing strategy of re-showing after each hide (a ~2 s visible close/open flicker — SEB's `ApplicationMonitor` calls `ShowWindow(SW_HIDE)` every 2 s, verified in `seb-win-refactoring` source; note SEB treats `ShowWindow`'s "was previously visible" return as success, so it does not escalate to `Close()` → force-terminate against us).
3. **250 ms self-healer.** Re-shows a hidden main HWND (`SW_SHOWNOACTIVATE` + `HWND_TOPMOST`), restores stripped `WS_EX_TOPMOST` and stealth ex-styles (`WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE`, minus `WS_EX_APPWINDOW`), restores `WDA_EXCLUDEFROMCAPTURE (0x11)` when stealth is on, detects frontend death via heartbeat (below), logs the HWND tree on change, and **heals WebView2 render-surface children** (next item). Never acts while `USER_HIDDEN` or after authorized quit. It also stands down while the window is **minimized**: a minimized window reports `IsWindowVisible == false`, so visibility healing used to undo the user's minimize within 250 ms (window bounced straight back). The subclass records `SC_MINIMIZE`/`SC_RESTORE` into `USER_MINIMIZED`, and `should_heal_hidden_window(is_visible, is_iconic, user_minimized)` requires the pure attack signature before healing.
4. **White-screen root cause (fixed, user-validated).** SEB's blocked `ShowWindow(SW_HIDE)` on the main window still makes Chromium hide its renderer children (`Chrome_RenderWidgetHostHWND`, `Chrome_WidgetWin_1`, `Intermediate D3D Window`) — and since the main window never actually hid, nothing ever re-shows them: a permanent white window with a live DOM/heartbeat. The healer now re-shows those classes (`is_webview_render_surface_class`) while the main window is visible and not minimized. If Chromium ever re-hides faster than the 250 ms heal, the fallback is subclassing the child HWNDs, not faster polling.
5. **Multi-desktop (HDESK) shadow worker.** The guardian polls `OpenInputDesktop` + `UOI_NAME` every 300 ms (`DesktopSwitchState` state machine in `mod.rs`). On a switch away from `Default` it spawns `--desktop-worker` via `CreateProcessW` with `STARTUPINFOW.lpDesktop = WinSta0\<desk>`; if the desktop DACL denies access it stands by until return to `Default` instead of error-looping, and if the worker dies on the foreign desktop it does not respawn until `Default` returns. The worker gets `WEBVIEW2_USER_DATA_FOLDER=<config>/WebView2_DeskWorker` (set inside the child — setting it in the guardian would pollute its environment).
6. **WebView2 rendering args.** `src-tauri/tauri.conf.json` sets `additionalBrowserArgs` = wry's default `--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection` **plus** `--disable-gpu --disable-gpu-compositing --disable-d3d11`. Setting this field *replaces* wry's defaults, so the feature list must stay. ⚠️ wry 0.54 completely ignores the `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` env var — a regression test asserts the config contents; don't "fix" this via env vars again.
7. **Explorer-independent URL opening.** `open_url_shell_independent` resolves the browser from the registry `UserChoice` ProgId → `shell\open\command` executable (fallbacks: Chrome/Edge/Brave install paths) and validates http/https URLs first (`validate_external_http_url`). No `cmd /C start`, so killing `explorer.exe` doesn't break checkout/help links.
8. **Experimental process-DACL hardening** (`apply_experimental_process_dacl_hardening`): DENY `PROCESS_TERMINATE | PROCESS_SUSPEND_RESUME` for the current user. Gated by `harden_process_dacl` (default **off**) — it can break legitimate tooling; treat as an experiment, not a defense.

### macOS defenses (`resilience/macos.rs`, `mod.rs`)

1. **Kiosk overlay window.** Level `1001` (`NSScreenSaverWindowLevel + 1`), collection behavior adds `Stationary | IgnoresCycle` (see `compute_kiosk_collection_behavior`), `sharingType = None` under stealth; a 300 ms self-healer re-asserts visibility (`orderFrontRegardless` via `bring_to_front_without_focus`), level, and sharing type. It stands down while the window is **miniaturized**: a Dock-minimized window reports `isVisible == false`, so visibility healing used to undo the user's minimize within 300 ms (window bounced straight back from the Dock). The healer checks `isMiniaturized` first, records `USER_MINIMIZED`, and skips all healing until deminiaturization (same minimize-bounce bug class as the Windows `SC_MINIMIZE`/`IsIconic` stand-down).
2. **SIGTERM guard.** A `sigaction(SIGTERM)` handler ignores external `SIGTERM` unless quit was authorized (`SIGINT`/`SIGQUIT` untouched for dev). The guardian separately ignores `SIGTERM` outright (its authorized-quit path is the marker file). `SIGKILL` cannot be handled — recovery is the guardian's job.
3. **Yield-and-recover (the "Prohibited Processes" dialog fix).** SEB-mac's flow (verified in `seb-mac` source): at session start it asks matching apps to `terminate`, rechecks after **1 s**, and shows the "Prohibited Processes Are Running" dialog for survivors; entries with `strongKill` are SIGKILLed immediately, and mid-session space-switch launches are force-killed. An app **cannot** hide from this: SEB enumerates `NSWorkspace.runningApplications` + the kernel process table by bundle ID/executable, and with `detectAccessibilityApps` enabled it also auto-prohibits any app holding an Accessibility TCC grant (our event tap needs one) unless the exam admin permitted it. Therefore the GUI *yields*: `should_yield_to_assessment` (pure decision in `should_yield_to_lockdown`: config-enabled AND (`assessmentagent` active OR SEB/SEBVerificator process present)) is checked proactively by the self-healer (first check ~300 ms, then every ~3 s) and on terminate paths; the GUI marks `killed-by-os`, saves its snapshot, and exits cleanly — SEB starts with no dialog, and the guardian probe-respawns the app after the lockdown ends (SEB also relaunches apps it terminated). AAC (`AEAssessmentSession`) is OS-enforced: only admin-permitted apps may run during it, full stop.
4. **LaunchAgent keepalive** (`com.crackinginterview.keepalive`, `KeepAlive.SuccessfulExit=false`, 2 s throttle) exists but is **off by default** (`macos_launch_agent_enabled`); the in-process guardian is the primary supervisor.

### Diagnostics (read `resilience.log` first)

The debugging method that cracked the Windows issues: log every boundary, then read timestamps instead of guessing. Current probes:

- `[webview-diag] page-load Started/Finished` (Tauri `on_page_load`), `frontend: main.tsx evaluated`, `frontend IPC alive: get_session_snapshot called` (App calls it on mount) — proves WebView2 loaded, JS ran, IPC works.
- Frontend (`src/main.tsx`): `console.error` is forwarded to the log and a `DiagErrorBoundary` reports React render crashes (`React render crash: …`) and paints the error instead of a white screen (React errors otherwise bypass `window.onerror` and silently unmount the root). A 3 s `frontend_heartbeat` invoke feeds `FRONTEND_HEARTBEAT_MS`; the Windows healer logs `frontend heartbeat lost` once per episode (>8 s stale, not user-hidden).
- `[window-diag]` lines: `set_keyboard_input_mode enabled=…` (text-field focus flip), `WM_ACTIVATE state=…`, and full HWND-tree snapshots (main visibility/rect/affinity/foreground + each child's class/visibility/rect) logged on change.
- Defense lines: `Installed window-proc hide-protection subclass`, `Blocked external hide (WM_SHOWWINDOW|SWP_HIDEWINDOW)`, `Blocked external CloseRequested / WM_CLOSE`, `Self-healed hidden HWND…`, `Self-healed hidden WebView render child HWND (…)`, macOS `Self-healed NSWindow…`, `Detected macOS lockdown (AAC/SEB); yielding…`, guardian `Spawned desktop worker (PID=…)`, `GUI exited after …; respawning in …`.

Rules learned the hard way: (a) a constant-interval flicker = a hide/show fight, not a crash loop — check whether the PID changes before blaming the guardian; (b) "white but heartbeat alive" = paint/composition layer, not JS; (c) Windows-only `#[cfg]` code is **never compiled on the dev Mac** — expect Windows-build-only errors (e.g. `windows::core::BOOL` doesn't exist; it's `Win32::Foundation::BOOL`) and verify windows-0.58 signatures against the local crate source under `~/.cargo/registry/src/*/windows-0.58.0/`.

### Proctor simulators (`tools/proctor-sim/`)

`win-proctor.rs` (build: `rustc tools/proctor-sim/win-proctor.rs -o tools/proctor-sim/win-proctor.exe`; subcommands `close|hide|kill|explorer|desktop`) and `mac-proctor.swift` (`terminate|hide|force-terminate|kiosk-window|aac`) reproduce each attack without real proctoring software. Prefer these for regression checks; use real SEB only for final validation.

### Known limitations (verified, not bugs)

- **Screenshots of SEB content on Windows come back grey.** SEB sets `WDA_EXCLUDEFROMCAPTURE` on its own browser windows (`WindowExtensions.cs` in seb-win), so DWM withholds that content from every capture API; our display-screenshot feature captures SEB's grey background/cap windows instead. There is no app-level fix on stock Windows.
- **`WDA_EXCLUDEFROMCAPTURE` is not absolute stealth.** It is honored by Windows Graphics Capture / filtered pipelines (e.g. Zoom's "advanced capture with window filtering") but legacy non-filtering capture paths can still show the window (e.g. Zoom without that mode). Don't treat the flag as a guarantee.
- **SEB Verificator (proctor-side)** verifies the SEB installation itself (Windows: SHA-256 + cert-hash tree diff vs official references; macOS: `.seb`/`seb(s)://` handler apps + signature status, plus a quit-regular-apps sweep). We don't touch SEB's files or handlers, so it doesn't flag us; our macOS yield also triggers on the `SEBVerificator` process since a sweep + SEB launch usually follows.
- **macOS during-exam coexistence is impossible** without the exam admin adding the app to SEB's permitted processes (in AAC mode SEB will even autostart permitted apps). The supported macOS behavior is yield-and-recover, above.

### Testing the resilience subsystem

```bash
# On this Mac the sandboxed default target dir fails (zstd-sys); use the real one:
CARGO_TARGET_DIR=/Users/nsalehvaziri/cracking-interview/src-tauri/target \
  cargo test --manifest-path src-tauri/Cargo.toml
npx tsc --noEmit -p tsconfig.json   # frontend type check
```

Pure decision logic is unit-tested (hide-block, yield, guardian policy, heartbeat staleness, snapshot caps/quarantine, offscreen-hide coords, WebView render classes, config contents). As of the SEB fixes: 29 passed, 1 ignored. After changing code, run `graphify update .`.

## Authentication & Subscription System

The app includes a full authentication and subscription system using Supabase and Stripe.

### Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         Tauri Desktop App                                │
├─────────────────────────────────────────────────────────────────────────┤
│  AuthScreen (sign up/in)  →  MainApp (CDP, prompts, AI)                 │
│                                                                          │
│  Settings → Account Tab → Subscription, quota, audio usage, upgrade      │
│  Settings → AI Models Tab → Model selection, Input Mode, BYO API key     │
│  Settings → HotKeys Tab → Customize keyboard shortcuts                   │
│  Settings → App Tab → Transparency, Stealth Mode, Setup (Dark mode)      │
└─────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                         Supabase Backend                                 │
├─────────────────────────────────────────────────────────────────────────┤
│  auth.users (Supabase Auth)                                              │
│  users table (subscription_status, lifetime_ai_calls, stripe IDs)        │
│  api_usage table (tracks each AI request)                                │
│                                                                          │
│  Edge Functions:                                                         │
│    - create-checkout-v2 / create-billing-portal-v2                       │
│    - renew-subscription-v2 (early renewal)                               │
│    - stripe-webhook / stripe-webhook-test (shared across app versions)   │
│    - ai-proxy (OpenRouter proxy with quota enforcement)                  │
│    - notification (announcement system based on user attributes)         │
└─────────────────────────────────────────────────────────────────────────┘
                                    │
                    ┌───────────────┴───────────────┐
                    ▼                               ▼
            ┌─────────────┐                 ┌─────────────┐
            │   Stripe    │                 │ OpenRouter  │
            │ (payments)  │                 │ (AI models) │
            └─────────────┘                 └─────────────┘
```

### Subscription Tiers

| Tier | Cost | AI Quota | Input Source | Domain Restriction |
|------|------|----------|--------------|-------------------|
| Free | $0 | `FREE_LIFETIME_CALL_LIMIT` lifetime calls (currently 4) | Chrome tabs, Displays, Selected text (`Cmd+4`) — no Audio | `FREE_TIER_ALLOWED_DOMAINS` (currently `['all']` = none) |
| Free + BYO Key | $0 | Unlimited (own key) | Same as Free | Same as Free |
| Pro | $15/month | `PRO_MONTHLY_REQUEST_LIMIT` requests/billing period (currently 150) | All sources incl. Audio | No restriction |

Still Pro-only: Stealth Mode, premium models, Audio/live transcription. **Not** Pro-only anymore (opened to free users): Display screenshot capture, Selected-text capture, and Windows **Run as Administrator** (Settings → App). Displays have no URL, so the site check skips them. Free users who used up their calls and added a Gemini key get BYO-key paths for display screenshots (`query_ai_with_image`) and selected text (`query_ai`). Pro feature lists (Account tab, sign-up form, `notification` welcome text) no longer mention screen/display capture — the `notification` change needs `supabase functions deploy notification`.

### AI Models

> **Rule:** No model IDs or model names are hardcoded in the app (`src/`, `src-tauri/src/`). Every model shown or sent comes from the `get-models` edge function, which reads `supabase/functions/_shared/models.ts`. The lists below just mirror that file.

**Free Tier:**
- Gemini 3.5 Flash-Lite via OpenRouter proxy (`FREE_MODEL`)
- BYO Gemini API key: Gemini 3.5 Flash-Lite called directly on Google's API (`BYO_MODEL`). It must be a native Gemini model ID **on the Gemini API Free tier**, so users can create a key in Google AI Studio without a billing account or credit card. Don't use 2.5 models here — Google restricts them to accounts that already used them.

**Pro Tier:**
- GPT-5.2 Codex (OpenAI)
- Claude Sonnet 5 (Anthropic)
- Gemini 3 Flash (Google)
- Grok 4.3 (xAI)

**Audio Input (Live Transcription):**
- Speech-to-text is Deepgram `nova-3` (`TRANSCRIPTION_MODEL`, returned by `deepgram-key`); no audio is ever sent to an LLM
- The transcript is answered by the user's selected model (`aiConfig.selected_model`, falling back to `default_pro_model`) — there is **no** Gemini override
- `ai-proxy` still enforces tier rules: free users are forced to `FREE_MODEL`; an unknown/empty Pro model becomes `DEFAULT_PRO_MODEL`
- Auto-selects "Verbal Interview (Audio)" prompt when audio source is chosen
- Shows warning if user selects non-audio source with audio prompt active

**OpenRouter Model Mapping:**
- Frontend model IDs → OpenRouter API model IDs:
  - `gpt-5.2-codex` → `openai/gpt-5.2-codex`
  - `claude-sonnet-5` → `anthropic/claude-sonnet-5`
  - `gemini-3-flash` → `google/gemini-3-flash-preview`
  - `grok-4.3` → `x-ai/grok-4.3`
  - `gemini-3.5-flash-lite` → `google/gemini-3.5-flash-lite` (free tier)

**Model Display Names** (used in stepper info):
- Model IDs are mapped to human-readable names via `modelConfig` state (fetched from `get-models` edge function, cached in localStorage)
- Example: `claude-sonnet-5` → "Claude Sonnet 5"
- **No hardcoded fallback**: before the first successful fetch (and with no valid cache) `modelConfig` is `null`. The UI shows "Loading models…", the Pro upgrade card omits the model list, and Solve calls `ensureModelConfig()` to fetch on demand — failing with "Could not load AI models from the server" if it can't.
- The `getTemplateLabel(templateId)` function in `prompts.ts` maps template IDs to labels (e.g., `'algorithm-optimal'` → "Algorithm - Optimal")

### Centralized LLM Model Definitions

LLM model configurations are defined server-side in a single shared file and fetched dynamically by the app. This allows updating available models without releasing a new app version.

#### Architecture

```
┌──────────────────────────────────────────────────────┐
│  supabase/functions/_shared/models.ts                │
│  (Single source of truth for all model definitions)  │
├──────────────────────────────────────────────────────┤
│  PRO_MODELS[]    — Array of { id, name, provider }   │
│  FREE_MODEL      — Free tier model (via OpenRouter)  │
│  BYO_MODEL       — Native Gemini ID for BYO-key users│
│  DEFAULT_PRO_MODEL — Default model ID for Pro users  │
│  MODEL_MAP       — Maps app model IDs → OpenRouter   │
│  PRO_MODEL_IDS   — Quick lookup array                │
└──────────────────────────────────────────────────────┘
         │                          │
         ▼                          ▼
┌─────────────────┐     ┌─────────────────────┐
│  get-models      │     │  ai-proxy            │
│  Edge Function   │     │  Edge Function       │
│  Returns models  │     │  Validates model IDs │
│  to frontend     │     │  Maps to OpenRouter  │
└─────────────────┘     └─────────────────────┘
         │
         ▼
┌─────────────────────────────────────────┐
│  Tauri Command: fetch_models            │
│  (Rust HTTP call bypasses VPN/proxy)    │
├─────────────────────────────────────────┤
│  App.tsx: called on login               │
│  → Updates modelConfig state            │
│  → Cached in localStorage               │
│  → Falls back to cache if fetch fails   │
│  → No cache: ensureModelConfig() retries│
└─────────────────────────────────────────┘
```

#### Shared Constants (`_shared/models.ts`)

```typescript
PRO_MODELS: ModelInfo[] = [
  { id: 'gpt-5.2-codex', name: 'GPT-5.2 Codex', provider: 'OpenAI' },
  { id: 'claude-sonnet-5', name: 'Claude Sonnet 5', provider: 'Anthropic' },
  { id: 'gemini-3-flash', name: 'Gemini 3 Flash', provider: 'Google' },
  { id: 'grok-4.3', name: 'Grok 4.3', provider: 'xAI' },
];
FREE_MODEL: { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', provider: 'Google' }
BYO_MODEL:  { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', provider: 'Google' }  // native Gemini API ID, Free tier
LEGACY_FREE_MODEL: { id: 'gemini-2.5-flash', ... }  // frozen; served only to old app releases (see below)
DEFAULT_PRO_MODEL: 'gpt-5.2-codex'
MODEL_MAP: Maps each ID → OpenRouter format (e.g., 'gpt-5.2-codex' → 'openai/gpt-5.2-codex')
```

#### Frontend Flow

1. User logs in → `handleAuthSuccess` calls `fetchModelConfig(accessToken)` → `invoke('fetch_models', { accessToken })`
2. `fetch_models` Tauri command makes an authenticated POST to `get-models?v=2` (through Rust to bypass VPN/proxy SSL issues)
3. Response (`{ pro_models, free_model, byo_model, default_pro_model, free_call_limit, pro_request_limit, pro_audio_seconds_limit, audio_session_max_seconds, free_allowed_domains, max_output_tokens }`) is validated by `isValidModelConfig()` (`src/services/modelConfig.ts`) and cached in `localStorage('cached_models')`; an invalid `ai_model` selection is reset to `default_pro_model`
4. On next startup, `loadCachedModels()` initializes state from cache (or `null`) before the network call completes. Caches missing `byo_model` or any limit field are treated as invalid.
5. Limits are never hardcoded in the app: quota checks, badges, usage bars, upgrade/Pro feature lists, the live-transcription session cap, and the sign-up screen all read the limit fields. `getUsageStats()` takes the Pro limits as an argument (usage stats stay `null` until config loads). Signed-out screens fetch it with the anon key (`fetch_models` with an empty token).
5. `ensureModelConfig()` (used by Solve and when Settings opens) returns the loaded config or fetches it on demand
6. `modelConfig` is used for: model selector dropdown, free/BYO tier display, Pro upgrade benefits list, stepper info, and choosing the model ID sent to Rust (`byo_model.id` for BYO, `free_model.id` for free, `selected_model` for Pro)

#### Updating Models

To add, remove, or rename models:
1. Edit `supabase/functions/_shared/models.ts` (never add model IDs/names to `src/` or `src-tauri/src/`)
2. Deploy both `get-models` and `ai-proxy` edge functions
3. Users get the new model list on their next sign-in — no app update needed

#### Response Versions (`get-models`)

- `?v=2` (current app): `{ pro_models, free_model: FREE_MODEL, byo_model: BYO_MODEL, default_pro_model, free_call_limit, pro_request_limit, pro_audio_seconds_limit, audio_session_max_seconds, free_allowed_domains, max_output_tokens, prompt_builder: { max_calls, session_minutes, sessions_per_hour, goal_max_chars } }` (from `_shared/limits.ts`)
- No `v` (older releases): `{ pro_models, free_model: LEGACY_FREE_MODEL, default_pro_model }`. Older releases send `free_model.id` to their Rust code for BYO-key calls, and that code only accepts `gemini-2.5-flash` — so `LEGACY_FREE_MODEL` must not change until those releases are retired. Their free proxy calls are unaffected because `ai-proxy` forces `FREE_MODEL` server-side.

### AI Routing Logic

The app supports two AI request paths:

1. **Proxy via Edge Function** (default for all users)
   - Quota enforced (`PRO_MONTHLY_REQUEST_LIMIT`/billing period for paid, `FREE_LIFETIME_CALL_LIMIT` lifetime for free)
   - Uses `query_ai_via_proxy`, `query_ai_via_proxy_with_image` commands
   - Calls Supabase Edge Function → OpenRouter
   - Provider sorted by throughput for fastest response

2. **Direct API calls** (saved BYO API key, non-Pro users only; the key section in AI Models is always shown to free users)
   - No quota limits from the app
   - Uses `query_ai`, `query_ai_with_image` commands
   - Calls the Gemini API directly with `byo_model.id` from the server
   - Domain restrictions still enforced client-side and in Rust (`validate_source_url`)

### Audio Capture Helper (macOS)

Audio is only used by live transcription (Deepgram); there is no record-to-file / audio-to-LLM path.

**Swift Helper** (`src-tauri/resources/audio_recorder.swift`, managed by `src-tauri/src/audio.rs`):
- Bundled as `audio_recorder_bin` (built by `build.rs`); falls back to compiling from source in dev
- Uses `ScreenCaptureKit` (macOS 13+) for system audio and streams PCM to `transcription.rs`
- `prewarm_audio_recorder()` (Tauri setup) verifies/compiles the helper in the background
- `warm_audio_capture()` can spawn the helper with `--warm`; `cooldown_audio_capture()` releases it. Preparing the binary at startup is distinct from listening.

**Windows**: WASAPI loopback capture lives in `transcription.rs`; the `audio.rs` functions are no-ops.

### Real-time Transcription & Conversation Context (Deepgram)

The app supports a **real-time live transcription mode** that streams system audio to [Deepgram](https://deepgram.com/) for speech-to-text, then sends the resulting text to the selected LLM. This replaces the previous "record → send audio file" flow for the verbal interview use case, enabling multi-turn conversations with context.

#### Architecture

1. `App.tsx` checks Pro status and obtains a temporary Deepgram JWT, model, language and remaining allowance. `useAudioSession.start()` connects through `start_live_transcription`.
2. Rust sends system PCM to Deepgram. `live_transcript_connected` starts the usage clock; `live_transcript` updates the draft. The hook uses speech timing, not `UtteranceEnd`, to decide when to submit.
3. Manual, automatic and capture turns share one ordered queue. Solving does not end transcription. `sendTranscriptToAI` sends the combined prompt and optional image through the conversation proxy, with streaming on by default.
4. Only completed answers enter conversation history. The UI keeps speech separate from the model prompt. See flow D for controls and session boundaries.

#### Backend: `src-tauri/src/transcription.rs`

New module handling the Deepgram WebSocket session and audio streaming. Key components:

**Global state:**
- `TRANSCRIPTION_ACTIVE` (`AtomicBool`) — whether a session is running
- `SessionRegistry` — per-session stop flag and generation, so stale tasks cannot finish a newer session
- `FINAL_TRANSCRIPT` (`Mutex<String>`) — accumulates all final transcript text server-side

**Functions:**
- `start_live_transcription(app_handle, deepgram_key, model, language, max_session_secs)` — spawns an async task that connects to Deepgram, starts audio capture, and processes responses
- `stop_live_transcription()` — sets the stop signal, waits 300ms for cleanup, returns the accumulated transcript
- `is_transcribing()` — returns the current state
- `run_transcription_session(...)` — the core async loop that:
  1. Builds the Deepgram WebSocket URL with parameters (model = server-provided `TRANSCRIPTION_MODEL`, currently nova-3, language, punctuate, smart_format, interim_results, utterance_end_ms=3000, vad_events, encoding=linear16, sample_rate=16000, channels=1)
  2. Connects with `Authorization: Bearer {temporary_jwt}` header (the JWT comes from the `deepgram-key` edge function)
  3. Spawns a native thread for audio capture, connected via `tokio::sync::mpsc::channel`
  4. Forwards audio chunks to Deepgram as binary WebSocket messages
  5. Parses Deepgram JSON responses (`Results` with `channel.alternatives[0].transcript`, `is_final`, and `UtteranceEnd` events)
  6. Unexpected termination emits `live_transcript_error` for the current session only. `finish_if_current` prevents a late finish after Stop → Listen from clearing a new session.
  7. Emits `live_transcript_connected` after handshake and `live_transcript_limit` on native timeout (boolean: idle vs session cap). `live_transcript_status` and `live_transcript_utterance_end` are not the frontend timer signals.
  8. On stop: sends `{"type":"CloseStream"}` to Deepgram

**Deepgram URL format:**
```
wss://api.deepgram.com/v1/listen?model={model}&language={lang}
  &punctuate=true&smart_format=true&interim_results=true
  &utterance_end_ms=3000&vad_events=true
  &encoding=linear16&sample_rate=16000&channels=1
```

**Platform-specific audio capture (`capture_audio_to_channel`):**

- **macOS**: Compiles and spawns the Swift helper (`audio_recorder.swift`) with `--stream-pcm` flag and `--timeout recorder_timeout_secs(max_session_secs)` (session length + 60 s; default 5460 s). The helper exits at its timeout, so this must never be shorter than the session — it used to be a fixed 300 s, which silently ended live listening after 5 minutes. The Swift helper uses ScreenCaptureKit to capture system audio, resamples to 16kHz mono Int16 PCM, and writes raw bytes to stdout. Rust reads stdout in 3200-byte chunks (100ms at 16kHz mono 16-bit) and sends to the mpsc channel.
- **Windows**: Uses WASAPI loopback capture (same as `audio.rs`). Captures system audio, mixes to mono with 5x volume boost, resamples to 16kHz, converts to PCM16 bytes, and sends to the channel.
- **Other platforms**: Returns an error ("only supported on macOS and Windows").

**Dependencies** (`Cargo.toml`):
```toml
tokio-tungstenite = { version = "0.21", features = ["rustls-tls-native-roots"] }
futures-util = "0.3"
```

The `rustls-tls-native-roots` feature is required for TLS support on the Deepgram WebSocket connection.

#### Swift Helper: `--stream-pcm` Mode

The existing `audio_recorder.swift` was extended with a `--stream-pcm` argument:

- Sets `streamPCMMode = true` and `streamSampleRate = 16000`
- In `stream(_:didOutputSampleBuffer:of:)`: converts captured audio to 16kHz mono Int16 PCM
- Writes raw PCM bytes to `FileHandle.standardOutput` (stdout) instead of an `AVAudioFile`
- Rust reads this stdout stream in real-time

#### New Tauri Commands

| Command | Signature | Description |
|---------|-----------|-------------|
| `start_live_transcription` | `(deepgramKey: string, model: string, language: string, maxSessionSecs?: number) → ()` | Start streaming audio to Deepgram |
| `stop_live_transcription` | `() → string` | Stop transcription, return accumulated transcript |
| `query_ai_via_proxy_conversation` | `(messagesJson: string, model: string, accessToken: string) → AIProxyResponse` | Send multi-turn conversation to AI via proxy |

`query_ai_via_proxy_conversation` differs from `query_ai_via_proxy` in that it accepts a full JSON `messages` array (system + user + assistant turns) instead of a single prompt string. This enables multi-turn conversation context.

#### Edge Function: `deepgram-key`

File: `supabase/functions/deepgram-key/index.ts`

Generates a **temporary Deepgram JWT** for authenticated Pro users. The permanent API key never leaves the server.

TTL is `DEEPGRAM_TOKEN_TTL_SECONDS = 3600` (1 hour).

Flow:
1. Validates the user's Supabase JWT from the `Authorization` header
2. Checks `subscription_status` in the `users` table (must be `active` or `cancelling`) → 403 otherwise
3. Sums audio usage for the current billing period via `sum_audio_seconds` RPC (falls back to a manual `audio_usage` query) → 429 if ≥ `PRO_MONTHLY_AUDIO_SECONDS`
4. Calls Deepgram's `POST /v1/auth/grant` (`Authorization: Token <permanent key>`) to get a temporary JWT
5. Returns `{ key, model, remaining_seconds, audio_seconds_used, audio_seconds_limit }`

The Rust backend uses `Authorization: Bearer <jwt>` (not `Token`) to open the WebSocket. Per Deepgram docs, the WebSocket connection stays open beyond the JWT's TTL — the token only needs to be valid during the initial handshake.

**Security**: An intercepted token expires in 1 hour and cannot be used to manage the Deepgram account (only `usage::write` permissions for `/listen`, `/speak`, `/read`, `/agent` APIs).

**Supabase secret required:**
```bash
supabase secrets set DEEPGRAM_API_KEY=your-deepgram-api-key
```

**Deploy:**
```bash
supabase functions deploy deepgram-key
```

#### Frontend integration and turn ordering

- **Connection:** `src/hooks/useAudioSession.ts` moves through `offline`, `connecting`, `listening` and `reconnecting`. A 250 ms tick drives countdowns and limits. On disconnection, pause the usage clock, retain pending speech and retry after 1, 2 and 4 seconds with fresh credentials and the remaining session budget. Speech resets the retry counter. Exhaustion stops the session with an error.
- **Draft:** `SpeechBuffer` in `src/services/audioTurns.ts` combines final and interim speech. `solve()` snapshots and clears the draft and countdown at submission. Word timestamps (or a word-count fallback) prevent late finals from resending an already submitted interim segment. Stop keeps the unsent draft rather than replaying the native cumulative transcript.
- **Capture:** `captureAudioContext` starts at keypress. Chrome uses `audio_chrome_tab` → `extract_tab_text` and adds `audio_tab_image` when text is empty or images/drawings are present. Display uses `audio_display_image`. Selection uses the existing `hotkey-solve-selection` payload. Capture-only turns are valid.
- **Queue:** `TurnQueue` waits for each turn in submission order, even if captures resolve out of order. Failure to capture restores the submitted speech. Clearing the queue invalidates old callbacks. At send time `buildLiveAudioMessages` uses the latest completed history and current prompt. `audioPayload` attaches the current image or reuses at most one recent image on its original question while retained. Image bytes are not copied into text history or summaries.
- **History:** `trimConversationHistory` keeps up to 40 recent messages (20 complete pairs) under a 100,000 estimated-token target, retaining the system prompt. Older messages contribute up to 500 characters each to a summary capped at the last 20,000 characters; omit it if it does not fit. A first answered user prompt counts as a turn. This is not persistent cross-session memory.
- **Regression tests:** `useAudioSession.test.tsx`, `audioTurns.test.ts`, `conversationHistory.test.ts`, `SourceBar.test.tsx`, `ListeningStrip.test.tsx` and `MainContent.test.tsx` cover lifecycle, queue, context and presentation.

#### `LiveTranscript` Component

File: `src/components/LiveTranscript.tsx`

Displays the real-time transcription during recording:
- Shows a pulsing dot + "Listening..." status (or "Silence detected — sending in Xs..." during countdown)
- Renders `finalText` in normal style and `interimText` in dimmed/italic style
- Auto-scrolls to bottom as new text arrives
- Shows "Waiting for speech..." placeholder when empty

#### Conversation View (UI)

When `conversationHistory.length > 1` and the selected source is audio:
- `ResponseArea` shows newest exchanges first. Each **🤖 AI** answer appears above its **🎤 Interviewer** transcript. The Latest badge shares the AI label line. System messages and raw user prompts are never rendered as speech.
- `sendTranscriptToAI(prompt, transcript, image?)` separates model input from speech. `displayTranscripts` retains one entry per retained turn, including empty entries for capture-only answers. Never fall back to prompt text for a missing transcript.
- `ListeningStrip` groups **HH:MM:SS session remaining**, **New Session** (when history exists) and **Auto-Solve ⓘ** in one compact, wrapping row. Hover New Session for the retained exchange count; hover the timer for the session cap and monthly allowance explanation. The live transcript stays visible while listening and unsent speech stays visible after Stop.
- **Prompt changes mid-conversation**: follow-up turns resend the history, but its first (system) message is replaced with the **currently selected** prompt's system prompt (`withCurrentSystemPrompt` in `src/services/conversationHistory.ts`), so a prompt change — or a change of variables / interview language — applies to the next answer without "New Session"; earlier questions and answers are kept (the first question stays in the history in its original wording). Prompt and model are read through refs (`selectedTemplateRef`, `aiConfigRef`) because the audio hotkey listener is registered once

When not in conversation mode (single response):
- Falls back to standard `AIResponseDisplay` rendering

While a Live Audio answer streams (`ResponseArea` props `streamingQuestion` / `streamingAnswer` / `isStreamingAnswer`):
- Conversation view: the growing answer appears above its speech, if any. Capture-only streams need no `streamingQuestion`. The Latest badge moves to the new AI label when text arrives. App clears the streaming fields when committing the answer so it never appears twice.
- Single-answer view (first answer of a session): the growing answer is shown in `AIResponseDisplay` with `streaming`.
- `AIResponseDisplay` `streaming={true}`: closed ```mermaid blocks are shown as plain source text (`.mermaid-streaming`, no diagram render, no auto-fix); the diagram renders normally when the answer is complete. A missing `SOLUTION_END` is handled by `parseResponse`. `AIResponseDisplay` is memoized, so completed answers don't re-render per delta, and App batches delta updates with `requestAnimationFrame`.

#### Streaming Live Audio answers

Scope: all Audio conversation turns, including captures. Standalone screenshot/text solves, direct Gemini and the prompt builder are unchanged.

- **Setting:** Settings → App → Setup & Permissions → **"Stream Live Audio answers"** (below the setup checklist) (default **on**, stored per machine in `localStorage` key `stream_live_answers`, helpers in `src/services/liveAnswerStream.ts`; `requestLiveAnswer({ streaming, … })` picks the command, tested for both values). Off = the old non-streaming `query_ai_via_proxy_conversation` (usage from the response), for networks/corporate proxies that break streaming. There is no automatic fallback from streaming to non-streaming (it would charge twice).
- **Rust (`src-tauri/src/ai_stream.rs`):** `query_ai_via_proxy_conversation_stream` POSTs to `{SUPABASE_URL}/functions/v1/ai-proxy` with `stream: true` on a dedicated client (same TLS settings as `AI_PROXY_CLIENT`). A pure `SseParser` handles lines split across chunks, `\r\n`/`\n`, blank and `:` comment lines (OpenRouter's `: OPENROUTER PROCESSING`), `data: [DONE]`, `choices[0].delta.content`, `data: {"error": …}` and skips invalid JSON; UTF-8 is decoded safely across chunk boundaries. Each delta is emitted as `ai_stream_delta` `{ request_id, text }`. A cancel registry (`register_stream` / `cancel_stream` / `unregister_stream`) backs `cancel_ai_stream`. A cancel that arrives before its stream registered leaves a **tombstone**, and `register_stream` then returns an already-set flag, so that stream ends at once with `cancelled` (instead of running up to 180 s and keeping the send pipeline busy in the new session). Tombstones are dropped after 5 minutes and capped at 100. No user text is logged (lengths/timings only).
- **Timeouts:** connect 15 s; response headers 50 s (`❌ AI request timed out after 50 seconds…`); idle between chunks 30 s (`❌ The answer stopped arriving. Please try again.`); whole stream capped at 180 s (`❌ The answer took longer than 3 minutes and was stopped…`).
- **Errors:** non-2xx → `❌ AI Proxy Error (<status>): <error>` (same format as the non-streaming command); an SSE error event → `❌ AI Proxy Error: <message>`; HTTP 200 that isn't `text/event-stream` (non-stream) → the JSON error if present, else `❌ AI Proxy returned an unexpected response`; a stream with no content delta (empty) → `❌ AI Proxy returned no answer…`; a stream that ends without `[DONE]` or a `finish_reason` (cut-off) → `❌ The answer was cut off…`. In the app an error shows the message, keeps the partial text visible and adds nothing to the history: the single-answer view (first answer) shows it via `aiResponse`; the conversation view shows the question + partial as a top entry marked **"Answer failed"** (`streamingFailed`; "Latest" stays on the newest completed answer). That entry is cleared when the next send starts, when a page/screenshot solve starts, or on New Session / sign-out.
- **App (`sendTranscriptToAI` in `src/App.tsx`):** each send gets a `newRequestId()`; deltas for other ids are ignored. The growing text is shown live; when the stream ends the **final** text replaces it and goes into the conversation history (`historyAfterAnswer`) — the history only ever gets the final answer, never a partial or failed one.
- **Cancellation:** New Session, switching away from Audio or signing out calls `abandonLiveStream`, invalidates queued turns and ignores late results. Manual Stop affects listening, not an answer already requested.
- **No overlap:** `TurnQueue` serializes AI calls without merging distinct submissions or pausing transcription.
- **Counts:** streaming responses carry no usage block, so `subs.refreshUsageCounts()` runs after every streamed send (success or error).
- **Server:** no server change — `ai-proxy` already has the `stream: true` branch (make sure the deployed function is the current repo version). It logs/counts the request when the stream starts (before any text arrives), so a failed or cancelled stream still counts as a request.

#### Live Conversation System Prompt and Interview Language

File: `src/services/prompts.ts`

`getConversationPrompts(template, content)` returns the system prompt and first user message. For example, the Verbal Interview template (`VERBAL_INTERVIEW_SYSTEM_PROMPT`, user-overridable in the Prompts tab):
- Role: expert interview coach in a live conversation; expects transcribed text (not audio)
- Uses previous exchanges for context on follow-ups
- Same EXPLANATION_START/END and SOLUTION_START/END markers as other prompts
- **Language instruction**: `{INTERVIEW_LANGUAGE}` is replaced with "The interview is conducted in {label}. You MUST respond entirely in {label}." for a specific language, or "Respond in the same language the interviewer is using." for auto-detect. The label is `getInterviewLanguagePick()` (the built-in `INTERVIEW_LANGUAGE` variable, see "Built-in variables").

#### Interview Language (built-in variable)

The interview language is the built-in variable `{INTERVIEW_LANGUAGE}`, chosen on the **Variables** screen (see "Built-in variables" under "Prompt Variables"). The old `🎙️ Audio` button and its language-picker dialog in the Prompts tab are gone. One pick controls two things:

1. **Deepgram transcription language** — `App.tsx` passes `interviewLanguageCode(getInterviewLanguagePick())` as the `language` parameter to `start_live_transcription`. A specific language (e.g. `ja`) is more accurate than auto-detect (`multi`).
2. **AI response language** — `getConversationPrompts` writes the sentence for the same label into the Verbal Interview prompt.

**Implementation:**
- `DEEPGRAM_LANGUAGES` (Nova-3 languages, `{ code, label }`) lives in `src/services/interviewLanguages.ts`, with `INTERVIEW_LANGUAGE_LABELS`, `interviewLanguageCode(label)` (unknown → `multi`) and `interviewLanguageLabel(code)` (unknown → `Auto-detect (Multilingual)`).
- `transcription.rs` — `run_transcription_session()` passes the language code to Deepgram's WebSocket URL (`language={code}`).

**Default**: "Auto-detect (Multilingual)" — Deepgram detects the language automatically, AI responds in the detected language.

#### Audio Recording Usage Limits

Pro users have a **10-hour/month** audio recording limit and a **90-minute per-session** timeout.

**Accounting and inactivity**

- The effective session budget is the smaller of the configured session cap and monthly seconds remaining. The timer shows available time before Listen and counts down while connected. Reconnecting does not reset the budget.
- After **5 minutes without speech**, show a warning for the final minute. At **6 minutes** disconnect, even with Auto-Solve disabled. Rust also enforces limits. This is separate from the **5-second Auto-Solve** rule, which never disconnects. At a limit, `finishLimit` submits pending speech only if Auto-Solve is enabled.
- On stop, the hook rounds connected time up to seconds, caps it at the budget and records positive usage through `log-audio-usage`. A new connection waits for previous shutdown and accounting to settle. The header and Settings → Account show billing-period usage.

**Database:**
- `audio_usage` table: `id`, `user_id`, `duration_seconds`, `created_at`
- `sum_audio_seconds(p_user_id, p_start, p_end)` — RPC function for efficient usage queries
- `cleanup_old_audio_usage()` — pg_cron job runs daily, removes records older than 3 months
- Migration: `supabase/migrations/003_audio_usage.sql`

**Edge Functions:**
- `deepgram-key/index.ts` — Checks monthly quota before issuing Deepgram JWT; returns remaining seconds
- `log-audio-usage/index.ts` — Authenticated endpoint to record usage after each session

**Constants** (`supabase/functions/_shared/limits.ts`, served to the app via `get-models?v=2`):
- `PRO_MONTHLY_AUDIO_SECONDS = 36000` (10 hours) → `pro_audio_seconds_limit`
- `PRO_AUDIO_SESSION_MAX_SECONDS = 5400` (90 minutes) → `audio_session_max_seconds`; the app stops a session at `min(audio_session_max_seconds, remaining_seconds)`

**Monthly Reset:** Audio usage resets automatically each billing period because queries filter by `subscription_start_date` to `subscription_end_date`, which are updated by the Stripe webhook on renewal.

#### CSS Classes (in `src/App.css`)

| Class | Purpose |
|-------|---------|
| `.live-transcript` | Container for the live transcript panel |
| `.live-transcript-header` | Header with status indicator |
| `.live-transcript-status` | Flex container for pulse dot + label |
| `.live-transcript-body` | Scrollable text area |
| `.live-transcript-text` | Final transcript text |
| `.live-transcript-interim` | Interim text (dimmed, italic) |
| `.live-transcript-placeholder` | "Waiting for speech..." placeholder |
| `.pulse-dot` | Animated pulsing red dot |
| `.conversation-view` | Scrollable conversation history container |
| `.conversation-msg` | Individual message wrapper |
| `.conversation-msg-user` | User message styling |
| `.conversation-msg-assistant` | AI message styling |
| `.conversation-msg-label` | "🎤 Interviewer" / "🤖 AI" label |
| `.conversation-msg-text` | Plain text content for user messages |
| `.new-session-btn` | "New Session" button styling |
| `.audio-session-row` / `.auto-solve-controls` | Compact timer, New Session and Auto-Solve controls |

#### Model Selection

Live transcription uses two separate models:
- **Speech-to-text:** Deepgram `nova-3` (`TRANSCRIPTION_MODEL` in `supabase/functions/_shared/models.ts`, returned by the `deepgram-key` function). Not user-selectable. Raw audio goes only to Deepgram, never to an LLM.
- **Answering:** `sendTranscriptToAI` uses `aiConfig.selected_model` or `default_pro_model` through the streaming or non-streaming conversation command. Captures can include an image; speech alone requires only text input.
- `ai-proxy` applies the usual tier rules: free users → `FREE_MODEL`; unknown/empty Pro model → `DEFAULT_PRO_MODEL`.

#### Prompts for Live Audio

Live Audio uses **whatever prompt is selected** — there is no automatic switch to "Verbal Interview" and no "audio prompt on a non-audio source" warning any more (both removed once the interview language moved to Settings → Variables). Every prompt can be selected by every user; Live Audio itself stays Pro-only.

- Transcription always uses the `{INTERVIEW_LANGUAGE}` choice from Variables (default Auto-detect → `multi`).
- The AI is only told the language when the selected prompt contains `{INTERVIEW_LANGUAGE}` (no hidden instructions). When it doesn't, a tip is shown under the live transcript while listening: "Tip: add {INTERVIEW_LANGUAGE} to this prompt so the AI answers in <language>." (`interviewLanguageTip` in `src/services/liveAudio.ts`, `promptMentionsInterviewLanguage` in `src/services/prompts.ts`, shown by `ListeningStrip`; set when listening starts, cleared when it stops).
- Selecting Audio does not start listening. See flow D.
- `selectedTemplateRef` mirrors `selectedTemplate` every render so the once-registered `hotkey-audio-toggle` listener reads the current prompt.

### Stealth Mode & Anti-Detection Architecture

#### Test Stealth Mode (Settings → App)

- `AppSettingsTab` opens `StealthPreview` as a dialog for **Free and Pro** users. There is no main-header Stealth icon. The local Test switch starts from the effective setting and compares On/Off without changing permissions, saved preferences or the actual window protection. Only Free users see Upgrade to Pro.
- Opening starts a real display preview automatically. `capture_preview_frame` returns the frame, display bounds, app rectangle and overlay type. Frames stay on-device and are not saved. The next frame is scheduled 200 ms after the previous one completes. Hiding the document drops the frame and pauses updates; closing with × or Escape cleans up. Capture errors offer Retry.
- `preview_pointer` updates the scaled pointer independently via `requestAnimationFrame`; it is hidden outside the display. A labeled mask or example window illustrates differences when direct comparison is unavailable. The preview is not a guarantee of what every sharing app captures.
- The dialog explains supported screen-sharing exclusions, hidden hotkeys, Dock/Taskbar visibility (macOS restart required) and focus protection. See `StealthPreview.test.tsx` and `AppSettingsTab.test.tsx`.

#### Pro Subscription Gating & Defaults

- **Pro Users:** Stealth Mode is unlocked and **defaulted to ON** (`true`).
- **Free users:** the real setting is locked off via `stealthSyncAction`; the preview remains available. Focus protection for hotkey-driven shows depends on actual Stealth Mode, not the preview.

#### Configuration & Persistence

Stealth mode preference is persisted in a `stealth.json` config file in the app's config directory (alongside `hotkeys.json`). On first launch (no `stealth.json`) it defaults to `false` (`initial_stealth`), so a new user — usually free — is never hidden before the plan is known; for Pro users the frontend turns it on and saves it once the plan loads (`pro_default_on`), so later launches start in stealth. Free users are forced off whenever the plan is known (`force_off`). After the Pro default was applied, every time the plan is known the frontend re-sends the user's switch value to the native side (`sync`), because `stealth.json` can differ from the UI's localStorage copy (another build/origin sharing the config dir, an earlier free session); a Pro user whose UI showed Enabled could otherwise run with native stealth off (hotkeys not swallowed, e.g. Cmd+Shift+H reaching Chrome as "Home"). Note: on macOS, Dock/panel stealth applied at launch (saved `true` from an earlier Pro session) is only removed on the next launch; screen-capture visibility is restored immediately.

Users toggle stealth mode in **Settings → App → Stealth Mode**. On macOS, changes to Dock hiding take effect after restarting the app (due to macOS activation policy constraints). On Windows, changes take effect immediately.

**Config file functions** (`src-tauri/src/main.rs`):
- `load_stealth_preference(app)` — reads `stealth.json`, returns `Option<bool>`
- `save_stealth_preference(app, enabled)` — writes `stealth.json`

#### How It Works

Stealth mode is applied at app startup in `src-tauri/src/main.rs` → `setup()`:

1. Read preference from `stealth.json` (defaults to `true` if no file exists)
2. If enabled, apply platform-specific protections:

**macOS:**
- `apply_macos_dock_hiding()` — Sets `NSApp.activationPolicy` to `.accessory` (1) via raw ObjC runtime. Hides from Dock and Cmd+Tab.
- `apply_macos_screen_capture_protection(win)` — Sets `NSWindow.sharingType` to `NSWindowSharingNone` (0). This is the only reliable way to exclude a window from screen capture on macOS.
- `setup_stealth_hotkeys(app, cfg)` — Installs a low-level `CGEventTap` at `kCGHeadInsertEventTap` (`kCGSessionEventTap`). When a hotkey matches, the callback dispatches the action and returns `NULL`, deleting the keystroke before Chrome receives it.
- `win.set_content_protected(true)` — Tauri cross-platform fallback.
- `win.set_skip_taskbar(true)` — Tauri cross-platform fallback.

**Windows:**
- `apply_windows_stealth(win)` — Uses Win32 API:
  - `SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)` (0x11) — Excludes window from screen capture (Windows 10 2004+).
  - Modifies extended window styles: adds `WS_EX_TOOLWINDOW`, removes `WS_EX_APPWINDOW`, and injects `WS_EX_NOACTIVATE` so mouse clicks on the window never steal foreground focus.
- `setup_stealth_hotkeys(app, cfg)` — Installs a low-level keyboard hook via `SetWindowsHookExW(WH_KEYBOARD_LL, ...)`. The hook procedure returns `LRESULT(1)` to swallow the hotkey. Modifier keyups pass through to maintain OS modifier sync, with neutral keyup masking (`VK_NONAME`/`VK_CONTROL`) to prevent Alt/Win menu activation and focus loss. On app teardown, any lingering modifiers are synthesized as released. The Windows hook finishes installing on its thread after `register_hotkeys` checked it, so the global-shortcut fallbacks are usually registered too (`FALLBACK_SHORTCUTS_ACTIVE`). The hook/tap therefore runs a matched action only when it swallows the key or no fallback is registered (`hook_should_dispatch`); an unswallowed key (stealth off, e.g. free users) is left to the fallback. Without this every such press ran twice — Alt+Shift+H hid and re-showed the window. Once the Windows hook confirms its install it queues `drop_fallbacks_hook_is_active` on the main thread (runs after `setup()`), which unregisters the fallbacks: global shortcuts consume the key, so with stealth off other apps never saw the hotkey (only Alt/Shift). From then on the hook handles every hotkey and passes unswallowed keys through. `set_hotkeys` gives the new list to the hook and skips the fallbacks while the hook/tap is active. With stealth off, `toggle_visibility_without_focus` hides with `hide_window_native` (raw `ShowWindow(SW_HIDE)` on Windows), matching the raw `ShowWindow(SW_SHOWNOACTIVATE)` show in `bring_to_front_without_focus`; `win.hide()` was skipped by tao after the first raw show (its cached visibility stayed "hidden"), so the window hid only once.
- Same Tauri cross-platform fallbacks as macOS.

**When stealth is OFF:**
- `restore_macos_screen_capture_visibility(win)` — Sets `NSWindow.sharingType` back to `NSWindowSharingReadWrite` (1) to allow screen capture.
- `win.set_content_protected(false)` and `win.set_skip_taskbar(false)`.
- Hotkeys pass through to the foreground application normally.

#### Focus & Geometry Management (Always Active)

- **`bring_to_front_without_focus(&win)`**: Replaced all `win.set_focus()` calls with non-activating window methods (`orderFrontRegardless` on macOS, `SW_SHOWNOACTIVATE` & `SWP_NOACTIVATE` on Windows).
- **Focus protection is a Stealth (Pro) feature** (user decision): hotkeys that bring the app forward (Solve text/screenshot, Live Audio, Show/Hide, and their global-shortcut fallback) call `show_from_hotkey`, which shows without focus and then, only when stealth is **off** (`focus_on_show`; always for free users), calls `win.set_focus()` — so the browser loses focus (the page sees `blur`), like a normal app. Self-healing re-shows (resilience) and Capture Selection keep using `bring_to_front_without_focus` unchanged. Settings → App lists "Focus protection" under Stealth Mode.
- **`move_window_by()` & `resize_window()`**: On Windows, window position animations and size adjustments use `SetWindowPos` with `SWP_NOACTIVATE` to prevent the Desktop Window Manager (DWM) from shifting active focus away from Chrome.
- **CDP `activate_tab`**: Removed the AppleScript `tell application "Google Chrome" to activate` subprocess so tab switching occurs purely through CDP WebSocket messages without OS-level focus transitions.
- **Typing on Windows (stealth mode)**: `apply_windows_stealth` sets `WS_EX_NOACTIVATE`, so clicking the window never takes focus from Chrome, but that also means the window can't receive keyboard input. `src/hooks/useKeyboardInputMode.ts` (called at the top of `App()`) listens app-wide: `pointerdown` on a text field (`input`/`textarea`/`contenteditable`) → `set_keyboard_input_mode(true)` (removes `WS_EX_NOACTIVATE`, `set_focus()`), and `focusout` to anything that isn't a text field (including clicking back into another app) → `set_keyboard_input_mode(false)` (restores it). Clicking into a text field therefore does make Chrome lose focus, the same as on macOS. The command is a no-op on macOS and when stealth is off.

#### Toggle Visibility Hotkey

A global hotkey allows quickly hiding/showing the app window (works in both stealth and normal modes):

| Platform | Default Hotkey |
|----------|---------------|
| macOS | `Cmd+Shift+H` |
| Windows | `Alt+Shift+H` |
| Linux | `Ctrl+Shift+H` |

Implementation: `register_toggle_visibility_hotkey()` in `main.rs`:
- **macOS / non-stealth**: Uses `stealth_hotkey::toggle_visibility_without_focus(&handle)`: hide via `hide_window_native` (`win.hide()` on macOS, raw `ShowWindow(SW_HIDE)` on Windows), show via `show_from_hotkey` (`bring_to_front_without_focus`, plus `set_focus()` when stealth is off).
- **Windows with stealth mode**: Uses `toggle_window_offscreen_win32()` instead of `hide()`/`show()`. This moves the window to coordinates (-30000, -30000) to "hide" and restores saved position to "show" using `SWP_NOACTIVATE`. Avoids the `ShowWindow(SW_HIDE/SW_SHOW)` cycle which corrupts `WDA_EXCLUDEFROMCAPTURE`, causing a black rectangle in screen capture instead of complete invisibility.
- **`reapply_stealth_after_show()`**: Called after every non-toggle hotkey handler (solve, scroll, move) to re-apply `SetWindowDisplayAffinity` as a safety measure.

#### Quit App Hotkey

Since stealth mode hides the app from Dock/Taskbar, there's also a quit hotkey:

| Platform | Default Hotkey |
|----------|---------------|
| macOS | `Cmd+Shift+Q` |
| Windows | `Alt+Shift+Q` |
| Linux | `Ctrl+Shift+Q` |

Both hotkeys are customizable in Settings → HotKeys tab. When the app quits, `teardown_stealth_hotkeys()` is executed to cleanly unhook the event taps and stop background hook threads.

#### Key Files

- `src-tauri/src/main.rs`: Stealth mode helpers, `set_stealth_mode`, `get_stealth_status`, `request_accessibility`, `refresh_stealth_status` Tauri commands, and startup/exit lifecycle logic.
- `src-tauri/src/stealth_hotkey.rs`: CoreGraphics Event Tap, Win32 Low-Level Keyboard Hook, event swallowing, and non-activating window show routines.
- `stealth.json` (in app config dir): Persisted user preference `{"enabled": true/false}`.

### Notification / Announcement System

The app displays announcements to users after login. Announcements are defined in a Supabase Edge Function and selected based on user attributes (user type, app version).

#### Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                     Announcement Flow                                    │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                          │
│  User logs in  →  fetchAnnouncement(email, subscription)                 │
│                    ├── Determine user_type ('free' or 'pro')             │
│                    ├── Get app_version from package.json                  │
│                    └── POST to /functions/v1/notification                 │
│                        ├── Headers: Authorization (JWT), apikey (anon)   │
│                        └── Body: { email, user_type, app_version }       │
│                                                                          │
│  Edge Function  →  getMatchingAnnouncement(user_type, app_version)       │
│                    ├── IF conditions on user attributes                   │
│                    └── Return first matching { id, title, message }       │
│                                                                          │
│  Frontend  →  Display announcement in status screen area                 │
│               ├── HTML rendered via dangerouslySetInnerHTML               │
│               ├── Links open in system browser (invoke open_external_url) │
│               ├── User can dismiss via ✕ button                          │
│               └── Auto-dismissed on first AI query                       │
│                                                                          │
└─────────────────────────────────────────────────────────────────────────┘
```

#### Edge Function: `notification`

File: `supabase/functions/notification/index.ts`

Announcements are defined as **data only** (just `id`, `title`, `message`):

```typescript
const ANNOUNCEMENTS = {
  free_welcome: { id: '...', title: '...', message: '<p>HTML content</p>' },
  pro_welcome:  { id: '...', title: '...', message: '<p>HTML content</p>' },
  update_available: { id: '...', title: '...', message: '<p>HTML content</p>' },
}
```

Selection logic uses **IF conditions** on user attributes (`user_type`, `app_version`):

```typescript
function getMatchingAnnouncement(user_type: 'free' | 'pro', app_version: string) {
  if (app_version >= '0.0.0' && app_version < '1.0.0') {
    return ANNOUNCEMENTS.update_available
  }
  if (user_type === 'free') {
    return ANNOUNCEMENTS.free_welcome
  }
  if (user_type === 'pro') {
    return ANNOUNCEMENTS.pro_welcome
  }
  return null
}
```

**To add a new announcement:** Add entry to `ANNOUNCEMENTS` object + add IF condition to `getMatchingAnnouncement`. Deploy via Supabase Dashboard.

#### Frontend Integration

In `src/App.tsx`:

- **State**: `announcement` (data) + `showAnnouncement` (visibility boolean)
- **Fetch trigger**: `useEffect` watches for `subscription` + `authUser` → calls `fetchAnnouncement()`
- **Also called from**: `onAuthStateChange` callback for robust login path coverage
- **Request headers**: `Authorization: Bearer {access_token}` + `apikey: SUPABASE_ANON_KEY` (both safe for client-side, see [Supabase API Keys](https://supabase.com/docs/guides/api/api-keys))
- **Dismiss**: Manual ✕ button or auto-dismiss when any AI call is made (Solve button, Cmd+1, Cmd+2, Cmd+3). Uses `announcementDismissedRef` to prevent `fetchAnnouncement()` from re-showing the announcement after subscription state changes (which trigger re-fetch). The ref is reset on sign-out.
- **Link handling**: Click handler on announcement div intercepts `<a>` clicks → `invoke('open_external_url', { url })` to open in system browser (Tauri webview doesn't handle `target="_blank"`)
- **Styling**: `.info-banner.announcement` in `src/App.css` (blue-green gradient, rounded corners)

#### Check for Updates, `update` block and `platform` (v2)

- **Request**: `notification` takes required `email`, `user_type`, `app_version` plus optional `platform` (`macos` | `windows` | `linux`; the app can also send `unknown` before `get_os` resolves, which is harmless and yields the download page). `fetchAnnouncement` and `checkForUpdates` in `src/App.tsx` both send `platform: runtimePlatform`.
- **Response**: every success is `{ announcement, update: { latest_version, update_available, download_url } }`. `download_url` is the per-OS installer link (see `_shared/appVersion.ts`).
- **Frontend**: `src/services/updateCheck.ts` maps the response to `UpdateState` (missing/malformed `update` becomes the error "Couldn't check for updates. Try again later."); `src/components/UpdateDialog.tsx` is rendered at the App root. **Check for Updates needs sign-in** (signed out shows "Sign in to check for updates.").
- **Release checklist**: edit `supabase/functions/_shared/appVersion.ts` (version + both installer links) and redeploy `notification`.
- **Release note: do not deploy `notification` before the v2 release.** v1 users would get the "Update Available" banner (and v2 welcome text) while the download page still serves v1. On release day fill in the installer URLs, publish the installers, then deploy.

#### macOS app menu and Settings → App "About & Help"

- **Menu** (`src-tauri/src/menu.rs`, macOS only): app menu with About, Check for Updates, Settings (Models / Hotkeys) and a safe Quit; Guide, Keyboard Shortcuts and Contact Support are in the **Help** menu. A menu build failure is logged and startup continues without the custom menu. Events emitted to the frontend: `menu-check-updates` (no payload), `menu-open-settings` (payload `"models"` or `"hotkeys"`), `menu-about` and `menu-contact-support` (no payload; both open the in-app About dialog, the latter with the support block highlighted). About is a custom item, not the native About panel: the main window floats above normal windows (always-on-top / full-screen overlay level), so native panels open underneath it. `App.tsx` listens once (cancellation-safe) and calls the latest handlers through refs (`checkForUpdatesRef`, `openSettingsAtRef`); the About / Contact Support handlers only call stable state setters.
- **About & Help**: `src/components/settings/AboutHelpSection.tsx`, at the bottom of Settings → App. Shows the version (`package.json`), support email, and buttons Check for Updates, Guide, Contact Support. Contact Support opens the in-app **About dialog** (`src/components/AboutDialog.tsx`, rendered at the App root): app icon, name, version, website and Guide links, the support email with **Copy** (clipboard). There is deliberately no mailto button: many Macs send `mailto:` to a browser (e.g. Chrome without a Gmail handler), where it does nothing. Links live in `src/services/appLinks.ts` (`GUIDE_URL`, `SUPPORT_EMAIL`, `WEBSITE_URL`).

#### Key Files

- `supabase/functions/notification/index.ts`: Edge function with announcements data + matching logic
- `src/App.tsx`: `fetchAnnouncement()`, announcement state, UI rendering
- `src/App.css`: `.info-banner.announcement` styles
- `src/services/supabase.ts`: Exports `EDGE_FUNCTION_URL`, `SUPABASE_API_KEY`

### Billing Period vs Calendar Month

- **Pro users**: Quota is based on subscription billing period (subscription_start_date to subscription_end_date), NOT calendar month
- **Free users**: `FREE_LIFETIME_CALL_LIMIT` (currently 3) lifetime calls total (never resets), served to the app as `free_call_limit`
- When a Pro user renews, their `subscription_start_date` and `subscription_end_date` are updated, effectively resetting their quota

### Domain Restrictions (Security)

Free tier users are restricted to the sites in `FREE_TIER_ALLOWED_DOMAINS` (`_shared/limits.ts`). **Currently `['all']`, i.e. no restriction.** The previous list (`leetcode.com`, `codewars.com`, `codeforces.com`, `neetcode.io`) is kept commented out.

This is enforced at:
1. **Frontend** (`src/App.tsx`): URL validation before AI call
2. **Rust backend** (`src-tauri/src/main.rs`): `validate_source_url()` for BYO API key users
3. **Edge Function** (`supabase/functions/ai-proxy/index.ts`): Server-side validation

### Early Pro renewal

Settings → Account offers **Renew early** after either 150 requests or 10 hours of system audio. Stop listening first. A cancelling user must resume in Manage Subscription; past-due users can fix payment there. Waiting until the scheduled reset is always an option.

`billingRequest` sends the signed-in user's JWT to `_shared/billing.ts`. The server resolves Stripe IDs from `users`, checks actual period usage (`api_usage` and `sum_audio_seconds` from migration 003), and verifies one eligible USD monthly subscription matching the configured Stripe price ID. Early renewal opens a **one-time** card Checkout session for the subscription's unit price, with automatic tax if enabled. No rollover, credit, or subscription discount is applied. Retries reopen the same period's session. Checkout expires before the scheduled debit; renewal is unavailable in the last ~41 minutes.

The sandbox webhook must receive `checkout.session.completed`. Only a signed, paid renewal event starts the reset. `applyRenewal` creates a product-specific, single-redemption, 100% discount named **Prepaid via Checkout** with `duration=once`. It previews the new subscription invoice, verifies one matching line and zero total and amount due, then applies the discount and `billing_cycle_anchor=now` together with `proration_behavior=none`. Checkout collects the payment and applicable tax. The reset invoice should be paid at zero and the next monthly invoice should be full price. Do not replace an existing subscription discount: early renewal is unavailable while one is active.

Stripe stays `active`; use Stripe’s returned period dates for both quotas. Legacy prepaid `trialing` subscriptions with matching renewal metadata remain valid until their existing end date. Only on another paid early renewal does the webhook end that trial with `trial_end=now` and the same invoice adjustment. Never manually end existing trials or delete usage history. Keep the live rollout gated until the production webhook supports this path.

`src/services/renewalRefresh.ts` refreshes Account on focus and visibility changes. While Checkout is pending it also checks when the pointer re-enters the desktop window, since focus protection can suppress focus events. Polling runs every five seconds for two minutes, then every 30 seconds up to 30 minutes. Return events still work after polling stops. `App.tsx` clears pending state on account change or when the signed-in user's usage period advances, not on browser redirect.

**Rollout:** Release builds always use live v2 billing. Only a development server started with `VITE_STRIPE_TEST=true` selects sandbox endpoints on the same Supabase project. Use a dedicated account without a live Stripe customer. Configure `STRIPE_TEST_USER_ID` and the three `_TEST` Stripe secrets. Enable `STRIPE_TEST_ENABLED=true` only during testing, then set it to `false` and restart development without the flag. The sandbox webhook remains available for pending events. Require JWT authentication except on the Stripe webhook, which verifies Stripe signatures. Verify success, decline, authentication, repeated clicks, cancellation and normal renewal, including both usage windows and a single subscription.

App v1 keeps using the unversioned live checkout and portal. The legacy sandbox checkout and portal were retired. Stripe events are **not** separated by app version. Keep the existing destinations and signing secrets. `stripe-webhook-test` only updates `STRIPE_TEST_USER_ID`. If v1 failed to save the customer ID, subscription Checkout can recover a null link atomically with the paid period after confirming the account reference, Stripe customer metadata, subscription owner, price and paid invoice. Never replace a different customer link.

### Stripe Webhook Events

**Deployment checkpoint (2026-12-31):** Live early renewal is **enabled** (`renew-subscription-v2` v17, `stripe-webhook` v47). Sandbox billing requests are disabled. Live v1 checkout and portal code is unchanged. Hosted sandbox Checkout verified both quota resets, retry after decline and a single active subscription. Successful 3-D Secure completion, nonzero tax and signed live payment delivery remain unverified. To pause renewals, set `EARLY_RENEWAL_ENABLED=false` and retain the shared webhook for outstanding payments. Do not revert to the v43 handler while renewal events can still arrive.

**Every production deployment:** Compare against the deployed contract and existing data, test all supported clients and in-flight events, prepare rollback, and stop on unresolved incompatibilities. Verify the deployed version, behavior and feature gates afterward. Never remove live v1 checkout/portal or either webhook while still in use.

**Billing regression and release checks:**

1. The previous sandbox flow was exercised with both the 150-call and audio-only 10-hour limits. Repeat hosted Checkout after changing the webhook; an isolated clock test of the invoice adjustment is not an end-to-end payment test. Simulate usage only for a dedicated sandbox account and the current period. Check both allowances reset only after a paid event, including after returning to the app or restarting it.
2. Test a declined card, required authentication, abandoned/reopened Checkout, simultaneous clicks, duplicate webhook delivery and cancellation during payment. Verify one payment, one subscription and no reset on an unpaid session. Check the refund and retry paths in Stripe, not just the desktop message.
3. Verify the prepaid month in the portal, next scheduled invoice, month-end dates, nonzero tax, normal renewal, cancellation and failed-payment recovery for existing v1 and new v2 subscribers. Confirm successful signed production event delivery and the correct account state. Enable `EARLY_RENEWAL_ENABLED` only after approval and verification. To pause new renewals, disable the flag but keep processing already-paid sessions.
4. Run `npm test`, `npm run build`, and `deno test supabase/functions/_shared`. The renewal tests mock Stripe and the database; they cannot verify real webhook delivery or the next automatic debit.

The shared handler processes:

| Event | Action |
|-------|--------|
| `checkout.session.completed`, `customer.subscription.created` | Re-fetch subscription and expanded latest invoice; link a paid plan to the existing customer |
| `customer.subscription.updated`, `customer.subscription.pending_update_applied` | Reconcile current paid dates and cancellation state |
| `customer.subscription.deleted` | Set `subscription_status: cancelled`, `subscription_tier: free` |
| `invoice.payment_succeeded`, `invoice.paid` | Refresh the paid period from Stripe, not an arbitrary invoice line |
| `invoice.payment_failed` | Reconcile Stripe status; pending early changes preserve the existing paid period |

### Database Schema

**users table** (extends auth.users):
- `id` (UUID, FK to auth.users.id)
- `email` (text)
- `subscription_status` (text: 'active', 'inactive', 'cancelled', 'cancelling', 'past_due')
- `subscription_tier` (text: 'free', 'pro')
- `stripe_customer_id` (text)
- `stripe_subscription_id` (text)
- `lifetime_ai_calls` (int, for free tier tracking)
- `subscription_start_date` (timestamp, billing period start)
- `subscription_end_date` (timestamp, billing period end)

**api_usage table**:
- `id` (UUID)
- `user_id` (UUID, FK to users.id)
- `ai_model` (text)
- `tokens_used` (int)
- `request_count` (int, default 1)
- `created_at` (timestamp)

**audio_usage table**:
- `id` (UUID)
- `user_id` (UUID, FK to users.id)
- `duration_seconds` (numeric)
- `created_at` (timestamptz, default now(); indexed with `user_id`)

**Automatic audio usage cleanup** (pg_cron):
- Runs daily at 4:00 AM UTC
- Deletes audio_usage records older than 3 months

**Automatic user creation**:
- Database trigger `on_auth_user_created` / function `handle_new_user()` creates a `public.users` entry on sign-up. **The SQL for this (and for the `users` / `api_usage` tables) is not in this repo** — it lives only in the hosted Supabase project.
- As a safety net, `ai-proxy` inserts a `users` row (`lifetime_ai_calls: 0`) if none exists for the caller.

**Automatic cleanup job** (pg_cron):
- Runs daily at 3:00 AM UTC
- Deletes api_usage records older than 3 months

**Database Migrations** (only these exist in `supabase/migrations/`):
- `002_cleanup_old_api_usage.sql`: Enables `pg_cron`, schedules `cleanup-old-api-usage` (daily 3:00 AM UTC)
- `003_audio_usage.sql`: Creates `audio_usage` + index, `sum_audio_seconds()` RPC, schedules `cleanup-old-audio-usage` (daily 4:00 AM UTC)
- `004_prompt_builder_sessions.sql`: Creates `prompt_builder_sessions` (RLS on, no policies) + index, schedules `cleanup-old-prompt-builder-sessions` (daily 3:15 AM UTC)
- `005_prompt_builder_functions.sql`: `start_prompt_builder_session` (advisory lock, hourly cap, insert) and `charge_prompt_builder_session` (atomic claim + `api_usage` + free `lifetime_ai_calls`), `SECURITY DEFINER`, `service_role` only

To apply migrations:
```bash
supabase db push
```

Or manually via Supabase Dashboard → SQL Editor

### Auth Flow

1. User opens app → `useAuth` removes the old plain-text password keys (`cracking_interview_remembered_password`, `cracking_interview_remember_me`) and the WebView session (`sb-*-auth-token`). `authLoading` stays true (spinner) while the restore below runs.
2. **"Keep me signed in" restore** (`src/services/authPersistence.ts`, only when `keepSignedIn()`): reads the refresh token from the OS secret store → Rust `supabase_refresh_session` (VPN-safe client, 15 s timeout) → `storeSession()` writes the new session to `sb-*-auth-token` → the rotated refresh token is saved back → `signInFromStoredSession()` (source `'signin'`).
   - Refresh 400/401 (`invalid_grant`: expired, revoked or already used) → token deleted, Sign In shown, no message.
   - Network/other error → token **kept** (next launch retries), Sign In shows "Couldn't restore your session. Please sign in." (`useAuth.restoreMessage` → `AuthScreen notice` → `SignInForm`).
   - Store unreadable → Sign In.
   - Covers normal launches, Restart, and watchdog/guardian relaunches (all are new launches).
3. **Email always pre-filled** (`cracking_interview_remembered_email`). The password is **never** stored or pre-filled.
4. Sign in → `sessionFromAuthResponse` + `storeSession` (localStorage + fire-and-forget `supabase.auth.setSession`), then `afterSignIn(checkbox, refresh_token)`: checked → token saved; unchecked → token deleted.
5. **Rotation:** Supabase refresh tokens are single-use. `saveRefreshToken` writes only when the token changed (`lastSavedToken`; reset by delete, set by restore): supabase-js fires auth events with the same token on every window show/hide (visibilitychange), so unchanged tokens are not written again. The auth listener saves `session.refresh_token` on every event with a session (`TOKEN_REFRESHED` from supabase-js auto-refresh, `SIGNED_IN`) while "Keep me signed in" is on.
5b. **Access-token renewal (VPN-safe):** while signed in, `useAuth` runs `refreshSessionIfExpiring()` every 30 s and when the window becomes visible. When the stored access token (1 h) expires within 60 s it is renewed through Rust `supabase_refresh_session` (not the WebView, which corporate SSL inspection can block), stored with `storeSession`, and the rotated refresh token saved when "Keep me signed in" is on. supabase-js renews ~90 s before expiry when its network works, so this is a no-op then. `invalid` (refresh token rejected) → local sign-out to the Sign In screen; `failed` (network) → kept, retried on the next check.
6. Sign out → saved token deleted (`useAuth.signOut`), Supabase session cleared, back to Sign In. Email stays remembered.

**Session store** (`src-tauri/src/auth_store.rs`): the refresh token is kept in `session-token.json` in the app config dir (`{"supabase_refresh_token": "…"}`), written atomically (temp file + rename) with owner-only permissions (0600) on Unix. **Not the OS keychain** (user decision): macOS showed an "allow access" prompt after every unsigned rebuild and on every launch after "Deny". A token left in the keychain by the earlier build is not touched (deleting it would itself prompt); those users sign in once. Commands `secret_get` / `secret_set` / `secret_delete` (take the `AppHandle`) accept **only** names on the allowlist (`check_secret_name`); anything else → `Err("unknown secret")`. Values are never logged. The password is never stored. The BYO Gemini key stays in localStorage (`gemini_api_key`, user decision).

**"Keep me signed in" checkbox** (`SignInForm.tsx`, replaces "Remember me"):
- Checked by default; preference `cracking_interview_keep_signed_in` (`'false'` only when unchecked; missing = on). Set before the sign-in request so the auth listener honours it.
- `App.tsx` does **not** manage saved credentials.

**Show Password toggle** (both `SignInForm.tsx` and `SignUpForm.tsx`):
- Eye icon button (`👁️` / `🙈`) toggles password field between `text` and `password` type.
- Styled via `.password-input-wrapper` and `.password-toggle-btn` in `AuthScreen.css`.

### Environment Setup

**Supabase Edge Function Secrets:**
- `OPENROUTER_API_KEY`: Your OpenRouter API key
- `DEEPGRAM_API_KEY`: Deepgram API key for live transcription (used by `deepgram-key` edge function)
- `STRIPE_SECRET_KEY`: Stripe secret key (production)
- `STRIPE_SECRET_KEY_TEST`: Stripe secret key (test mode)
- `STRIPE_PRICE_ID`, `STRIPE_PRICE_ID_TEST`: monthly USD Pro price IDs for each environment. Changing the ID does not migrate existing subscriptions; subscriptions on a different price ID cannot renew early.
- `STRIPE_WEBHOOK_SECRET`: Stripe webhook signing secret (production)
- `STRIPE_WEBHOOK_SECRET_TEST`: Stripe webhook signing secret (test mode)

**Frontend constants** (in `src/services/supabase.ts`):
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`

The desktop app reads no local `.env`; all secrets live in Supabase.

### OpenRouter Integration

The app uses OpenRouter as an AI model aggregator to access multiple AI providers through a single API.

#### Configuration

1. **Get API key**: Sign up at [openrouter.ai](https://openrouter.ai) and create an API key
2. **Add to Supabase secrets**:
   ```bash
   supabase secrets set OPENROUTER_API_KEY=sk-or-v1-...your-key...
   ```
3. **Redeploy edge function**:
   ```bash
   supabase functions deploy ai-proxy
   ```

#### Troubleshooting

**Error: "User not found" (401)**
- Cause: Invalid or missing `OPENROUTER_API_KEY` in Supabase secrets
- Solution: Verify key matches your OpenRouter dashboard, regenerate if needed, update secret, redeploy

**Error: "Insufficient credits"**
- Cause: OpenRouter account has no credits/BYOK configured
- Solution: Add credits at openrouter.ai or configure "Bring Your Own Key" for specific providers

**Verify configuration**:
```bash
# Check if secret exists
supabase secrets list

# Check OpenRouter key status at: https://openrouter.ai/keys
```

### Chrome CDP Status (Header)

Chrome status is an **icon-only** control in the header (`.chrome-status`, Chrome logo + `.chrome-status-dot`), to keep the header on one row:

- **Ready**: coloured logo, green dot; tooltip "Chrome Ready · Connected to your existing Chrome / a Chrome window opened by this app" (`<span role="img">`)
- **Not connected**: greyscale logo, grey dot; it's a button that calls `openChromeCdp()`
- **Opening**: pulsing amber dot (`.is-opening`); the "click Allow" guidance is shown as the status message by `openChromeCdp()`

`cdpStatus` text is still fetched (setter only) but no longer rendered.

The Rust backend always returns just "🟢 Chrome Ready" or "🔴 Chrome Not Running" — no port or mode details are surfaced in the string.

Implementation in `src/App.tsx`:
- `cdpReady` (boolean state) tracks CDP availability
- `isOpeningChrome` (boolean state) tracks connection in progress
- `openChromeCdp()` function calls `invoke('open_chrome_cdp')`, sets message to guide user to click Allow in Chrome if prompted, handles connection errors
- Header conditionally renders button or status text based on these states
- Status polling calls both `get_cdp_status` and `get_chrome_connection_mode` every 3s (but only displays the status string)

### Free User Audio Restriction

Free users can choose prompts, including Verbal Interview, but cannot start system audio transcription. Listen and the Audio shortcut check Pro eligibility; `deepgram-key` also enforces the subscription.
- **On select** (dropdown `onSelect`): free users immediately get `AUDIO_PRO_MESSAGE` ("⚠️ Audio input requires Pro subscription.", which `messageActions` maps to an **Upgrade to Pro** button) instead of "Selected: …"
- `SourceBar` disables Audio controls for free users.
- The Audio item in the Input Source dropdown and the Live audio row in the ⓘ panel show a `PRO` badge for free users
- **Important**: Uses `useRef` (`subscriptionRef`) instead of direct state to avoid stale closures in the global hotkey listener. A `useEffect` keeps `subscriptionRef.current` in sync with the `subscription` state.

### Prompt System

Each of the 6 built-in prompts has its **own tailored system prompt** (not a shared one). This ensures the AI's behavior, response format, and SOLUTION block content type are appropriate for each use case.

**System Prompts** (defined in `src/services/prompts.ts`):

| Template | System Prompt Constant | AI Role | SOLUTION Block Contains |
|----------|----------------------|---------|------------------------|
| Algorithm - Optimal | `ALGORITHM_SYSTEM_PROMPT` | Algorithm & DS engineer | Raw compilable code only |
| System Design | `SYSTEM_DESIGN_SYSTEM_PROMPT` | System design architect | Structured design with Mermaid diagrams |
| Exam / Quiz | `EXAM_QUIZ_SYSTEM_PROMPT` | Exam assistant | Empty — the answers go in EXPLANATION (exact option text, one line per question) |
| Explain Concept | `EXPLAIN_CONCEPT_SYSTEM_PROMPT` | Technical educator | Code example or structured summary |
| Verbal Interview | `VERBAL_INTERVIEW_SYSTEM_PROMPT` | Interview coach | Code or bullet-point answer |

The live transcription flow uses the Verbal Interview template via `getConversationPrompts()`; its system prompt is injected as the system message on the first turn of a conversation.

**Key prompt rules enforced across all templates:**
- Do NOT repeat or restate the problem
- Keep explanations concise (2-3 short paragraphs max)
- Always include both EXPLANATION_START/END and SOLUTION_START/END markers
- In code SOLUTION blocks: raw code only, no markdown fences

**Exam / Quiz prompt specifics** (replaced the Code Review template; saved id `exam_quiz`):
- The system prompt explains the extractor's markers: `( )` pick one, `[ ]` pick every correct option, `[choose: a | b]` pick one listed item, `[blank]` write the answer text (several controls in one question → one answer each, joined by ` | `); letters/numbers are never invented
- Answers only: **EXPLANATION holds the answers and SOLUTION is left empty** (the display hides an empty Solution panel): one line per question in page order, the exact option text (several options joined by ` | `), prefixed with the page's own question number when it has one; a question with no options gets the shortest correct answer
- All instructions are in the visible, editable prompt text — nothing is injected behind the scenes. Custom prompts and edited built-ins are unaffected
- Display: the answers render in the Explanation panel as markdown text (not the code-style block). `<b>bold</b>`, `List<String>` and `&` show verbatim (HTML is escaped). Known limit: `renderMarkdown()` is shared, so option text with markdown characters — `a * b and c * d` (italics), `__init__` (bold) — is still shown reformatted; a quiz-only plain-text mode would be needed to fix that
- Prompt building inserts page text verbatim: `buildPrompt()` / `getConversationPrompts()` use a function replacer and a single pass for `{CONTENT}`/`{PROBLEM}`, so `$$`, `$&`, `` $` ``, `$'`, `$1` or a literal `{PROBLEM}` in the page text are never rewritten
- `parseResponse()` (exported from `AIResponseDisplay.tsx`) treats a *matched but empty* EXPLANATION/SOLUTION as a complete section, so a response missing `SOLUTION_END` doesn't leak `EXPLANATION_END`/`SOLUTION_START` marker text into the Explanation panel
- Migration: `normalizeTemplateId()` maps a saved `code_review` (initial state in `App.tsx`, the session-snapshot restore, the shared prompt-state pull, and `applySharedPromptBundle` in `promptStateSync.ts`) to `algorithm_optimal`; leftover `custom_code_review_*` overrides stay in localStorage, unused

**System Design prompt specifics:**
- EXPLANATION contains: functional requirements, non-functional requirements, key trade-offs
- SOLUTION contains Mermaid diagrams in ` ```mermaid ` code fences:
  1. `## Architecture` — `graph TD` flowchart
  2. `## Data Model` — `erDiagram` ER diagram
  3. `## API / Sequence Flow` — `sequenceDiagram`
  4. `## Scaling Strategy` — bullet points

**`GENERAL_SYSTEM_PROMPT`** is now only used as a fallback for custom prompts that don't override the system prompt.

**Max output tokens:** `MAX_OUTPUT_TOKENS` (16384) in `_shared/limits.ts` is the only source:
- Proxy calls: the Rust proxy commands send no `max_tokens`; `ai-proxy` defaults to `MAX_OUTPUT_TOKENS` and clamps any client value to it (old releases send 16384)
- BYO Gemini calls: the app passes `modelConfig.max_output_tokens` (from `get-models?v=2`) as `AIConfig.max_output_tokens` → `generationConfig.maxOutputTokens`

**AI request timeout:** 50 seconds (both Rust HTTP client and edge function `AbortController`). Increased from 30s to accommodate System Design prompts with Mermaid diagrams + screenshot input.

### Document Placeholders

Users can upload documents (resume, cover letter, etc.) and give each a placeholder name, e.g. `{MY_RESUME}`. When a placeholder like `{MY_RESUME}` appears in any prompt (built-in or custom), it is automatically replaced with the extracted document text before the prompt is sent to AI. Document placeholders use the same `{NAME}` syntax as built-in placeholders (`{CONTENT}`, `{PROBLEM}`) and as prompt variables (`{LANGUAGE}`, `{TONE}`, ... see "Prompt Variables"). Variables and documents share **one namespace**: a document cannot take a variable's name (so not `LANGUAGE`), a variable cannot take a document's name, and `CONTENT`, `PROBLEM`, `INTERVIEW_LANGUAGE` are reserved for both.

#### How it works

1. **Settings → Prompts → Upload Docs** button opens the Document Manager modal
2. User uploads up to 3 files (PDF, DOCX, DOC, TXT) and assigns a name to each
3. The app extracts text server-side (Rust) and persists it to `{app_config_dir}/documents.json`
4. When `buildPrompt()` or `getConversationPrompts()` runs, `fillPlaceholders()` fills `{NAME}` tokens in the prompt **templates** (system prompt and user template) with the extracted text, in one pass together with `{CONTENT}`/`{PROBLEM}`; page text is inserted by that same pass and is never scanned, so a page containing `{MY_RESUME}` cannot pull a document into the request

#### Text extraction (Rust: `src-tauri/src/documents.rs`)

| Format | Method |
|--------|--------|
| PDF | `pdf-extract` crate (pure Rust) |
| DOCX | Custom ZIP + XML parser (`zip` + `quick-xml` crates) — reads `word/document.xml` and extracts `<w:t>` text nodes |
| DOC (legacy) | macOS: `textutil -convert txt -stdout`; Windows/Linux: error with "convert to DOCX" message |
| TXT/MD | `String::from_utf8` |

Extracted text is truncated to 50,000 chars to stay within prompt token limits.

#### Data flow

```
File input (HTML) → JS reads as ArrayBuffer → base64 → invoke('extract_document_text')
  → Rust decodes base64, extracts text by extension → returns text string
  → JS displays char count, user sets {NAME} → invoke('save_document_placeholder')
  → Rust writes to documents.json in app config dir
```

#### Placeholder substitution (`src/services/prompts.ts`)

- `getDocumentPlaceholders()` reads from `localStorage('document_placeholders')` (synced from Rust on startup and after saves)
- `fillPlaceholders(template, content)` replaces all document tokens (and `{CONTENT}`/`{PROBLEM}` for user templates) in **one pass** (one regex over all names, function replacer): a document's text and the page text are inserted verbatim and never scanned again, so `{OTHER_DOC}`, `{CONTENT}` or `$&` inside a document stay literal
- Called on each prompt template (system prompt, user template) inside `buildPrompt()` and `getConversationPrompts()`; a stored document named like an app placeholder, or without text, is ignored
- Users can put `{MY_RESUME}` in any prompt template text — the system prompt, the user prompt, or both

#### Reserved names

`CONTENT`, `PROBLEM`, `INTERVIEW_LANGUAGE` are placeholders the app fills in itself (`RESERVED_NAMES` in `src/services/variables.ts`, the single list used by both screens); `LANGUAGE` is the seeded variable. Neither a variable nor an uploaded document may use any of them (a document may not use `LANGUAGE` either).

**No name conflicts.** Names are compared after `toPlaceholderKey` normalization (case, spaces and braces ignored, so `{content}` and ` Content ` are `CONTENT`):
- Variables screen: rejects a name that is reserved, a duplicate variable, or already used by a document (document list refreshed from the backend each time the screen opens).
- Upload Docs screen: rejects a name that is reserved, `LANGUAGE`, any variable name, or a duplicate document.
- Names that already conflict anyway (e.g. created from another window) show a ⚠ banner on both screens (`findNameConflicts`); at run time the variable is applied first.
- Variable **values** may not contain a `{PLACEHOLDER}` token (`findPlaceholderToken`, any `{letters/digits/underscore}` token, so digit-led document names like `{2024_CV}` count): rejected on Save and inline in the dropdown.
- **Run-time and sync backstops** (stored/synced data is not trusted): `applyVariables` never substitutes a variable named like an app placeholder (`CONTENT`, `PROBLEM`, `INTERVIEW_LANGUAGE`) nor a value that contains a `{TOKEN}`; a synced bundle's variables go through `sanitizeVariables` (bad/reserved/duplicate names and placeholder-bearing or over-long values dropped, limits enforced) and `LANGUAGE` is restored if the remote lacks it.
- **Honest limit:** the screens are the hard gate. Documents live in the shared config dir and variables reach another window by a ~1 s sync, so a conflict created in two windows at the same moment can still slip through; it then shows the ⚠ banner on both screens and, at run time, the variable is applied first.

#### Key files

| File | Role |
|------|------|
| `src-tauri/src/documents.rs` | Text extraction + JSON persistence |
| `src-tauri/src/main.rs` | 4 Tauri commands (`extract_document_text`, `save_document_placeholder`, `get_document_placeholders`, `delete_document_placeholder`) |
| `src/components/DocumentManager.tsx` + `.css` | Upload UI with 3 slots, file picker, name input, extraction status |
| `src/components/PromptListView.tsx` | "Upload Docs" button in the Prompts tab header |
| `src/services/prompts.ts` | `fillPlaceholders()` (documents + `{CONTENT}`) integrated into `buildPrompt()` and `getConversationPrompts()` |
| `src/App.tsx` | State management, startup loading, localStorage sync |

#### Cargo dependencies

```toml
pdf-extract = "0.7"
zip = "2"
quick-xml = "0.36"
```

### Prompt Variables

User-defined placeholders (e.g. `{LANGUAGE}`, `{TONE}`) with a dropdown of values. They replace the old Programming Language selector. Pure data rules live in `src/services/variables.ts`; the editor is the Variables screen in the prompt tab.

#### Prompt tab

- A **Variables** button sits next to **Upload Docs**.
- A read-only summary under the buttons has up to two rows (a row with nothing to show is hidden; everything is shown, wrapped, no `+N more`):
  - **Variables:** the effective values, always ending with the interview language, e.g. `{LANGUAGE}: Python · {TONE}: Formal · {INTERVIEW_LANGUAGE}: Auto-detect (Multilingual)` (`summarizeVariables`).
  - **Documents:** the uploaded documents' file names, e.g. `{MY_RESUME}: resume.pdf` (`summarizeDocuments`; `PromptListView` gets the document list via its `documents` prop from `App.tsx`).
  - Both rows refresh after the Variables screen saves (`variablesVersion`) and after Upload Docs saves (new `documents` prop).
- There is no Programming Language dropdown and no "Supports language selection" checkbox in the custom prompt editor any more.
- Custom prompts still carry a legacy `supportsLanguage: false` field. TypeScript keeps writing it because the Rust `CustomPromptEntry.supports_language` is a required field; it has no behavior.

#### Variables screen rules

- Max **5 user variables** — the built-ins `LANGUAGE` and `INTERVIEW_LANGUAGE` don't count (`MAX_VARIABLES = 5`; the stored list may hold `LANGUAGE` + 5; `validateVariables`, `sanitizeVariables` and the sync `slice(0, MAX_VARIABLES + 1)` all count this way). **1-10 values** each; a value is trimmed, non-empty, unique within its variable, at most **60** characters.
- Names match `^[A-Z][A-Z0-9_]*$` after normalization (`toPlaceholderKey`: trim, uppercase, whitespace to `_`, drop other characters).
- `LANGUAGE` and `INTERVIEW_LANGUAGE` are **built-in variables** (see below): choose only, not deletable, name read-only.
- Other variables: the name can be edited only while creating; afterwards it is fixed.
- Deleting a variable asks for confirmation and lists the prompts that use it; prompts are never rewritten (an unknown `{NAME}` simply stays literal).
- Reserved names and the no-conflict rules: see "Reserved names" above (one shared namespace with document placeholders; values can't contain placeholders).
- Layout: the two built-in rows come first (`LANGUAGE`, then `INTERVIEW_LANGUAGE` with the hint `Used for live transcription and to tell the AI which language to answer in.`; free users see them too), then one row per user variable — `{NAME}` on the left, the **value dropdown** on the right, a trash icon at the end (not for built-ins). Built-in rows use `ValueDropdown` with `readOnlyValues` (no ✎, ✕ or "+ Add value"; selecting, keyboard, Escape and outside-click work as usual; the ~48-entry language list scrolls inside the popover, max 280px). The dropdown (`ValueDropdown.tsx`, a custom component; its popover is `position: fixed` so the dialog never clips it) shows the **current value** on its trigger; the open list shows every value with the current one ticked, a ✎ (rename) and ✕ (remove) per value, and a **+ Add value** row at the end (hidden at 10 values; it turns into a text box — Enter adds, Escape cancels). Clicking a value makes it current; the pick is applied on Save and stays sparse (an untouched variable stores nothing).
- **+ Add variable (n/5)** — n counts user variables only (`canAddVariable(userCount)`), hidden at 5 user variables — appends a row with a focused name box and a dropdown reading "Add value". Escape closes an inline edit first, then the dropdown, then the dialog.
- Dropdown details: after Enter adds a value the box stays open for the next one (until 10); text typed but not confirmed is committed when you click elsewhere (e.g. Save); removing a value cancels an open rename; keyboard: Up/Down/Home/End move between values and "+ Add value" (`role="menu"` / `menuitemradio`); the dialog has `role="dialog"` and a labelled Close button.
- Deleting a variable that was never saved needs no confirmation; deleting a saved one asks and lists the prompts that use it.
- Safety: storage writes can't crash the app (`ensureSeeded` never throws; `saveVariables`/`setChosenValue` return false and the screen shows "browser storage is full or blocked"); Save refuses when the stored variables changed since the screen opened (`snapshotVariables`/`changedSince`: "changed elsewhere … close and reopen").
- The value rules for add/rename/remove (trim, non-empty, unique, ≤60 chars, ≤10 values, pick follows a rename, removing the picked value falls back to the first) live in `src/services/variableDraft.ts` (unit-tested); errors are shown inline in the dropdown.
- Wording: the screens, button tooltips and hints all say "placeholder" with braces and a real example — `{LANGUAGE}` on Variables, `{MY_RESUME}` on Upload Docs.

#### Built-in variables

`BUILT_IN_NAMES = ['LANGUAGE', 'INTERVIEW_LANGUAGE']` in `src/services/variables.ts`. Both have **fixed values** (choose only) and never count toward the limit.

- `LANGUAGE`: values are always Java, Python, JavaScript, C++, Swift, Go, PHP, Ruby, SQL (`DEFAULT_LANGUAGES`). It is stored in `prompt_variables` (seeded), but `getVariables()` and `saveVariables()` force its values to `DEFAULT_LANGUAGES` whatever was stored or synced, so older edited value lists (also from the desktop worker) read back as the fixed list; a pick not in the list falls back to Java.
- `INTERVIEW_LANGUAGE`: values are the labels of `DEEPGRAM_LANGUAGES` in order (first = `Auto-detect (Multilingual)`). It is **not** a stored definition and stays in `RESERVED_NAMES`: users can't create it, documents can't use it, and `applyVariables` never substitutes it. Its pick (a **label**) lives in the chosen-values map under `INTERVIEW_LANGUAGE`; `pruneChosen` / `mergeChosenValues` keep it when it is a valid label, so it syncs with the desktop worker. Sparse rule: Save stores it only when the user picked one; untouched means Auto-detect. `getInterviewLanguagePick()` reads it (unknown → Auto-detect). Live Audio sends the **code** (`interviewLanguageCode(label)`) to transcription; prompts get the **sentence** built from the label (see "Interview Language").
- Migration (once, `migrateInterviewLanguage()` from `ensureSeeded`): an old `localStorage['interview_language']` code becomes the matching label as the pick when no pick exists (Auto-detect/unknown codes store nothing). The old key is left in place (an older desktop worker may still read it).
- Duplicate: the built-in Verbal Interview prompt has the same `📋 Duplicate` button as the other built-ins. A duplicate is a normal custom prompt and can be used for Live Audio like any other prompt.

#### Storage and chosen values

- localStorage keys: `prompt_variables` (`PromptVariable[]`) and `prompt_variable_values` (`Record<string,string>`).
- `ensureSeeded()` creates the seed once (`getVariables()` returns `[]` before that). A real legacy `language` localStorage value is migrated into the chosen values.
- Chosen values are **sparse**: only explicit picks are stored. Effective value is `chosen ?? values[0]`; a chosen value no longer in `values` falls back to `values[0]` (and `saveVariables` prunes it).

#### Substitution

- `buildPrompt(template, content?)` and `getConversationPrompts()` apply variables to the **system prompt and user template only, before the page text is inserted**. Page text is never variable- or document-substituted: `fillPlaceholders()` fills documents and `{CONTENT}`/`{PROBLEM}` in the templates in one pass, so page text mentioning `{MY_RESUME}`, `{LANGUAGE}` or `$&` stays literal.
- Uses a function replacer and a single pass; an unknown `{NAME}` stays literal.

#### Sync with the desktop worker

- `prompt-state.json` carries `variables` and `variableValues` next to the existing prompt data. Rust `PromptState` has `variables: Vec<PromptVariableEntry>` and `variable_values: BTreeMap<String,String>`, both `#[serde(default)]`, so older files without them still load; the schema version stays 1.
- Applying a remote bundle: non-empty `variables` replace the local definitions (`saveVariables`); chosen values merge per key with `mergeChosenValues(local, remote, variables)`: remote keys win, local keys absent from the remote are kept, unknown or no-longer-valid values are pruned, so an empty remote map never wipes local choices. A remote bundle without `variables` leaves local variables untouched. `ensureSeeded()` runs before the first local bundle is collected.
- `isEmptyBundle()` (exported from `promptStateSync.ts`) treats a bundle whose only variable data is the untouched seeded `LANGUAGE` (exact 9 default languages) with no chosen values as empty. Why: a fresh worker profile always has the seeded `LANGUAGE`; if that counted as prompt data, the worker would seed an empty shared file and the main window would then pull `customPrompts: []` and lose its prompts.
- **First-push rule:** the shared file is only ever created by the **main GUI** with real prompt data (a selected template, a custom prompt or a built-in override); the desktop worker never creates it (it asks the backend via the `is_desktop_worker` command, which reads the `--desktop-worker` launch argument — a worker profile can hold a selected template or prompts of its own, and seeding from it would give the main window an empty/foreign prompt list), and variables or chosen values alone never create it (init seeding when no shared state exists, and `tick()` while the known revision is 0). Backstop in Rust: `save_prompt_state` → `save_prompt_state_guarded` refuses to create or replace a missing/unreadable `prompt-state.json` when running as a desktop worker (it may still update an existing one). Reason: the desktop worker restores the session snapshot and stores a `LANGUAGE` choice in its own profile, which would otherwise push empty prompts and wipe the main window's. Trade-off: variable-only edits in a profile with no prompt data reach the worker only after a prompt is selected or edited. Once a shared state exists (revision > 0) pushes are unchanged.
- `startPromptStateSync` takes `onRemoteChange` and a narrow `onInitialSync` (called after the startup pull applies remote state; it does not touch template selection). `App.tsx` uses `onInitialSync` only to bump `variablesVersion`.
- `App.tsx` bumps `variablesVersion` on a Variables save, on session restore and on every remote change, so the summary rows and code-highlight language refresh.

#### Session snapshot

`programming_language` in the session snapshot now stores the lowercased code language (the effective `LANGUAGE` value). Restore matches the `LANGUAGE` values case-insensitively and stores the match as the chosen value only if it differs from the current effective `LANGUAGE` value (keeps chosen values sparse).

### AI Prompt Builder ("Create with AI")

Creates a **new** custom prompt from a plain-language goal. The AI asks a few tailored questions, the user answers, the AI writes the system + user prompt, the app validates it and saves it as an ordinary custom prompt. **Create-only**: there is no edit-by-AI, no refine and no undo/backup. Not live-verified against the real Supabase project, see "What was and was not verified" below.

#### Flow and entry point

- Only entry point: **New Prompt** in the Prompts tab (`PromptListView.tsx`). The dialog asks for the **name first**; **Create manually** and **Create with AI** are both disabled until a name is typed.
- `PromptBuilderDialog.tsx` phases (reducer `builderReducer` in `src/services/promptBuilder.ts`): `goal` (goal text, max 600 chars) -> `loadingQuestions` (call A) -> `form` (up to 5 questions) -> `generating` (call B, plus at most one repair) -> `done` (auto-saved) or `error`.
- Client `parseQuestions` keeps question ids unique and <= 40 chars: duplicates get a `_<n>` suffix, the base is clipped *after* suffixing, and the loop repeats until the id is unique.
- Question types: `choice` (pick one), `multi` (pick several), `text`. **Only `choice` questions are required** (`questionsComplete`); empty `multi`/`text` answers are omitted from the request (`buildAnswers`).
- On success the prompt is saved via `CustomPromptsManager.save(newCustomPrompt(...))` with the typed name, then Settings opens on the Prompts tab with the new prompt's editor (`onCreated` in `App.tsx`). The dialog is rendered at the **App root**, not inside Settings, so closing Settings mid-run does not lose it; on done, `onCreated` switches to Settings -> Prompts if Settings is already open, else calls `openSettingsAt('prompts')`. If the model returned notes/warnings, `PromptEditor` shows a dismissible **"Created by AI - review and edit"** banner listing them (`aiNotes`). Notes belong to that one prompt: `notesForPrompt()` only passes them while the same prompt id is open, and `App.tsx` clears them when the editor returns to the list.
- Nothing is saved on any failure; the error screen offers Retry only where allowed (see limits) and "Start again".
- **Lost connection rule**: a transport-level failure of call A on the proxy path where no `session_id` was learned (client timeout, unreadable/non-JSON response, any rejection that is not a server JSON error) sets `chargeUncertain` on the `BuilderError`. The reducer then enters a non-retryable error state (`canRetry: false`, message "The connection was lost. Your request may already have been used — check your remaining requests, then start again.") and the dialog offers only "Start again" (a Retry would open a second, charged session). A server JSON error that carries a `session_id` (`provider_error`/`bad_model_output`) stays retryable with the same session.

#### Edge function contract (`supabase/functions/prompt-builder/index.ts`)

`POST /functions/v1/prompt-builder`, JSON, `Authorization: Bearer <access token>`.

| Action | Request | Success response |
|--------|---------|------------------|
| `questions` (call A) | `{ action, model, goal, session_id? }` (`session_id` only to retry A) | `{ session_id, calls_used, questions: Question[], usage }` (`usage` = `{requests_used?, requests_limit, is_paid}`; the app does not read it, it refetches the subscription instead) |
| `generate` (call B / repair) | `{ action, session_id, model, goal, answers: Answer[], repair?: { previous: {systemPrompt,userPrompt}, errors: string[] } }` | `{ calls_used, result: { systemPrompt, userPrompt, notes } }` |
| `messages_only` (BYO path) | `{ action, step: 'questions'\|'generate', goal, answers?, repair? }` | `{ messages: [{role,content}], capabilities_version }`; no model call, no session, no charge, no quota check |

- `Question = { id, text, type: 'choice'|'multi'|'text', options?: string[] (2-6, choice/multi), help? }`; `Answer = { id, question, answer: string | string[] }`. Server parsing/validation: `parseQuestions` (max 5 questions, 6 options), `validateAnswers`, `validateRepair`, `parseResult` in `_shared/promptBuilder.ts`.
- Errors: `{ error, code, session_id?, calls_used? }`. Codes and HTTP status: `unauthorized` 401, `bad_request` 400, `session_invalid` 404, `session_expired` 410, `quota_exceeded` 429, `rate_limited` 429, `call_cap` 429, `bad_model_output` 502, `provider_error` 502. `provider_error` and `bad_model_output` from a call A still return `session_id` and `calls_used` so the client can retry inside the same session; `quota_exceeded`, `rate_limited` and `session_invalid` on a first call A create no session, so they carry neither.
- Model: free users are forced to `FREE_MODEL`; Pro users get the requested model if it is in `PRO_MODEL_IDS`, else `DEFAULT_PRO_MODEL` (same rule as `ai-proxy`). OpenRouter call uses `MODEL_MAP`, `max_tokens` 3000 (A) / 10000 (B) (`QUESTIONS_MAX_TOKENS`/`GENERATE_MAX_TOKENS` in `_shared/promptBuilder.ts`, both <= `MAX_OUTPUT_TOKENS`; reasoning tokens of the default Pro model count against `max_tokens`, no `reasoning` parameter is sent), a 40 s model-call timeout (`API_TIMEOUT_MS` in `prompt-builder/index.ts`, independent of `ai-proxy`), and reads secret **`OPENROUTER_API_KEY`** (the same secret `ai-proxy` uses).
- Rust: `prompt_builder_request(body_json, access_token)` (in `main.rs`, helpers in `src-tauri/src/prompt_builder.rs`) posts the body to the function through `AI_PROXY_CLIENT` (80 s timeout, `PROMPT_BUILDER_TIMEOUT_SECS`; it must stay above the server's 40 s model timeout so the server always answers, or errors with `session_id`, before the client gives up) and, on a non-2xx response, hands the raw JSON error body back so the frontend can read `code`/`session_id`/`calls_used` (`toBuilderError`). Non-JSON bodies are not echoed. The Rust side never logs bodies.

#### Session table (`supabase/migrations/004_prompt_builder_sessions.sql`)

`prompt_builder_sessions(id uuid, user_id, created_at, expires_at, calls_used int default 1, charged bool default false)`. RLS is on with **no policies** (only the service role used by the edge function can touch it). It holds ids, timestamps and counters only: **no goal, answers, messages, prompt text or model output**. A pg_cron job `cleanup-old-prompt-builder-sessions` (daily 3:15 AM UTC) deletes rows older than 2 days (`cleanup_old_prompt_builder_sessions()`).

#### Atomic SQL functions (`supabase/migrations/005_prompt_builder_functions.sql`)

Both are `SECURITY DEFINER` with `search_path = public`; `EXECUTE` is revoked from `PUBLIC`, `anon` and `authenticated` and granted to `service_role` only (the edge function calls them with the service-role client via `supabase.rpc`). They store no prompt text.

- `start_prompt_builder_session(p_user_id, p_ttl_minutes, p_max_per_hour)` returns `TABLE(session_id, calls_used, status)`. Takes a per-user advisory transaction lock (`pg_advisory_xact_lock`), counts that user's sessions created in the last hour (**including failed ones**), and either inserts a session (`calls_used = 1`, status `'ok'`) or returns status `'rate_limited'`. Parallel starts are serialized, so the hourly cap cannot be exceeded.
- `charge_prompt_builder_session(p_session_id, p_user_id, p_model, p_is_paid)` returns `boolean`. In **one transaction** it claims the session (`charged = false` -> `true`), inserts the `api_usage` row and, for free users, does `users.lifetime_ai_calls + 1` in SQL (no read-then-write). `true` = charged now; `false` = already charged or session not found (nothing written). Any error rolls back all steps, including the claim.
- The edge function maps results with `mapStartResult` / `mapChargeResult` in `_shared/promptBuilder.ts` (these replaced `chargePlan` / `decideSessionStart`); anything unexpected is treated as an error.

#### Limits and charging

Constants in `_shared/limits.ts` (served to the app in the `prompt_builder` block of `get-models?v=2`: `max_calls`, `session_minutes`, `sessions_per_hour`, `goal_max_chars`):

| Limit | Value |
|-------|-------|
| Calls per session (`PROMPT_BUILDER_MAX_CALLS`) | 3 (A questions, B generate, one repair) |
| Session lifetime (`PROMPT_BUILDER_SESSION_MINUTES`) | 20 minutes |
| New sessions per user per hour (`PROMPT_BUILDER_SESSIONS_PER_HOUR`) | 5 |
| Goal length (`PROMPT_BUILDER_GOAL_MAX_CHARS`) | 600 characters |
| Questions / options per question | 5 / 6 |
| Generated `systemPrompt` / `userPrompt` | 6000 / 3000 characters (`SYSTEM_PROMPT_MAX`, `USER_PROMPT_MAX` in `src/services/promptBuilder.ts`) |

Charging rule (`handleQuestions`, `charge_prompt_builder_session`):
- A session costs **one request**, charged **once**, only after the first call A that returned at least one usable question. B and the repair never charge.
- The charge is one atomic SQL call (see above); the `api_usage` row has `ai_model: 'prompt_builder:<model>'`, `tokens_used: 0`, `request_count: 1`, and free users get `lifetime_ai_calls + 1`. Same accounting as `ai-proxy`. Pro usage counts against `PRO_MONTHLY_REQUEST_LIMIT` through the `api_usage` row.
- **Fail-closed**: if the charge RPC errors, the charge is normally rolled back (the RPC is atomic) and the questions are **not** returned; the response is `provider_error` with `session_id` and `calls_used`, so a retry in the same (still uncharged) session charges normally. If the RPC returns `false` (a concurrent retry already charged), the questions are returned without charging again.
- A failed or unparsable A (`provider_error`, `bad_model_output`) is **not charged**, but it still consumed a call slot and its session row counts toward the 5/hour limit (the row is created by `start_prompt_builder_session` before the model call).
- Retry of A reuses the same session (`session_id` in the request) and is only allowed while the session is **uncharged** and a slot for `generate` remains: at most **2 A attempts** (`checkSessionForCall(..., 'questions')`). After an A retry the session has used 2 calls, so B is the last call and **there is no repair slot**: if B's output fails validation the dialog reports `NO_REPAIR_LEFT` and saves nothing.
- Session start order: quota check (`quota_exceeded`) then `start_prompt_builder_session` (`rate_limited`; an RPC error gives `provider_error` without session). `generate` needs a session that belongs to the caller (`session_invalid` otherwise), is not expired (`session_expired`), has a free slot (`call_cap`) and is already charged. Slot use is a conditional update on the old `calls_used`, so parallel calls cannot both take the last slot.

#### Transport choice (`createBuilderTransport` in `App.tsx`)

- **Saved BYO Gemini key -> direct path** (`createDirectTransport`): for every **non-Pro** user with a saved key (a Pro user's saved key is ignored everywhere). The solve flow follows the same rule: a saved key is always used by non-Pro users and free tries are not spent while it is saved. The app calls `messages_only` (still needs a signed-in session) to get the builder messages, flattens them with `flatten_builder_messages`, and calls Gemini with `query_ai_direct(prompt, config)` using `byo_model.id` and `max_output_tokens`. No server session, no charge, no cost notice. The 3-call cap is enforced locally (slot reserved synchronously; handed back only if the `messages_only` fetch fails; it stays used if `flatten_builder_messages` fails or once Gemini was called, even on failure).
- **Otherwise -> proxy path** (`createProxyTransport`): `prompt_builder_request` with the tier model (free: `models.free_model.id`; Pro: `aiConfig.selected_model || default_pro_model`); the transport remembers `session_id`.
- Both need models loaded and a signed-in user (`builderBlockedMessage`).

#### Generated-prompt validation (`validateGenerated`, `src/services/promptBuilder.ts`)

Errors (trigger the single automatic repair, which sends `repair: { previous, errors }`):
- `systemPrompt` missing/empty, or lacking any of `EXPLANATION_START`, `EXPLANATION_END`, `SOLUTION_START`, `SOLUTION_END`; longer than 6000.
- `userPrompt` missing/empty, lacking `{CONTENT}` or `{PROBLEM}` (**case-insensitive**), or longer than 3000.

Warnings (never an error; appended to the model's `notes` and shown in the editor banner):
- `{CONTENT}`/`{PROBLEM}` inside the **system** prompt ("never filled").
- Any `{TOKEN}` that is not `CONTENT`/`PROBLEM` (case-insensitive) or an **exact, case-sensitive** match of `INTERVIEW_LANGUAGE`, `LANGUAGE`, an existing variable name or an uploaded document name (as stored): it would stay literal, because the app only fills exact-case names. So `{language}`, `{interview_language}` or `{tone}` (when `TONE` exists) warn too; the warning text says placeholders are case-sensitive.

A second invalid result after the repair ends in an error ("Nothing was saved"). The edge function itself only checks shape (`parseResult`: both strings non-empty); the marker/placeholder rules live in the app so the BYO path is validated identically.

#### Dialog driving rules (`PromptBuilderDialog.tsx`)

- The transport is created once per dialog; creation errors (e.g. token gone) show inside the dialog.
- `transport.reset()` runs **once per fresh start** (`shouldResetTransport(next)`: `loadingQuestions` with `freshStart`), from the submit handler, not an effect. A Retry of call A has `freshStart: false` and must not reset (it reuses the session).
- Guards: `inFlightRef` (no double submit), `requestRef` counter (responses from a request superseded by Start again/unmount are ignored), `savedRef` (never save twice). The repair call is chained automatically from `runGenerate`.
- The remaining-requests count is refreshed in `App.tsx`: `createBuilderTransport` wraps the proxy transport so `refreshUsageCounts()` runs after **every** `questions` call settles (success or failure, in a `finally`), for **Pro and free** users, because a failed call may still have charged or consumed a session. It refetches the subscription (and Pro usage stats). The direct BYO path has no refresh (nothing is charged).
- Save-time re-check: see below. If it fails, the generated prompt is kept in `pendingSave` and the user can save again after fixing the cause.

#### New Prompt dialog rules (`newPromptRules.ts`, `PromptListView.tsx`)

- Both buttons are disabled until the trimmed name is non-empty.
- `checkNewPrompt` (duplicate name, case-insensitive against all templates; `MAX_CUSTOM_PROMPTS` = 3) runs when either button is pressed, **before any request or cost notice**, and **again at save time** in the dialog (generation takes time and the list may have changed).
- `aiBlockedMessage` (models not loaded, not signed in, or free user without a BYO key with no free requests left) is shown as an error instead of starting.
- **Cost notice** (`costNotice`): only for free users without a BYO key: "This uses 1 of your N remaining requests." (singular-aware: "1 of your 1 remaining request.") in a confirmation shown on **every** Create-with-AI press, and again inside the dialog after "Start again" ("Starting again uses another request."). Pro users and BYO-key users get no notice. When a free user without a key has 0 requests left, `aiBlockedMessage` is shown instead of the notice and nothing starts.

#### Privacy

- The edge function stores and logs only counts and status (`calls_used`, question count, HTTP status of the provider, error names); never the goal, answers, messages or model output. Rust and the frontend modules do not log them either.
- The capability description (what the app can do with a prompt) lives **only** in the edge function (`CAPABILITIES` in `_shared/promptBuilder.ts`), not in the app bundle. User-written text is passed to the model inside a `<user_data>` block and treated as data.
- Accepted trade-off: on the BYO path the app receives the builder messages (including the capability text) from `messages_only`, so a BYO user can read them.

#### Capability-drift checklist

The builder prompt describes the app's prompt-related features. When any of these changes, update `BUILDER_CAPABILITIES_VERSION` and the capability text in `supabase/functions/_shared/promptBuilder.ts` (and its Deno test `promptBuilder_test.ts`), then redeploy `prompt-builder`:
- answer panels and rendering (Explanation markdown, Solution code/Mermaid display, markers)
- placeholders, variables, documents and their naming rules
- quiz markers (`( )`, `[ ]`, `[choose: ...]`, `[blank]`)
- live transcription (and `{INTERVIEW_LANGUAGE}`) or screenshot mode
- the custom-prompt limit (3) or the prompt length caps
- the built-in templates (the builder describes them as style examples)

#### Deployment (the feature does nothing until done)

1. Apply migrations `004_prompt_builder_sessions.sql` **and** `005_prompt_builder_functions.sql` the usual way you apply migrations (e.g. `supabase db push`). Without 005 every new session fails with `provider_error`.
2. Deploy the `prompt-builder` function and the updated `get-models` function the usual way you deploy edge functions (e.g. `supabase functions deploy prompt-builder`, then `supabase functions deploy get-models`).
3. The `OPENROUTER_API_KEY` secret that `ai-proxy` already uses must be available to `prompt-builder` (`Deno.env.get("OPENROUTER_API_KEY")`; without it every model call fails with `provider_error`). `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are used as in the other functions.
4. Older app builds ignore the new `prompt_builder` block in `get-models?v=2`; the legacy (no `v`) response is unchanged.

#### What was and was not verified

- Verified: unit tests (Vitest for validation/reducer/transports/new-prompt rules, Rust tests for `prompt_builder.rs`, Deno tests for `_shared/promptBuilder.ts` incl. `mapStartResult`/`mapChargeResult`) and browser checks of the dialog with a fake transport.
- Verified against a **throwaway `postgres:15` container**: the two SQL functions from `005` (5 starts succeed and the 6th is refused; a double charge writes one usage row; a forced failure rolls back the claim and usage; 6 concurrent starts at count 4 give exactly one success; only `service_role` has execute). The `pg_cron` statements in `004` were skipped there.
- **Not exercised:** the real Supabase project (migrations 004/005 applied there), the `supabase-js` `rpc` result shapes against the real service, the deployed edge function, real model output (prompt quality, JSON compliance, the marker rules in practice), the real Tauri app (Rust commands, direct Gemini call) and the manual UI check (closing Settings mid-run, count refresh in the real app).
- Manual smoke test after deploying: (1) free user: the cost notice appears, one question round charges once, the remaining count drops by exactly 1, B/repair do not charge; (2) Pro user: no notice, one `api_usage` row with `ai_model` `prompt_builder:<model>`; (3) BYO key (also as Pro): no server session row, no usage row, no notice, a 4th call is refused locally; (4) rate limit: a 6th session within an hour gives `rate_limited`; (5) expiry: generating after 20 minutes gives `session_expired`; (6) New Prompt dialog: buttons disabled without a name, duplicate name and a 4th custom prompt are rejected before anything is spent, a prompt that became invalid during generation is rejected at save time; (7) the saved prompt opens with the AI banner and works in a real solve; (8) check step B with the default Pro model (a reasoning model) for truncation (`bad_model_output` on a long answer would mean `max_tokens` is still too small).

#### Known small gaps

- The quota check is separate from the charge (and the quota read is not locked), so a user (free or Pro) one request below the limit can start two sessions concurrently and end one over.
- If the `users` row is missing, the free `lifetime_ai_calls` update in `charge_prompt_builder_session` matches zero rows and is a silent no-op (the `api_usage` row is still written).
- If the `rpc` call itself throws rather than returning an error, the throw is caught by the edge function's top-level catch and returned as a JSON `provider_error` with no `session_id`. The client treats it as a retryable server error (not the lost-connection rule); Retry opens a new session. This is theoretical, because postgrest-js normally returns fetch failures as `{ error }`.
- If the database commits the charge but the reply is lost, the user sees `provider_error` with a `session_id`; a retry then gets `session_invalid` (the session is already charged). The user is charged once, gets no questions, and is never double charged.
- The builder dialog closes on sign-out, and the post-call count refresh ignores its results if the signed-in user changed meanwhile.
- `usage.requests_used` in the response is approximate (read before the charge, +1 when charged); the app refetches instead of using it.
- The `004` cleanup function `cleanup_old_prompt_builder_sessions()` has no explicit grant restriction (only the `005` functions revoke `PUBLIC`/`anon`/`authenticated`).
- `AI_PROXY_CLIENT`, reused by `prompt_builder_request`, accepts invalid TLS certificates (pre-existing, shared with the proxy commands).

### UI/UX Features

#### Unified Progress Stepper

`SolveProgress` renders while loading, except during idle/error or once answer text starts streaming. Listening does not suppress capture feedback.

- **Speech only** (manual or Auto-Solve): compact `🤖 Thinking…` status, no model or prompt subtitle. The icon pulses unless reduced motion is preferred.
- **Captures:** `Extracting Chrome`, `Screenshot` or `Selected Text` → `Asking AI`, including when bundled with speech. Standalone text uses `Extract`. The asking step shows the model and prompt. The queue starts progress for the active turn and scrolls to the newest answer.
- `solveFlowType` distinguishes `audio`, `chrome`, `screenshot`, `selection`, `text` and `null`. `answerStarted` hides feedback on the first streamed text; non-streaming feedback ends when the request finishes.

#### Mermaid Diagram Rendering (System Design)

When the AI returns Mermaid diagram syntax in the SOLUTION block (System Design prompt, or any user-edited prompt), `AIResponseDisplay.tsx` renders them as interactive SVGs:

**Architecture:**
- `parseSolutionBlocks()` splits solution text into typed blocks: `'mermaid'`, `'code'`, or `'text'`
- `MermaidDiagram` React component calls `renderWithAutoFix()` (`src/services/mermaidFix.ts`) and injects the SVG via `dangerouslySetInnerHTML`
- Its render function runs `mermaid.parse()` before `mermaid.render()` — a failed `render()` leaves a "Syntax error" bomb element in `<body>`; any leftover `#id` / `#d<id>` element is removed on failure
- Mermaid is initialized with `startOnLoad: false`, `theme: 'default'`

**Auto-fix (local, no AI request):** only after the original fails to render, `fixMermaid()` applies rules cumulatively in order and returns the first variant `mermaid.parse()` accepts; a diagram that renders is never modified. Rules target what Mermaid 11 actually rejects:
- **All types:** strip prose before the diagram keyword and leftover ``` fences (a `---` frontmatter block and `%%` directives are kept); smart quotes → plain
- **Flowchart:** quote node labels (`A[LB (L7)]` → `A["LB (L7)"]`, all shapes; inner `"` → `#quot;`; a label that merely starts with `(`/`[` — `A[(x) and (y)]` — keeps the plain shape, not cylinder/circle/stadium/subroutine), quote edge labels (`|calls (REST)|` → `|"calls (REST)"|`), rename node ID `end` → `end_` (a lone `end` closing a subgraph stays)
- **Sequence:** `;` in message/note text → `,`
- **ER:** `decimal(10,2)` → `decimal`
- **Class:** generics in names/relations `Repo<T>` → `Repo~T~` (`<<interface>>` stereotypes and label text after `:` untouched)
- **State / other types:** common rules only
- Success logs `[Mermaid] Diagram had syntax errors; rendered an auto-fixed version`

**Fallback:** "Diagram couldn't be rendered", Mermaid's error on one line (`Parse error on line N: <expectation>`), the raw source, and a `📋 Copy` button (→ `✅ Copied!` for 2 s).

**Tests:** `npm test` (Vitest + jsdom, dev-only) runs `src/services/mermaidFix.test.ts` against the real `mermaid.parse`.

**CSS classes:**
- `.solution-content-mixed` — flex column layout for mixed blocks
- `.mermaid-diagram` — overflow-x scrollable container for wide diagrams
- `.mermaid-error` — red-bordered error fallback for bad diagram syntax (`.mermaid-error-header`, `.mermaid-error-title`, `.mermaid-error-msg`, `.mermaid-copy-btn`)
- `.solution-text-block` — formatted text between diagrams (headings, bullets)
- `.solution-code-block` — code blocks with syntax highlighting

**Dependencies:**
- `mermaid` npm package (imported in `AIResponseDisplay.tsx`)

#### Solve Button Mode Indicator

The "Solve" button dynamically shows the current capture mode:

- **Audio source selected**: Listen/Stop replaces Refresh; the separate Solve button shows the configured Audio shortcut and requires a draft.
- **Display source selected**: `📸 Solve` (always screenshot)
- **Chrome tab selected**: `📝 Solve` (text mode) or `📸 Solve` (screenshot mode, based on `useScreenshot` setting)
- Shows the current hotkey as compact key boxes (`<HotkeyKeys size="compact">`).

`SourceBar` renders the current `.solve-button-label`; the Audio connection phase controls the separate `.listen-button`.

#### Usage Badge (Header)

The header shows a usage badge (`quota-badge`) with units:
- **Pro**: one merged chip `📊 94/150 · 🎧 1.2/10h` (calls + audio hours) — tooltip shows calls, audio hours and reset date. (Previously two chips; merged so the header fits one row.)
- **Free**: `🎁 2/3 calls` (limit from `free_call_limit`) — tooltip shows "lifetime free calls used"
- **BYO Key**: `🔑 BYO Key` — tooltip shows "Using your own Gemini API key"

#### Usage Bar Gradient (Settings → Account)

The usage bar in the Account settings tab uses a dynamic gradient:
- ≤50%: Green (`#4CAF50` → `#81C784`)
- 51–80%: Yellow (`#FFEB3B` → `#FFC107`)
- >80%: Orange to Red (`#FF9800` → `#F44336`)

#### Capture Mode Toggle & "Ways to solve" Panel

The Capture Mode section was **removed from Settings → AI Models** (it duplicated the main toggle). The only toggle is in the **header**:

- Icon segmented control (document = Content, camera = Screenshot; `.mode-segment`, `.mode-segment-thumb`, `.mode-segment-btn`; `.header-left .mode-segment` sets 32px height), next to the app icon. Reads/writes `useScreenshot` (`localStorage('use_screenshot')`).
- **Shown only for Chrome tabs** (`isChromeTab(selectedTab)`). Hidden for Displays (always Screenshot) and Audio (no capture mode).
- Text/Content mode still attaches pictures when the question needs them (question images, charts, whiteboards, near-empty pages); see "Text extraction details".

**ⓘ button → "Ways to solve" panel** (`src/components/ModeHelp.tsx` + `.css`): always visible in the header. Opens a centred, fixed-position dialog (closes on ✕, Esc, backdrop) with four rows, each with its hotkey (`<HotkeyKeys>`), "Works with:" and a description:

| Row | Works with |
|---|---|
| 📝 Content `⌘1` | Chrome tabs only |
| 📸 Screenshot `⌘2` | Any display or Chrome tab, including apps Chrome can't open |
| 🎧 Live audio `⌘3` | System audio from calls (Zoom, Teams, Meet) — `PRO` badge for free users |
| ✂️ Selected text `⌘4` | Any app where you can highlight text, even if it hides its window from screen capture |

#### Verbal Interview Prompt (Prompts Tab)

The "Verbal Interview (Audio)" prompt has the same `📋 Duplicate` button as the other built-ins (the old `🎙️ Audio` badge and its language dialog were removed; the interview language is chosen on the Variables screen). A duplicate is a normal prompt and can be used for Live Audio like any other prompt.

#### HTML Entity Decoding

HTML entities (e.g., `&#39;`) in source titles are decoded using `DOMParser`:
- `TabDropdown.tsx`: `decodeHtmlEntities()` applied to `getSourceTitle()` and `getSourceSubtitle()`
- `App.tsx`: `decodeHtmlEntities()` applied to the status message when a source is selected

#### Refresh Button (Input Source)

The refresh button for non-Audio sources includes visual feedback:
- **Hover**: Blue border, light blue background, slight lift (`translateY(-2px)`)
- **Active/Click**: Press-down effect
- **Refreshing**: Spinning animation (`.refreshing` class with `@keyframes spin`)
- **Tooltip**: `title="Refresh Input Sources"`
- `isRefreshing` state controls disabled + animation

#### Automatic Tab Refresh

`refreshChromeTabsQuietly()` keeps the Chrome tab list current without the spinner (the manual 🔄 `fetchTabs()` still does a full refresh including displays):
- Runs (while Chrome is connected) on window `focus` and when the input dropdown opens — no periodic polling (`TabDropdown` `onOpen`); skipped while a solve is in progress (`isLoadingRef`) or another refresh is running
- Re-captures thumbnails only for new tabs or tabs whose URL changed, at most once per tab+URL (`thumbnailAttemptedRef`), since background tabs often can't be screenshotted
- Reconciles the selection with `activeTabForSelection()`: if the user switched tabs, the selection moves to its window's current active tab (`Selected: <title>`); if the window was closed, selects the default source
- `solveWithAI()` re-resolves the active tab of the selected tab's window (`get_active_chrome_tabs({ windowId })`, 2s timeout) **before sending any text or screenshot**, switching the selection if the user changed tabs — so content, the free-tier site check and `source_url` always come from the tab on screen (important for hotkey solves while the app is unfocused). On failure it falls back to the cached selection.

#### Always on Top

The app window is configured to stay on top of all other windows at all times. This is a core UX feature — the user always has the AI assistant visible while working in Chrome or other apps. Combined with stealth mode, the window floats above everything while remaining invisible to screen-sharing software.

- `alwaysOnTop: true` in `tauri.conf.json` puts the window at macOS floating level / Windows `HWND_TOPMOST`.
- **Over full-screen apps (macOS):** a full-screen app (e.g. Chrome after Ctrl+Cmd+F) lives in its own Space. `apply_macos_fullscreen_overlay()` (called in `setup`, all modes) adds `NSWindowCollectionBehaviorCanJoinAllSpaces | FullScreenAuxiliary` and clears `MoveToActiveSpace | FullScreenPrimary`, so the window joins every Space including full-screen ones. Side effects: the window follows the user to every desktop Space, and its green button no longer enters full screen itself.
- macOS (10.14+) only floats a window over **another app's** full-screen window when the app is Dock-less (accessory activation policy) **from launch**. Tauri's `setup` runs after launch, and tao launches as `.regular`, so switching to accessory in `setup` (`apply_macos_dock_hiding`) hides the Dock icon but is too late for full-screen overlay. Measured on macOS 26 (2026-10-12): windows of an app that finished launching as `.regular` never appeared over a full-screen window, even after re-applying the collection behavior, re-showing the window, or switching policy before first show. Fix: `main()` builds the app, then calls `app.set_activation_policy(ActivationPolicy::Accessory)` **before** `app.run()` when stealth is on, so tao launches the app Dock-less. Verified: the real app window is on screen in front of a full-screen window.
- In normal mode (stealth off, Dock icon visible) the window still won't appear over other apps' full-screen windows.

#### Hotkeys Settings UI

The Settings → HotKeys tab uses a grouped, compact layout:

- **3 sections**: Solve, Navigation, App — each with a section title and bordered card
- **Two-column grid** within each section for compact display
- **Compact inputs**: Smaller padding/font (`hotkey-input` class) so all hotkeys fit on one page without scrolling
- **Live preview**: each label row shows the typed (or default) hotkey as `<HotkeyKeys>` boxes, so typos are visible
- **Placeholders** come from `get_default_hotkeys` (`defaults` prop) in the typeable form (`Cmd+1`), not symbols
- Styled via `.hotkeys-panel`, `.hotkeys-section`, `.hotkeys-section-title`, `.hotkeys-two-col`, `.hotkey-field`, `.hotkey-label`, `.hotkey-input` in `App.css`

#### Hotkey Display (one format everywhere)

- `src/components/HotkeyKeys.tsx` (+ `.css`): renders a hotkey as separate key boxes joined by `+` — `[⌘] + [1]` on macOS, `[Alt] + [1]` on Windows. Props: `hotkey`, `isMac`, `size` (`normal` | `compact` for coloured buttons), optional `label` (e.g. "Hotkey:"). Used by the Solve button, ⓘ panel and Hotkeys tab preview.
- `src/services/hotkeys.ts`: `hotkeyKeys()` splits a hotkey into display keys (Mac symbols ⌘⇧⌥⌃, `Cmd`→`Ctrl` elsewhere); `formatHotkey()` is the text form for tooltips/messages and joins with `" + "` on every OS (`⌘ + 1`).
- Effective hotkeys in `App.tsx`: `hotkeys = activeHotkeys ?? defaultHotkeys` (`defaultHotkeys` from `get_default_hotkeys`). Never hardcode `Cmd+N` / `Alt+N` fallbacks in the UI.

#### Main Window Layout

Goal: maximise vertical space for the AI response.

```
[icon] [📝|📸] ⓘ           📊 42/150 · 🎧 1.2/10h  [Chrome●]  ⚙
INPUT SOURCE
[🖼 Source                       ▼] [🔄] [📝 Solve ⌘+1]
```

- Header: icon, capture toggle (Chrome tabs only), ⓘ; right side: merged usage chip, setup badge (when needed), icon-only Chrome status, settings.
- Controls card (`.top-bar`): dropdown, Refresh (Listen/Stop for Audio) and Solve.

#### Selected-text capture (`Cmd+4` / `Alt+4`)

- Rust `selection::capture()` (`src-tauri/src/selection.rs`): macOS `selected_text_via_accessibility()`, Windows `selected_text_via_uia()`, then clipboard fallback. Emits `hotkey-solve-selection` with `SelectionPayload { text, reason }`.
- On empty text, `capture_failure_reason()` picks: `no_accessibility` (macOS, `is_accessibility_granted()` false), `needs_admin` (Windows, `foreground_blocked_by_elevation()`: foreground process elevated and we aren't — UIPI blocks UIA), else `no_selection`.
- Frontend `solveSelectionWithAI(text, reason)` shows a matching message; `messageActions` adds **Open Accessibility settings** (`accessibility_permission` → `setup.grant('accessibility')`) or **Open Run as Administrator setting** (`run_as_admin_settings` → `openSettingsAt('app')`).
- Available to free users (free model, BYO-key fallback via `query_ai`); refreshes the subscription after a free call.
- The hotkey is always swallowed (see "Global hotkeys") so the keystroke never reaches the foreground app.

#### Theme / CSS notes

- `TabDropdown.css`, `PromptListView.css`, `PromptEditor.css` use theme variables (`--surface`, `--border`, `--text-primary`, `--text-secondary`, `--surface-alt`, `--stepper-active-bg`, …) — no hardcoded light colours except solid buttons/badges. Prompt Delete button has a `[data-theme="dark"]` override.
- **Global class collisions** (Vite CSS is global): `PromptListView.css` had an unused global `.dropdown-item` that could restyle the Input Source dropdown — now scoped to `.dropdown-popup .dropdown-item`. The dropdown's PRO badge is `.source-pro-badge` because `.pro-badge` belongs to the prompt list.

#### App Settings Tab (Settings → App)

The "App" tab in the Settings modal provides three app-level preferences that persist across restarts:

**Transparency Slider:**
- Range: 10% to 100% opacity
- Calls `invoke('set_window_opacity', { opacity })` on each slider change
- macOS: Sets `NSWindow.setAlphaValue()` via raw ObjC runtime
- Windows: Sets `WS_EX_LAYERED` + `SetLayeredWindowAttributes(LWA_ALPHA)` via Win32 API
- Persisted in `localStorage('window_opacity')`, applied on startup via `useEffect`

**Dark mode (switch):**
- One on/off switch "Dark mode" (on = dark), same style as the other switches on the tab; replaces the old ☀️ Light / 🌙 Dark buttons
- Sits under "Setup & Permissions" (after the checklist, above the streaming switch)
- Sets `data-theme` attribute on `document.documentElement`
- CSS uses `:root` variables for light theme, `[data-theme="dark"]` overrides for dark theme
- Dark palette: `#0a0a0f` background, `#1a1a2e` surface, `#d1d5db` text (matches website theme)
- ~20+ CSS variables extracted from hardcoded colors: `--surface`, `--border`, `--shadow`, `--input-bg`, `--stepper-bg`, `--transcript-bg`, etc.
- Persisted in `localStorage('app_theme')`, applied on startup

**Stealth Mode Toggle & Anti-Detection System:**
- **Pro Gated Feature**: Stealth Mode is available exclusively to Pro users (`isPro === true`).
  - **Pro Users**: Switch is enabled and defaults to **ON** (`true`).
  - **Free Users**: Switch is locked to **OFF** (`checked={false}` and `disabled={true}`) with a `PRO ONLY` badge and an upgrade callout.
- **High-Contrast Theme-Adaptive Switch**: The toggle switch (`.toggle-switch-slider`) features a high-contrast slate track (`#cbd5e1` in light, `#334155` in dark) with distinct slate borders (`#94a3b8` / `#475569`). In the disabled state, the track is clearly defined (`#e2e8f0` / `#1e293b`) with a muted thumb, ensuring the switch is 100% visible across both light and dark themes.
- **Unified Anti-Detection Slot**: Placed directly underneath the toggle switch:
  - **When Stealth Active (Pro)**: Green protection card confirming that **Hotkey Hiding** (swallowing shortcuts from Chrome DOM) and **Screen & System Protection** (hidden from Zoom, Teams, Meet, OS screenshots, Dock, Taskbar) are engaged, plus **Focus protection** (hotkeys show the app without taking focus from the browser). The Stealth-off and locked (free) boxes list the same three features.
  - **When Stealth Inactive (Pro)**: Amber warning card indicating that Hotkey Hiding and Screen Sharing protection are disengaged.
  - **When Free Tier**: Blue upgrade card detailing the benefits of Stealth Mode.
- **Blur Prevention**: Always active across all tiers and states (the window never pulls active OS focus, preventing `window.blur` in online tests).
- Persisted in both `localStorage('stealth_mode')` (for UI state) and `stealth.json` (for Rust startup).

**Run as Administrator (Windows only):**
- Available to **all users** (no longer Pro-gated). Toggle calls `set_run_as_admin`; status from `get_admin_status` (`run_as_admin`, `is_elevated`); "Restart Now" when saved but not elevated.
- Needed when the window being read for Selected-text capture runs elevated (UIPI blocks UI Automation) — the `needs_admin` failure message links here.

**Tauri Commands:**

| Command | Signature | Description |
|---------|-----------|-------------|
| `set_window_opacity` | `(opacity: f64) → ()` | Set window transparency (0.1–1.0) |
| `set_stealth_mode` | `(enabled: bool) → ()` | Toggle stealth protections + save preference |
| `get_stealth_status` | `() → StealthStatus` | Read live stealth status (`swallowing_active`, `blur_prevention_active`, `macos_accessibility_granted`) |
| `request_accessibility` | `() → bool` | Trigger native macOS Accessibility permission prompt via `AXIsProcessTrustedWithOptions`; if still not granted, opens the Accessibility pane (the prompt appears only once per app) |
| `refresh_stealth_status` | `() → StealthStatus` | Dynamically re-check accessibility and activate event swallowing without restarting the app |

**CSS Classes:**
- `.app-settings-group` — Setting group with bottom border separator
- `.app-settings-label` / `.app-settings-desc` — Setting name and description
- `.opacity-slider-row` / `.opacity-slider` / `.opacity-value` — Transparency slider layout
- `.theme-toggle-group` / `.theme-toggle-btn` — Light/Dark toggle buttons
- `.stealth-toggle-row` / `.toggle-switch` / `.toggle-switch-slider` — Theme-adaptive toggle switch with explicit light/dark contrast and `.disabled` states

#### Custom Prompt Management

Custom prompts (up to 3) support full CRUD:

- **Create**: `+ New Prompt` button → name dialog offering **Create manually** (opens the prompt editor after creation, `onEditPrompt(newId)` in `confirmCreateNew`) or **Create with AI** (AI-written prompt, see "AI Prompt Builder" above)
- **Selection:** a radio control and Active badge identify the current prompt. Edit and More actions do not change the active prompt.
- **Edit** stays visible. **More actions** offers Rename/Delete for custom prompts or Duplicate/Restore to default for built-ins. The menu opens upward near the bottom of Settings. Escape dismisses it. Delete and restore require confirmation.
- Implementation in `src/components/PromptListView.tsx`

#### Chrome Tab Empty Title Fallback

When a Chrome tab is selected but its title is empty (e.g., page still loading), the status message falls back to displaying the URL instead of showing an empty "Selected:" message:

```javascript
const rawTitle = source.title?.trim() || (source as any).url || 'Unknown';
```

This handles the case when "Open Chrome" launches a new Chrome window and auto-selects a tab before the page title has loaded.

### Production Edge Functions

App 2.0.0 uses `billingRequest` in `src/services/supabase.ts` to call `-v2` endpoints (`-v2-test` only in development with `VITE_STRIPE_TEST=true`). It never falls back to the legacy Rust billing commands. See **Early Pro renewal** for Stripe webhook cutover requirements.

### Build Configuration

- **`src-tauri/.taurignore`**: Excludes `resources/audio_recorder_bin` from Tauri's dev file watcher. Without this, the Swift helper binary compiled by `build.rs` triggers an infinite rebuild loop during `npm run tauri dev` (Tauri detects the binary change → restarts cargo → compiles binary → repeat).
- **`src-tauri/tauri.conf.json`**:
  - `macOS.minimumSystemVersion` set to `"11.0"` (Big Sur, required for ScreenCaptureKit audio recording)
  - Bundle targets: `"all"` (builds all platform-appropriate bundles — DMG on macOS, NSIS `.exe` + MSI on Windows)
  - **Windows NSIS installer**: Configured at `bundle.windows.nsis` with `installMode: "both"` (user chooses per-user or per-machine at install time). Produces `CrackingInterview_2.0.0_x64-setup.exe`. Note: Tauri v2 does not support `oneClick` or `allowElevation` NSIS properties (v1 only).
  - **MSI installer**: Auto-generated by Tauri via WiX. Produces `CrackingInterview_2.0.0_x64_en-US.msi`. Better for enterprise/GPO deployment.
- **`package.json`**: `author: "Cracking Interview LLC"`, `license: "UNLICENSED"`
- **`.gitignore`**: Includes `notarize.sh` (contains Apple Developer credentials)
- **App window**: `alwaysOnTop: true` configured in `tauri.conf.json`

**Build commands:**
```bash
# macOS (universal binary — Intel + Apple Silicon):
APPLE_SIGNING_IDENTITY="Developer ID Application: Cracking Interview LLC (7JTN2XW63J)" \
  npm run tauri build -- --target universal-apple-darwin

# Windows:
npm run tauri build
# Output: src-tauri/target/release/bundle/nsis/*.exe + msi/*.msi
```

**Release scripts** (preferred over running the steps by hand):
- `scripts/build-macos.sh` — 7 steps: universal build → codesign `.app` (hardened runtime) → create DMG with Applications shortcut → style DMG window → sign DMG → `notarytool submit --wait` → `stapler staple`. Reads the version from `tauri.conf.json`; works in `/tmp/cracking-dmg-build`.
- `scripts/build-windows.ps1` — builds the NSIS installer, signs the app `.exe` and the installer with SSL.com eSigner (CodeSignTool), then verifies both signatures. Credentials come from env vars (e.g. `SSL_USERNAME`) or interactive prompts.

### Code Cleanup (Release Readiness)

All debug logging has been removed for the release build:
- Removed all `console.log` statements from `App.tsx` and component files
- Removed the `frontend_log` command and all its frontend calls
- Free and Pro limits moved to `_shared/limits.ts` and served via `get-models?v=2` (`free_call_limit`, `pro_request_limit`, `pro_audio_seconds_limit`, `audio_session_max_seconds`); removed the unused record-to-file audio path (`start/stop/is_audio_recording`, `query_ai_via_proxy_with_audio`, `is_live_transcribing`, MP3 encoding, `hound`/`mp3lame-encoder`) and dead TS helpers (`checkAIQuota`, `getSession`, `getUser`, `getDefaultSystemPrompt`, `LIVE_CONVERSATION_SYSTEM_PROMPT`)
- Removed the unused Google OAuth flow (`google_oauth.rs`, `oauth_server.rs`, `.env` loading), legacy audio-to-Gemini direct commands, and their crates (`tiny_http`, `sha2`, `rand`, `urlencoding`, `dotenv`)
- Kept only critical error logs (`console.error`) for production debugging
- Removed commented-out code and unused imports
- Cleaned unused variables

### macOS Code Signing & Notarization

The app is signed with an Apple Developer ID certificate for distribution outside the Mac App Store.

**Certificate:**
- Identity: `Developer ID Application: Cracking Interview LLC (7JTN2XW63J)`
- Team ID: `7JTN2XW63J`
- Hardened runtime enabled (`flags=0x10000(runtime)`)

**Build command (universal binary — Intel + Apple Silicon):**
```bash
APPLE_SIGNING_IDENTITY="Developer ID Application: Cracking Interview LLC (7JTN2XW63J)" \
  npm run tauri build -- --target universal-apple-darwin
```

**Prerequisite (one-time):**
```bash
rustup target add x86_64-apple-darwin
```

**Output files:**
- `.app`: `src-tauri/target/universal-apple-darwin/release/bundle/macos/CrackingInterview.app`
- `.dmg`: `src-tauri/target/universal-apple-darwin/release/bundle/dmg/CrackingInterview_2.0.0_universal.dmg`

**Verify universal binary:**
```bash
lipo -archs <path-to-app>/Contents/MacOS/cracking-interview
# Expected: x86_64 arm64
```

**Notarization:**
- Submit via `xcrun notarytool submit` with `--wait` flag
- After acceptance, staple ticket via `xcrun stapler staple`
- Requires App-Specific Password for `notarytool` authentication
- **Note:** First notarization from a new Developer ID account can take up to ~6 days (Apple Developer Forums confirmed). Subsequent notarizations take 5-15 minutes.

**Verification:**
```bash
codesign -dv --verbose=2 <path-to-app> 2>&1 | grep Authority
spctl -a -vv <path-to-app>
```

Detailed commands and credentials in `md/QUICK_REFERENCE.md`. Progress tracking in `md/LLC_APPROVAL_GUIDE.md`.

### Website (crackinginterview.org)

The public website is hosted on Cloudflare and managed via a separate GitHub repository at `/Users/nsalehvaziri/Desktop/CrackingInterview-Website/`.

**Pages:**
- `index.html` — Homepage with dark theme, features, "How It Works" with app screenshots, plans comparison, download buttons (Mac/Windows)
- `guide.html` — User guide with step-by-step instructions, app screenshots, hotkey table, Free vs Pro comparison, troubleshooting
- `privacy.html` — Privacy Policy (privacy-first design, no analytics/telemetry, audio/screenshot data not retained)
- `terms.html` — Terms of Service (user responsibility for compliance, no refunds, 18+ age, indemnification, class action waiver)
- `style.css` — Shared dark theme stylesheet used by all pages

**Design:**
- Dark theme (`#0a0a0f` background) matching modern SaaS aesthetics
- Glassmorphism navbar with app icon logo
- App screenshots from the actual app in "How It Works" and Guide sections
- Proper SVG icons: Apple logo (download button), Windows logo (download button), Chrome logo (requirements)
- Responsive for mobile
- No company name, state, or third-party service names mentioned in legal docs (redacted for privacy)

**Key legal points:**
- User is solely responsible for compliance with interview policies and applicable laws
- All sales final, no refunds
- Audio/screen recording consent is user's responsibility
- AI-generated content not guaranteed accurate
- 18+ age requirement
- Subscription managed through the app (not website)

## Build + run

Frontend:

- `npm run dev`
- `npm run build`

Tauri:

- `npm run tauri dev`
- `npm run tauri build`

## Quick manual / MCP test via browser (dev URL)

When running in dev mode, Tauri points to the Vite dev server:

- **Dev URL**: `http://127.0.0.1:1420/` (see `src-tauri/tauri.conf.json` → `build.devUrl`)

This is useful for quick UI iteration and automated checks:

- **Manual check**: open the dev URL in a normal browser and validate UI behavior.
- **MCP-driven check**: if you have an MCP browser driver (e.g. Playwright/Chrome automation), you can load the dev URL and interact with the UI to verify flows end-to-end.

Notes:

- The URL only works **if the dev server is running** (typically via `npm run tauri dev` or `npm run dev`).
- Some functionality (global hotkey, OS display capture permissions) requires the native Tauri context; for those, prefer `npm run tauri dev`.

## Known technical debt / refactor targets

- **App.tsx is doing a lot**: UI + state + prompt editing + Auth state + subscription logic. Settings tabs (`src/components/settings/`), main-screen JSX (`src/components/main/`), pure helpers (`src/services/inputSources.ts`, `conversationHistory.ts`, `proxyQuota.ts`, `sessionToken.ts`) and auth/subscription (`useAuth` / `useSubscription`) are split out. What remains in App is logic with timers, listeners and requests; next candidates, lowest risk first:
  - `useHotkeys()` / app-settings hook (global hotkey listeners, hotkey save/reset, stealth/admin status)
  - `useAiSettings()` hook (model config, saved Gemini key, BYO rules)
  - `useCdpSources()` hook
  - `useLiveTranscription()` hook
  - `useSolveFlow()` hook
- **WS mode CDP commands use incrementing IDs** (`AtomicU64 MSG_ID`) with a `oneshot` channel map for response routing. HTTP mode still uses fixed IDs per-request (single command per temporary WS connection, no concurrency issue).
- **Test vs Production Edge Functions**: Production functions are now active (no `-test` suffix). Test-mode copies still exist as separate deployments. Consider consolidating to a single function with environment variable switching.
- **Corporate VPN workarounds**: Auth and some API calls go through Rust backend to bypass SSL inspection issues. This adds complexity but is necessary for some enterprise environments.
- **Mermaid auto-fix is rule-based**: common AI syntax mistakes are repaired locally (no AI retry, by design); anything the rules can't fix shows a readable error with the source and a Copy button.
- **Missing base schema migrations**: `users` / `api_usage` tables and the `handle_new_user` trigger are not versioned in `supabase/migrations/`.
- **Windows stealth off-screen approach**: The off-screen window position trick (-30000, -30000) works but multi-monitor setups with unusual configurations (e.g., very large negative-coordinate monitors) could theoretically conflict. Tested and working on standard multi-monitor setups.
