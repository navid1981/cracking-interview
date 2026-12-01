import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { getUsageStats, getUserSubscription, type UserSubscription, type UsageStats } from '../services/supabase';
import type { ModelConfig } from '../services/modelConfig';

/** Pro users include 'active' and 'cancelling' (paid until the period ends). */
export function isProStatus(sub: Pick<UserSubscription, 'subscription_status'> | null | undefined): boolean {
  return sub?.subscription_status === 'active' || sub?.subscription_status === 'cancelling';
}

/** `usage` block returned by the ai-proxy after a solve. */
export interface ProxyUsage {
  requests_used: number;
  /** Missing is treated as free (re-fetch), as before. */
  is_paid?: boolean;
}

/** Usage stats need the server-provided Pro limits; without config they stay unknown. */
async function loadUsageStats(
  userId: string,
  sub: UserSubscription | null,
  config: ModelConfig | null,
): Promise<UsageStats | null> {
  if (!config) return null;
  return getUsageStats(userId, sub, {
    requests: config.pro_request_limit,
    audioSeconds: config.pro_audio_seconds_limit,
  });
}

/**
 * Subscription + usage stats for the signed-in user. `refreshUsageCounts` and the
 * re-fetch in `applyProxyUsage` re-check `authUserIdRef` before writing, so a late
 * result for a previous user is dropped. `loadForUser`, `loadStatsIfMissing` and the
 * `requests_used` update in `applyProxyUsage` are not guarded (same as before the hook).
 */
export function useSubscription(opts: {
  authUserIdRef: MutableRefObject<string | null>;
  getModelConfig: () => Promise<ModelConfig | null>;
}) {
  const [subscription, setSubscriptionState] = useState<UserSubscription | null>(null);
  const subscriptionRef = useRef<UserSubscription | null>(null);
  const [usageStats, setUsageStats] = useState<UsageStats | null>(null);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  // Hotkey handlers read the ref; keep it in sync with state.
  useEffect(() => {
    subscriptionRef.current = subscription;
  }, [subscription]);

  const setSubscription = (sub: UserSubscription | null) => {
    setSubscriptionState(sub);
    subscriptionRef.current = sub;
  };

  const loadForUser = async (userId: string, config?: Promise<ModelConfig | null>) => {
    const sub = await getUserSubscription(userId);
    setSubscription(sub);
    setUsageStats(await loadUsageStats(userId, sub, await (config ?? optsRef.current.getModelConfig())));
    return sub;
  };

  const refreshUsageCounts = async () => {
    const userId = optsRef.current.authUserIdRef.current;
    if (!userId) return;
    try {
      const sub = await getUserSubscription(userId);
      if (!sub || optsRef.current.authUserIdRef.current !== userId) return;
      setSubscription(sub);
      if (isProStatus(sub)) {
        const stats = await loadUsageStats(userId, sub, await optsRef.current.getModelConfig());
        if (stats && optsRef.current.authUserIdRef.current === userId) setUsageStats(stats);
      }
    } catch {
      // best effort
    }
  };

  const applyProxyUsage = async (usage: ProxyUsage) => {
    setUsageStats(prev => prev ? { ...prev, requests_used: usage.requests_used } : prev);
    // Free users: lifetime_ai_calls changed on the server.
    const userId = optsRef.current.authUserIdRef.current;
    if (!usage.is_paid && userId) {
      const updated = await getUserSubscription(userId);
      if (updated && optsRef.current.authUserIdRef.current === userId) setSubscription(updated);
    }
  };

  const clear = () => {
    setSubscription(null);
    setUsageStats(null);
  };

  const loadStatsIfMissing = (userId: string, config: ModelConfig) => {
    void loadUsageStats(userId, subscriptionRef.current, config).then(stats => {
      if (stats) setUsageStats(prev => prev ?? stats);
    });
  };

  return {
    subscription,
    subscriptionRef,
    usageStats,
    setUsageStats,
    isPro: isProStatus(subscription),
    loadForUser,
    refreshUsageCounts,
    applyProxyUsage,
    clear,
    loadStatsIfMissing,
  };
}
