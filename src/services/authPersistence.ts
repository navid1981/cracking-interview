/**
 * "Keep me signed in": the Supabase refresh token lives in the OS secret store
 * (macOS Keychain / Windows Credential Manager) via Rust commands. The password is never stored.
 * Never log token values.
 */
import { invoke } from '@tauri-apps/api/core';
import { sessionFromAuthResponse, storeSession } from './supabase';

export const KEEP_SIGNED_IN_KEY = 'cracking_interview_keep_signed_in';
const REFRESH_TOKEN_NAME = 'supabase_refresh_token';
const RESTORE_FAILED_MESSAGE = "Couldn't restore your session. Please sign in.";

/**
 * The token known to be in the keychain. Each keychain write can show a macOS permission prompt
 * (unsigned builds), and the auth listener fires with the same token on every window show/hide.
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
    console.warn('[Auth] Could not save the session to the keychain:', String(e));
  }
}

export async function deleteRefreshToken(): Promise<void> {
  lastSavedToken = null;
  try {
    await invoke('secret_delete', { name: REFRESH_TOKEN_NAME });
  } catch (e) {
    console.warn('[Auth] Could not remove the session from the keychain:', String(e));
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
 * Launch restore: keychain refresh token → new session via Rust → stored where the app reads it.
 * invalid token → deleted ('none'); network/other error → token kept ('failed');
 * keychain unreadable → 'none' (never falls back to localStorage).
 */
export async function restoreSession(): Promise<RestoreResult> {
  let token: string | null;
  try {
    token = await invoke<string | null>('secret_get', { name: REFRESH_TOKEN_NAME });
  } catch (e) {
    console.warn('[Auth] Keychain not readable:', String(e));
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
