import { useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { onAuthStateChange, signOut as supabaseSignOut } from '../services/supabase';
import {
  deleteRefreshToken, keepSignedIn, migrateLegacyCredentials, refreshSessionIfExpiring, restoreSession, saveRefreshToken,
} from '../services/authPersistence';

const SUPABASE_URL = 'https://uudwpcjxbwtszhhcgybj.supabase.co';
/** localStorage key where supabase-js keeps the session. */
const AUTH_STORAGE_KEY = `sb-${SUPABASE_URL.split('//')[1].split('.')[0]}-auth-token`;

export interface SignedInInfo {
  user: User;
  accessToken: string;
  /** 'listener' = supabase auth event (token refresh etc.), 'signin' = the Sign In form. */
  source: 'listener' | 'signin';
}

/**
 * Signed-in user + auth lifecycle. The auth listener is registered once, so the
 * callbacks are kept in a ref and always called in their latest version.
 */
export function useAuth(opts: {
  onSignedIn: (info: SignedInInfo) => Promise<void> | void;
  onSignedOut: () => void;
}) {
  const [authUser, setAuthUser] = useState<User | null>(null);
  const authUserIdRef = useRef<string | null>(null);
  authUserIdRef.current = authUser?.id ?? null;
  const [authLoading, setAuthLoading] = useState(true);
  /** Shown on the Sign In screen when a "Keep me signed in" restore failed (e.g. offline). */
  const [restoreMessage, setRestoreMessage] = useState<string | null>(null);
  const callbacksRef = useRef(opts);
  callbacksRef.current = opts;

  useEffect(() => {
    // On app start: drop any stale WebView session; "Keep me signed in" restores a fresh one
    // from the app's data folder (authPersistence). Old versions' plain-text password is removed.
    migrateLegacyCredentials();
    localStorage.removeItem(AUTH_STORAGE_KEY);
    let cancelled = false;
    if (keepSignedIn()) {
      restoreSession()
        .then(async (r) => {
          if (cancelled) return;
          if (r.kind === 'restored') await signInFromStoredSession();
          else if (r.kind === 'failed') setRestoreMessage(r.message);
        })
        .catch((e) => console.error('[Auth] Restore error:', String(e)))
        .finally(() => { if (!cancelled) setAuthLoading(false); });
    } else {
      setAuthLoading(false);
    }

    // Sign-in is primarily handled by signInFromStoredSession (called from the Sign In form);
    // this listener is a backup for token refresh events.
    let lastProcessedUserId: string | null = null;

    const { data: { subscription } } = onAuthStateChange(async (event, session) => {
      // Refresh tokens are single-use: keep the newest one for the next launch.
      if (session?.refresh_token && keepSignedIn()) void saveRefreshToken(session.refresh_token);

      // Skip duplicate SIGNED_IN for the same user
      if (event === 'SIGNED_IN' && session?.user?.id === lastProcessedUserId) return;

      setAuthUser(session?.user || null);
      authUserIdRef.current = session?.user?.id ?? null;

      if (session?.user) {
        lastProcessedUserId = session.user.id;
        await callbacksRef.current.onSignedIn({ user: session.user, accessToken: session.access_token, source: 'listener' });
      } else {
        lastProcessedUserId = null;
        callbacksRef.current.onSignedOut();
      }
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, []);

  // While signed in: renew the access token through the VPN-safe Rust route before it expires
  // (every 30 s and when the window becomes visible). A rejected refresh token signs out.
  const signedInId = authUser?.id ?? null;
  useEffect(() => {
    if (!signedInId) return;
    let busy = false;
    let stopped = false;
    const check = async () => {
      if (busy || stopped) return;
      busy = true;
      try {
        const r = await refreshSessionIfExpiring();
        if (r === 'invalid' && !stopped) {
          localStorage.removeItem(AUTH_STORAGE_KEY);
          await deleteRefreshToken();
          setAuthUser(null);
          authUserIdRef.current = null;
          callbacksRef.current.onSignedOut();
        }
      } catch (e) {
        console.error('[Auth] Renewal check error:', String(e));
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(check, 30_000);
    const onVisible = () => { if (document.visibilityState === 'visible') void check(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [signedInId]);

  /** The Sign In form bypasses the supabase-js client, so read the stored session ourselves. */
  const signInFromStoredSession = async () => {
    const storedSession = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!storedSession) return;
    try {
      const session = JSON.parse(storedSession);
      setAuthUser(session.user);
      authUserIdRef.current = session.user?.id ?? null;
      if (session.user?.id) {
        await callbacksRef.current.onSignedIn({ user: session.user, accessToken: session.access_token, source: 'signin' });
      }
    } catch (e) {
      console.error('[App] Failed to parse stored session:', e);
    }
  };

  /** Throws what the Supabase sign-out throws; state is cleared only on success. */
  const signOut = async () => {
    await deleteRefreshToken();
    await supabaseSignOut();
    setAuthUser(null);
    authUserIdRef.current = null;
    callbacksRef.current.onSignedOut();
  };

  return { authUser, authUserIdRef, authLoading, restoreMessage, signInFromStoredSession, signOut };
}
