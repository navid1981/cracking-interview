import { describe, expect, it } from 'vitest';
import { checkProxyQuota } from './proxyQuota';
import type { UserSubscription, UsageStats } from './supabase';

const sub = (status: UserSubscription['subscription_status'], lifetime = 0) =>
  ({ subscription_status: status, lifetime_ai_calls: lifetime } as UserSubscription);
const stats = (used: number): UsageStats => ({
  requests_used: used, requests_limit: 150, audio_seconds_used: 0, audio_seconds_limit: 36000,
  period_start: new Date('2026-11-01'), period_end: new Date('2026-12-01'),
});
const base = { usageStats: null, geminiApiKey: undefined, freeCallLimit: 4 };

describe('checkProxyQuota', () => {
  it('not_signed_in', () => {
    expect(checkProxyQuota({ ...base, subscription: null })).toEqual({ allowed: false, reason: 'Not signed in' });
  });
  it('pro_under_quota', () => {
    expect(checkProxyQuota({ ...base, subscription: sub('active'), usageStats: stats(10) })).toEqual({ allowed: true });
  });
  it('pro_over_quota', () => {
    const s = stats(150);
    expect(checkProxyQuota({ ...base, subscription: sub('active'), usageStats: s })).toEqual({
      allowed: false,
      reason: `Monthly quota exceeded (150 requests). Resets on ${s.period_end.toLocaleDateString()}`,
    });
  });
  it('pro_without_stats', () => {
    expect(checkProxyQuota({ ...base, subscription: sub('active') })).toEqual({ allowed: true });
  });
  it('pro_with_saved_key_ignores_it', () => {
    expect(checkProxyQuota({ ...base, subscription: sub('active'), geminiApiKey: 'k' })).toEqual({ allowed: true });
  });
  it('cancelling_counts_as_pro', () => {
    expect(checkProxyQuota({ ...base, subscription: sub('cancelling', 99) })).toEqual({ allowed: true });
  });
  it('free_with_saved_key', () => {
    expect(checkProxyQuota({ ...base, subscription: sub('inactive', 0), geminiApiKey: 'k' })).toEqual({ allowed: true, useBYOKey: true });
  });
  it('free_exhausted', () => {
    expect(checkProxyQuota({ ...base, subscription: sub('inactive', 4) })).toEqual({
      allowed: false,
      reason: 'Free trial expired (4 lifetime calls used). Add your own Gemini API key or subscribe to continue.',
    });
  });
  it('free_under_limit', () => {
    expect(checkProxyQuota({ ...base, subscription: sub(null, 3) })).toEqual({ allowed: true });
  });
});
