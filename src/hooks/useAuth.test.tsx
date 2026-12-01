import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { renderHook } from './testing/renderHook';

type Listener = (event: string, session: unknown) => void | Promise<void>;
let listener: Listener | null = null;
const unsubscribe = vi.fn();
const supabaseSignOut = vi.fn();
vi.mock('../services/supabase', () => ({
  onAuthStateChange: (cb: Listener) => {
    listener = cb;
    return { data: { subscription: { unsubscribe } } };
  },
  signOut: () => supabaseSignOut(),
}));

import { useAuth, type SignedInInfo } from './useAuth';

const STORAGE_KEY = 'sb-uudwpcjxbwtszhhcgybj-auth-token';
const session = (id: string, token = 'tok') => ({ access_token: token, user: { id, email: `${id}@x.com` } });

function setup() {
  const calls = { signedIn: [] as SignedInInfo[], signedOut: 0 };
  let onSignedIn = (info: SignedInInfo) => { calls.signedIn.push(info); };
  const onSignedOut = () => { calls.signedOut++; };
  // Each render binds its own callback, so a hook that kept the first render's opts would call the old one.
  const h = renderHook(() => {
    const cb = onSignedIn;
    return useAuth({ onSignedIn: (i) => cb(i), onSignedOut });
  });
  return { ...h, calls, setOnSignedIn: (f: typeof onSignedIn) => { onSignedIn = f; } };
}

const emit = async (event: string, s: unknown) => {
  await act(async () => { await listener!(event, s); });
};

beforeEach(() => {
  listener = null;
  unsubscribe.mockReset();
  supabaseSignOut.mockReset();
  supabaseSignOut.mockResolvedValue({ error: null });
  localStorage.clear();
});

describe('useAuth', () => {
  it('startup_clears_stored_session_and_stops_loading', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session('A')));
    const { result } = setup();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(result.current.authLoading).toBe(false);
    expect(result.current.authUser).toBeNull();
  });

  it('listener_signed_in_sets_user_and_calls_on_signed_in', async () => {
    const { result, calls } = setup();
    await emit('SIGNED_IN', session('A', 't1'));
    expect(result.current.authUser?.id).toBe('A');
    expect(result.current.authUserIdRef.current).toBe('A');
    expect(calls.signedIn).toHaveLength(1);
    expect(calls.signedIn[0]).toMatchObject({ user: { id: 'A' }, accessToken: 't1', source: 'listener' });
  });

  it('duplicate_signed_in_for_same_user_is_ignored', async () => {
    const { calls } = setup();
    await emit('SIGNED_IN', session('A'));
    await emit('SIGNED_IN', session('A'));
    expect(calls.signedIn).toHaveLength(1);
    await emit('TOKEN_REFRESHED', session('A'));
    expect(calls.signedIn).toHaveLength(2);
  });

  it('listener_signed_out_clears_user_and_calls_on_signed_out', async () => {
    const { result, calls } = setup();
    await emit('SIGNED_IN', session('A'));
    await emit('SIGNED_OUT', null);
    expect(result.current.authUser).toBeNull();
    expect(result.current.authUserIdRef.current).toBeNull();
    expect(calls.signedOut).toBe(1);
    // After sign-out the same user signing in again is processed.
    await emit('SIGNED_IN', session('A'));
    expect(calls.signedIn).toHaveLength(2);
  });

  it('listener_uses_latest_callbacks', async () => {
    const { rerender, calls, setOnSignedIn } = setup();
    const second: SignedInInfo[] = [];
    setOnSignedIn((i) => { second.push(i); });
    rerender();
    await emit('SIGNED_IN', session('A'));
    expect(second).toHaveLength(1);
    expect(calls.signedIn).toHaveLength(0);
  });

  it('sign_in_from_stored_session', async () => {
    const { result, calls } = setup();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session('A', 't')));
    await act(async () => { await result.current.signInFromStoredSession(); });
    expect(result.current.authUser?.id).toBe('A');
    expect(result.current.authUserIdRef.current).toBe('A');
    expect(calls.signedIn[0]).toMatchObject({ user: { id: 'A' }, accessToken: 't', source: 'signin' });
  });

  it('sign_in_without_stored_session_does_nothing', async () => {
    const { result, calls } = setup();
    await act(async () => { await result.current.signInFromStoredSession(); });
    expect(result.current.authUser).toBeNull();
    expect(calls.signedIn).toHaveLength(0);
  });

  it('sign_in_with_invalid_json_does_not_throw', async () => {
    const { result, calls } = setup();
    localStorage.setItem(STORAGE_KEY, '{not json');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => { await result.current.signInFromStoredSession(); });
    err.mockRestore();
    expect(result.current.authUser).toBeNull();
    expect(calls.signedIn).toHaveLength(0);
  });

  it('sign_out_clears_user_then_calls_on_signed_out', async () => {
    const { result, calls } = setup();
    await emit('SIGNED_IN', session('A'));
    await act(async () => { await result.current.signOut(); });
    expect(supabaseSignOut).toHaveBeenCalledTimes(1);
    expect(result.current.authUser).toBeNull();
    expect(result.current.authUserIdRef.current).toBeNull();
    expect(calls.signedOut).toBe(1);
  });

  it('sign_out_failure_rejects_and_keeps_user', async () => {
    const { result, calls } = setup();
    await emit('SIGNED_IN', session('A'));
    supabaseSignOut.mockRejectedValue(new Error('boom'));
    let caught: unknown;
    await act(async () => { await result.current.signOut().catch(e => { caught = e; }); });
    expect(String(caught)).toContain('boom');
    expect(result.current.authUser?.id).toBe('A');
    expect(calls.signedOut).toBe(0);
  });

  it('unmount_unsubscribes_listener', () => {
    const { unmount } = setup();
    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});
