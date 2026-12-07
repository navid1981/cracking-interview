/**
 * "Keep me signed in": the Supabase refresh token lives in the OS secret store
 * in the app's config folder (`session-token.json`, owner-only) via Rust commands — not the OS keychain,
 * which prompted on macOS (user decision). The password is never stored.
 * Never log token values.
 */
import { invoke } from '@tauri-apps/api/core';
import { sessionFromAuthResponse, storeSession } from './supabase';

export const KEEP_SIGNED_IN_KEY = 'cracking_interview_keep_signed_in';
const REFRESH_TOKEN_NAME = 'supabase_refresh_token';
const RESTORE_FAILED_MESSAGE = "Couldn't restore your session. Please sign in.";

/**
 * The token known to be stored. The auth listener fires with the same token on every window
 * show/hide, so unchanged tokens are not written again.
 */
let lastSavedToken: string | null = null;

/** Default on; only an explicit uncheck turns it off. */
export function keepSignedIn(): boolean {
  try {
    return localStorage.getItem(KEEP_SIGNED_IN_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setKeepSignedIn(on: boolean): void {
  try {
    if (on) localStorage.removeItem(KEEP_SIGNED_IN_KEY);
    else localStorage.setItem(KEEP_SIGNED_IN_KEY, 'false');
  } catch {
    // storage unavailable: the default (on) applies
  }
}

/** Removes the plain-text password that old versions saved for "Remember me". */
export function migrateLegacyCredentials(): void {
  try {
    localStorage.removeItem('cracking_interview_remembered_password');
    localStorage.removeItem('cracking_interview_remember_me');
  } catch {
    // ignore
  }
}

export async function saveRefreshToken(token: string): Promise<void> {
  if (!token || token === lastSavedToken) return;
  try {
    await invoke('secret_set', { name: REFRESH_TOKEN_NAME, value: token });
    lastSavedToken = token;
  } catch (e) {
    console.warn('[Auth] Could not save the session:', String(e));
  }
}

export async function deleteRefreshToken(): Promise<void> {
  lastSavedToken = null;
  try {
    await invoke('secret_delete', { name: REFRESH_TOKEN_NAME });
  } catch (e) {
    console.warn('[Auth] Could not remove the saved session:', String(e));
  }
}

/** Called after a successful Sign In with the checkbox state. */
export async function afterSignIn(keep: boolean, refreshToken: string): Promise<void> {
  setKeepSignedIn(keep);
  if (keep) await saveRefreshToken(refreshToken);
  else await deleteRefreshToken();
}

export type RestoreResult = { kind: 'restored' } | { kind: 'none' } | { kind: 'failed'; message: string };

/**
 * Launch restore: stored refresh token → new session via Rust → stored where the app reads it.
 * invalid token → deleted ('none'); network/other error → token kept ('failed');
 * store unreadable → 'none'.
 */
export async function restoreSession(): Promise<RestoreResult> {
  let token: string | null;
  try {
    token = await invoke<string | null>('secret_get', { name: REFRESH_TOKEN_NAME });
  } catch (e) {
    console.warn('[Auth] Saved session not readable:', String(e));
    return { kind: 'none' };
  }
  if (!token) return { kind: 'none' };
  lastSavedToken = token;

  let result: { access_token?: string; refresh_token?: string; user?: unknown };
  try {
    result = await invoke('supabase_refresh_session', { refreshToken: token });
  } catch (e) {
    if (String(e) === 'invalid_grant') {
      await deleteRefreshToken();
      return { kind: 'none' };
    }
    console.warn('[Auth] Session restore failed:', String(e));
    return { kind: 'failed', message: RESTORE_FAILED_MESSAGE };
  }
  if (!result?.access_token || !result.user) return { kind: 'failed', message: RESTORE_FAILED_MESSAGE };

  storeSession(sessionFromAuthResponse(result));
  await saveRefreshToken(result.refresh_token || '');
  return { kind: 'restored' };
}

const AUTH_STORAGE_KEY = 'sb-uudwpcjxbwtszhhcgybj-auth-token';
/** supabase-js renews ~90 s before expiry when its network works; this only steps in after that. */
const RENEW_MARGIN_SECS = 60;

export type RenewResult = 'none' | 'fresh' | 'refreshed' | 'invalid' | 'failed';

/**
 * Renews the access token through the VPN-safe Rust command when it expires within 60 s.
 * supabase-js renews inside the WebView, which corporate SSL inspection can block; without this
 * the access token expired after an hour and AI requests failed.
 * 'invalid' = the refresh token was rejected (caller signs out); 'failed' = try again later.
 */
export async function refreshSessionIfExpiring(nowSecs = Math.floor(Date.now() / 1000)): Promise<RenewResult> {
  let session: { refresh_token?: string; expires_at?: number } | null = null;
  try {
    session = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) || 'null');
  } catch {
    session = null;
  }
  if (!session?.refresh_token) return 'none';
  if (typeof session.expires_at === 'number' && session.expires_at - nowSecs > RENEW_MARGIN_SECS) return 'fresh';

  let result: { access_token?: string; refresh_token?: string; user?: unknown };
  try {
    result = await invoke('supabase_refresh_session', { refreshToken: session.refresh_token });
  } catch (e) {
    if (String(e) === 'invalid_grant') return 'invalid';
    console.warn('[Auth] Session renewal failed:', String(e));
    return 'failed';
  }
  if (!result?.access_token || !result.user) return 'failed';
  storeSession(sessionFromAuthResponse(result));
  if (keepSignedIn()) await saveRefreshToken(result.refresh_token || '');
  return 'refreshed';
}
