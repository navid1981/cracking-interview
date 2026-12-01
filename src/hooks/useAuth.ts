import { useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { onAuthStateChange, signOut as supabaseSignOut } from '../services/supabase';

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
  const callbacksRef = useRef(opts);
  callbacksRef.current = opts;

  useEffect(() => {
    // On app start: always clear the session so the user lands on Sign In.
    // "Remember me" only pre-fills credentials — it does NOT auto-login.
    localStorage.removeItem(AUTH_STORAGE_KEY);
    setAuthLoading(false);

    // Sign-in is primarily handled by signInFromStoredSession (called from the Sign In form);
    // this listener is a backup for token refresh events.
    let lastProcessedUserId: string | null = null;

    const { data: { subscription } } = onAuthStateChange(async (event, session) => {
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
      subscription.unsubscribe();
    };
  }, []);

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
    await supabaseSignOut();
    setAuthUser(null);
    authUserIdRef.current = null;
    callbacksRef.current.onSignedOut();
  };

  return { authUser, authUserIdRef, authLoading, signInFromStoredSession, signOut };
}
