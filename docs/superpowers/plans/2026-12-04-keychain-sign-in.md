# Keychain Sign-In ("Keep me signed in") Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The user stays signed in across launches, restarts and watchdog relaunches. The Supabase refresh token is kept in the OS secret store (macOS Keychain / Windows Credential Manager). The password is never stored again, and the old plain-text password is deleted.

**Architecture:** A small Rust module stores and reads secrets through the `keyring` crate, limited to a fixed allowlist of names. A new Rust command refreshes the session (`grant_type=refresh_token`), using the same VPN-safe client as `supabase_sign_in`. On launch, `useAuth` reads the refresh token from the keychain, refreshes it through Rust, and writes the session to the same localStorage key everything already reads. It then signs in through the existing `signin` path. Every token rotation (sign-in, supabase-js `TOKEN_REFRESHED`) writes the new refresh token back to the keychain.

**Tech Stack:** Rust (`keyring` 3, Tauri 2 commands, reqwest 0.12), React + TypeScript, Vitest, `cargo test`.

**Spec:** none. Source: the user's decisions in this session ("plan it, keep me signed in on by default"), plus the assessment that the password sits in plain text in localStorage (`cracking_interview_remembered_password`, `SignInForm.tsx:53`).

## Global Constraints

- **Secret store:** `keyring = { version = "3", features = ["apple-native", "windows-native"] }`. Service name `com.crackinginterview.app` (the bundle identifier). Allowed account name: `supabase_refresh_token` only (user declined moving the Gemini key). Any other name → `Err("unknown secret")`.
- **Never stored:** the password, anywhere. On every launch, remove the localStorage keys `cracking_interview_remembered_password` and `cracking_interview_remember_me`. The email stays remembered (`cracking_interview_remembered_email`, unchanged).
- **Checkbox:** "Remember me" becomes **"Keep me signed in"**, **checked by default**. The choice persists in localStorage `cracking_interview_keep_signed_in` (`'false'` only when unchecked; missing = on).
- **Checked:** after a successful sign-in, save the refresh token. On launch, sign in automatically. **Unchecked:** delete the keychain token after sign-in; launch shows Sign In (today's behaviour).
- **Sign Out** deletes the keychain token. The next launch shows Sign In.
- **Restore failures:**
  - `invalid_grant`, or any 400/401 from the refresh → delete the token and show Sign In, with no error message.
  - Network or other error → keep the token (the next launch retries) and show Sign In with `Couldn't restore your session. Please sign in.`
  - Keychain read error (e.g. the user denied the macOS prompt) → show Sign In with no message. **Never** fall back to storing the token in localStorage.
- **No flash of the Sign In screen:** `authLoading` stays `true` until the restore attempt ends.
- **Rotation:** Supabase refresh tokens are single-use. Every new session (Rust refresh result, Sign In result, the listener's `TOKEN_REFRESHED`/`SIGNED_IN`) saves its `refresh_token` while "Keep me signed in" is on.
- **Logging:** no token, password or key value in any log, Rust or TS. Only lengths and outcomes.
- **Out of scope:** the Windows desktop worker (isolated WebView profile) is unchanged. So are server code and the sign-up flow.
- **Do not `git add` anything under `docs/superpowers/` or `.superpowers/`, and do not stage `graphify-out/`.**
- Every task ends with `npm test`, `npx tsc --noEmit`, and `cargo test` + `cargo build` (no new warnings) passing.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Rotation race:** supabase-js auto-refresh rotates the token while the app runs. The new token must reach the keychain, or the next launch's restore fails with `invalid_grant` and the user is silently signed out. Pinned by `listener_token_refresh_saves_new_refresh_token` (Task 2).
2. **Unchecked or Sign Out leaves no token behind:** a token left in the store would auto-sign-in someone who chose not to stay signed in. Pinned by `sign_in_unchecked_deletes_token` and `sign_out_deletes_token` (Task 2).
3. **Network failure keeps the token:** offline at launch must not sign the user out permanently. Pinned by `restore_network_error_keeps_token` (Task 2).
4. **Allowlist:** the secret commands must not become a general keychain reader or writer for the WebView. Pinned by `secret_name_allowlist` (Task 1).
5. **Legacy password removed** even when the user never signs in again. Pinned by `migrate_removes_legacy_password` (Task 2, run on mount).

---

### Task 1: Rust secret store and refresh command

**Files:** Create `src-tauri/src/auth_store.rs` (with `#[cfg(test)]` tests). Modify `src-tauri/Cargo.toml` (`keyring`) and `src-tauri/src/main.rs` (`mod auth_store;`, register four commands).

**Interfaces (produces):**
```rust
pub fn check_secret_name(name: &str) -> Result<&'static str, String>; // allowlist → canonical name
#[tauri::command] fn secret_get(name: String) -> Result<Option<String>, String>;   // None when absent
#[tauri::command] fn secret_set(name: String, value: String) -> Result<(), String>;
#[tauri::command] fn secret_delete(name: String) -> Result<(), String>;            // absent = Ok
pub enum RefreshError { Invalid, Other(String) }                                   // Invalid = 400/401
pub fn classify_refresh_status(status: u16) -> Option<RefreshError>;               // None = success (2xx)
#[tauri::command] async fn supabase_refresh_session(refresh_token: String) -> Result<serde_json::Value, String>;
// Ok = the same JSON shape as supabase_sign_in (access_token, refresh_token, expires_in, user).
// Err("invalid_grant") for 400/401; Err("❌ Session refresh failed: …") otherwise.
```

- [ ] **Step 1: Failing tests:**
  - `secret_name_allowlist`: `supabase_refresh_token` → Ok; `""`, `"other"`, `"gemini_api_key"` and `"supabase_refresh_token "` → Err.
  - `classify_refresh_status`: 200 → None; 400 and 401 → `Invalid`; 500 and 429 → `Other`.
- [ ] **Step 2:** `cargo test auth_store` → FAIL.
- [ ] **Step 3: Implement.**
  - Each secret command: `keyring::Entry::new("com.crackinginterview.app", name)`. `keyring::Error::NoEntry` maps to `Ok(None)` for get and `Ok(())` for delete.
  - The refresh POSTs `{SUPABASE_URL}/auth/v1/token?grant_type=refresh_token` with body `{"refresh_token": …}` and the same headers and client options as `supabase_sign_in`. Reuse its URL and anon-key constants; move them to module-level `const`s if needed.
- [ ] **Step 4:** `cargo test`, `cargo build` → pass, no new warnings.
- [ ] **Step 5: Commit** `feat(auth): OS keychain secret store and session refresh command`.

### Task 2: Keep me signed in

**Files:** Create `src/services/authPersistence.ts` (+ `.test.ts`). Modify `src/services/supabase.ts`, `src/hooks/useAuth.ts` (+ `useAuth.test.tsx`), `src/components/SignInForm.tsx` (+ a test) and `docs/AI_PROJECT_GUIDE.md`.

**Interfaces:**
- Consumes: Task 1 commands (`secret_get` / `secret_set` / `secret_delete` with `{ name }` / `{ name, value }`, and `supabase_refresh_session` with `{ refreshToken }`).
- Produces:
```ts
export const KEEP_SIGNED_IN_KEY = 'cracking_interview_keep_signed_in';
export function keepSignedIn(): boolean;                  // default true; try/catch storage
export function setKeepSignedIn(on: boolean): void;
export function migrateLegacyCredentials(): void;         // removes remembered_password + remember_me
export function saveRefreshToken(token: string): Promise<void>;   // no-op for ''; swallows + logs (no value)
export function deleteRefreshToken(): Promise<void>;
export type RestoreResult = { kind: 'restored' } | { kind: 'none' } | { kind: 'failed'; message: string };
export async function restoreSession(deps?: { invoke?: typeof invoke }): Promise<RestoreResult>;
// reads the token → refresh → stores the session (sessionFromAuthResponse) → saves the rotated token
// supabase.ts:
export function sessionFromAuthResponse(result: any): Session;    // builds the Session object
export function storeSession(session: Session): void;             // writes the localStorage key + fire-and-forget setSession
```

- [ ] **Step 1: Failing tests.** Mock `@tauri-apps/api/core` `invoke`, with an in-memory map for the secret commands.
  - `keep_signed_in_defaults_true_and_persists`
  - `migrate_removes_legacy_password`: both legacy keys gone; email key untouched.
  - `restore_without_token_returns_none`: the refresh is never called.
  - `restore_success_stores_session_and_saves_rotated_token`: the localStorage auth key holds the new `access_token`; the keychain holds the new `refresh_token`.
  - `restore_invalid_grant_deletes_token`: result `none`.
  - `restore_network_error_keeps_token`: result `failed` with `Couldn't restore your session. Please sign in.`; the token is still stored.
  - `restore_keychain_error_returns_none`
  - `useAuth.test.tsx`:
    - `launch_with_keep_signed_in_restores_and_signs_in`: `onSignedIn` is called with source `'signin'`; `authLoading` is true until the restore ends.
    - `launch_with_keep_signed_in_off_skips_restore`
    - `listener_token_refresh_saves_new_refresh_token`
    - `sign_out_deletes_token`
  - SignInForm (`renderToStaticMarkup`):
    - `keep_signed_in_checked_by_default_and_password_not_prefilled`: label "Keep me signed in"; checkbox `checked`; a legacy `remembered_password` in localStorage does not appear in the markup.
  - `sign_in_unchecked_deletes_token`: test the submit handler logic via an exported pure helper `afterSignIn(rememberChoice: boolean, refreshToken: string)` in `authPersistence.ts`. Checked → `setKeepSignedIn(true)` and save; unchecked → `setKeepSignedIn(false)` and delete.
- [ ] **Step 2:** `npx vitest run` on the new and changed tests → FAIL.
- [ ] **Step 3: Implement.**
  - `signInViaTauri` uses `sessionFromAuthResponse` + `storeSession` (same behaviour as today).
  - `useAuth` mount effect: `migrateLegacyCredentials()`, then keep today's `localStorage.removeItem(AUTH_STORAGE_KEY)`. Then, if `keepSignedIn()`, `await restoreSession()`:
    - `restored` → `signInFromStoredSession()`.
    - `failed` → expose `restoreMessage` (new return field; App shows it on the auth screen through the existing `message` state).
    - Finally, `setAuthLoading(false)`.
  - The listener saves `session.refresh_token` on every event with a session while `keepSignedIn()`.
  - `signOut` calls `deleteRefreshToken()` before clearing state.
  - SignInForm:
    - Drop the password pre-fill and the password writes.
    - The checkbox state starts from `keepSignedIn()`.
    - On success, `afterSignIn(keep, result.session?.refresh_token ?? '')`.
- [ ] **Step 4: Docs:** in `docs/AI_PROJECT_GUIDE.md`, add an auth section covering: the keychain names, launch restore and its failure rules, rotation saving, Sign Out, the legacy password removal, the macOS ad-hoc signing prompt note, and the removed "Remember me" password behaviour.
- [ ] **Step 5:** `npm test`, `npx tsc --noEmit`, `cargo test` → pass.
- [ ] **Step 6: Commit** `feat(auth): keep me signed in via OS keychain; stop storing the password`.

**Not verifiable here (the user tests):**
- Sign in with the box checked, quit, and relaunch: you're signed in.
- Leave the app open for more than 1 hour, then quit and relaunch: still signed in (rotation).
- Sign out, then relaunch: Sign In screen.
- Uncheck the box, sign in, then relaunch: Sign In screen.
- Turn off Wi-Fi and relaunch: message shown. Turn Wi-Fi back on and relaunch: signed in.
- A watchdog relaunch keeps you signed in.
- Windows Credential Manager shows a `com.crackinginterview.app` entry.
- On ad-hoc-signed macOS builds, each rebuild may ask "allow access to keychain". With the Developer ID build it should ask at most once.
