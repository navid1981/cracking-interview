import { beforeEach, describe, expect, it, vi } from 'vitest';

// In-memory keychain + a scripted refresh behind the Tauri commands.
const keychain = new Map<string, string>();
let keychainFails = false;
let refresh: (token: string) => Promise<unknown> = async () => { throw new Error('not set'); };
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args: Record<string, string>) => {
    if (cmd.startsWith('secret_') && keychainFails) throw new Error('keychain denied');
    if (cmd === 'secret_get') return keychain.get(args.name) ?? null;
    if (cmd === 'secret_set') { keychain.set(args.name, args.value); return null; }
    if (cmd === 'secret_delete') { keychain.delete(args.name); return null; }
    if (cmd === 'supabase_refresh_session') return refresh(args.refreshToken);
    throw new Error(`unexpected ${cmd}`);
  }),
}));
// The real supabase.ts builds a client at import; give it a harmless fake.
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ auth: { setSession: () => Promise.resolve({}), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } }),
}));

import {
  afterSignIn, deleteRefreshToken, keepSignedIn, migrateLegacyCredentials, refreshSessionIfExpiring, restoreSession, saveRefreshToken, setKeepSignedIn,
} from './authPersistence';
import { invoke } from '@tauri-apps/api/core';

const setCalls = () => (invoke as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter(c => c[0] === 'secret_set').length;

const NAME = 'supabase_refresh_token';
const STORAGE_KEY = 'sb-uudwpcjxbwtszhhcgybj-auth-token';
const authResponse = (access: string, refreshToken: string) => ({
  access_token: access, refresh_token: refreshToken, expires_in: 3600, user: { id: 'U', email: 'u@x.com' },
});

beforeEach(() => {
  keychain.clear();
  keychainFails = false;
  localStorage.clear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('authPersistence', () => {
  it('keep_signed_in_defaults_true_and_persists', () => {
    expect(keepSignedIn()).toBe(true);
    setKeepSignedIn(false);
    expect(keepSignedIn()).toBe(false);
    setKeepSignedIn(true);
    expect(keepSignedIn()).toBe(true);
  });

  it('migrate_removes_legacy_password', () => {
    localStorage.setItem('cracking_interview_remembered_password', 'secret');
    localStorage.setItem('cracking_interview_remember_me', 'true');
    localStorage.setItem('cracking_interview_remembered_email', 'u@x.com');
    migrateLegacyCredentials();
    expect(localStorage.getItem('cracking_interview_remembered_password')).toBeNull();
    expect(localStorage.getItem('cracking_interview_remember_me')).toBeNull();
    expect(localStorage.getItem('cracking_interview_remembered_email')).toBe('u@x.com');
  });

  it('restore_without_token_returns_none', async () => {
    const spy = vi.fn();
    refresh = spy;
    expect(await restoreSession()).toEqual({ kind: 'none' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('restore_success_stores_session_and_saves_rotated_token', async () => {
    keychain.set(NAME, 'r1');
    refresh = async (t) => { expect(t).toBe('r1'); return authResponse('a2', 'r2'); };
    expect(await restoreSession()).toEqual({ kind: 'restored' });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).access_token).toBe('a2');
    expect(keychain.get(NAME)).toBe('r2');
  });

  it('restore_invalid_grant_deletes_token', async () => {
    keychain.set(NAME, 'r1');
    refresh = async () => { throw 'invalid_grant'; };
    expect(await restoreSession()).toEqual({ kind: 'none' });
    expect(keychain.has(NAME)).toBe(false);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('restore_network_error_keeps_token', async () => {
    keychain.set(NAME, 'r1');
    refresh = async () => { throw '❌ Session refresh failed: dns error'; };
    expect(await restoreSession()).toEqual({ kind: 'failed', message: "Couldn't restore your session. Please sign in." });
    expect(keychain.get(NAME)).toBe('r1');
  });

  it('restore_keychain_error_returns_none', async () => {
    keychainFails = true;
    const spy = vi.fn();
    refresh = spy;
    expect(await restoreSession()).toEqual({ kind: 'none' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('unchanged_token_is_not_written_again', async () => {
    // Every keychain write can show a macOS permission prompt (unsigned builds); the auth
    // listener fires on every show/hide of the window with the same token.
    await deleteRefreshToken();
    const before = setCalls();
    await saveRefreshToken('same');
    await saveRefreshToken('same');
    await saveRefreshToken('same');
    expect(setCalls() - before).toBe(1);
    await saveRefreshToken('rotated');
    expect(setCalls() - before).toBe(2);
  });

  it('token_is_written_again_after_delete', async () => {
    await saveRefreshToken('t1');
    await deleteRefreshToken();
    const before = setCalls();
    await saveRefreshToken('t1');
    expect(setCalls() - before).toBe(1);
    expect(keychain.get(NAME)).toBe('t1');
  });

  it('restored_token_is_not_written_again_by_the_listener', async () => {
    keychain.set(NAME, 'r1');
    refresh = async () => authResponse('a2', 'r2');
    await restoreSession();
    const before = setCalls();
    await saveRefreshToken('r2');
    expect(setCalls() - before).toBe(0);
  });

  it('sign_in_checked_saves_token', async () => {
    await afterSignIn(true, 'r9');
    expect(keepSignedIn()).toBe(true);
    expect(keychain.get(NAME)).toBe('r9');
  });

  it('sign_in_unchecked_deletes_token', async () => {
    keychain.set(NAME, 'old');
    await afterSignIn(false, 'r9');
    expect(keepSignedIn()).toBe(false);
    expect(keychain.has(NAME)).toBe(false);
  });

  describe('refreshSessionIfExpiring', () => {
    const NOW = 1_000_000;
    const stored = (expiresAt: number, refreshToken = 'r1') =>
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ access_token: 'a1', refresh_token: refreshToken, expires_at: expiresAt, user: { id: 'U' } }));
    const refreshCalls = () => (invoke as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter(c => c[0] === 'supabase_refresh_session').length;

    it('no_session_does_nothing', async () => {
      const before = refreshCalls();
      expect(await refreshSessionIfExpiring(NOW)).toBe('none');
      expect(refreshCalls()).toBe(before);
    });

    it('fresh_token_is_left_alone', async () => {
      stored(NOW + 600);
      const before = refreshCalls();
      expect(await refreshSessionIfExpiring(NOW)).toBe('fresh');
      expect(refreshCalls()).toBe(before);
    });

    it('expiring_token_is_renewed_and_saved', async () => {
      stored(NOW + 30, 'r1');
      refresh = async (t) => { expect(t).toBe('r1'); return authResponse('a2', 'r2'); };
      expect(await refreshSessionIfExpiring(NOW)).toBe('refreshed');
      expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).access_token).toBe('a2');
      expect(keychain.get(NAME)).toBe('r2');
    });

    it('expired_token_is_renewed_but_not_saved_when_keep_signed_in_is_off', async () => {
      setKeepSignedIn(false);
      stored(NOW - 100, 'r1');
      refresh = async () => authResponse('a3', 'r3');
      expect(await refreshSessionIfExpiring(NOW)).toBe('refreshed');
      expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).access_token).toBe('a3');
      expect(keychain.has(NAME)).toBe(false);
    });

    it('rejected_token_reports_invalid', async () => {
      stored(NOW + 10);
      refresh = async () => { throw 'invalid_grant'; };
      expect(await refreshSessionIfExpiring(NOW)).toBe('invalid');
    });

    it('network_error_keeps_the_session', async () => {
      stored(NOW + 10);
      refresh = async () => { throw '❌ Session refresh failed: dns error'; };
      expect(await refreshSessionIfExpiring(NOW)).toBe('failed');
      expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).access_token).toBe('a1');
    });
  });
});
