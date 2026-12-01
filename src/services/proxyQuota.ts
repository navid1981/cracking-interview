import { isProStatus } from '../hooks/useSubscription';
import type { UserSubscription, UsageStats } from './supabase';

/**
 * Whether a solve may go through the AI proxy (quota remaining).
 * `useBYOKey` = a non-Pro user with a saved Gemini key calls Gemini directly.
 */
export function checkProxyQuota({ subscription, usageStats, geminiApiKey, freeCallLimit }: {
  subscription: UserSubscription | null;
  usageStats: UsageStats | null;
  geminiApiKey: string | undefined;
  freeCallLimit: number;
}): { allowed: boolean; reason?: string; useBYOKey?: boolean } {
  if (!subscription) {
    return { allowed: false, reason: 'Not signed in' };
  }

  const isPaid = isProStatus(subscription);

  if (isPaid) {
    // Paid user - check monthly quota
    if (usageStats && usageStats.requests_used >= usageStats.requests_limit) {
      return { 
        allowed: false, 
        reason: `Monthly quota exceeded (${usageStats.requests_limit} requests). Resets on ${usageStats.period_end.toLocaleDateString()}`
      };
    }
    return { allowed: true };
  } else {
    const lifetimeUsed = subscription.lifetime_ai_calls || 0;
    // A saved Gemini key is always used by non-Pro users (free tries are not spent while it is saved).
    if (geminiApiKey) {
      return { allowed: true, useBYOKey: true };
    }
    if (lifetimeUsed >= freeCallLimit) {
      return { 
        allowed: false, 
        reason: `Free trial expired (${freeCallLimit} lifetime calls used). Add your own Gemini API key or subscribe to continue.`
      };
    }
    return { allowed: true };
  }
}
