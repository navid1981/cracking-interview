import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { renderHook, deferred } from './testing/renderHook';
import type { ModelConfig } from '../services/modelConfig';
import type { UserSubscription, UsageStats } from '../services/supabase';

const getUserSubscription = vi.fn();
const getUsageStats = vi.fn();
vi.mock('../services/supabase', () => ({
  getUserSubscription: (...a: unknown[]) => getUserSubscription(...a),
  getUsageStats: (...a: unknown[]) => getUsageStats(...a),
}));

import { isProStatus, useSubscription } from './useSubscription';

const config = { pro_request_limit: 150, pro_audio_seconds_limit: 36000 } as ModelConfig;
const sub = (status: UserSubscription['subscription_status'], lifetime = 0) =>
  ({ id: 'A', subscription_status: status, lifetime_ai_calls: lifetime } as UserSubscription);
const stats = (used: number): UsageStats => ({
  requests_used: used, requests_limit: 150, audio_seconds_used: 0, audio_seconds_limit: 36000,
  period_start: new Date('2026-11-01'), period_end: new Date('2026-12-01'),
});

function setup(userId: string | null = 'A', cfg: ModelConfig | null = config) {
  const authUserIdRef = { current: userId };
  const getModelConfig = vi.fn(async () => cfg);
  const h = renderHook(() => useSubscription({ authUserIdRef, getModelConfig }));
  return { ...h, authUserIdRef, getModelConfig };
}

beforeEach(() => {
  getUserSubscription.mockReset();
  getUsageStats.mockReset();
});

describe('isProStatus', () => {
  it('is_pro_status', () => {
    expect(isProStatus({ subscription_status: 'active' })).toBe(true);
    expect(isProStatus({ subscription_status: 'cancelling' })).toBe(true);
    expect(isProStatus({ subscription_status: 'inactive' })).toBe(false);
    expect(isProStatus(null)).toBe(false);
    expect(isProStatus(undefined)).toBe(false);
  });
});

describe('useSubscription', () => {
  it('load_for_user_sets_subscription_and_stats', async () => {
    getUserSubscription.mockResolvedValue(sub('active'));
    getUsageStats.mockResolvedValue(stats(3));
    const { result } = setup();
    await act(async () => { await result.current.loadForUser('A'); });
    expect(result.current.subscription?.subscription_status).toBe('active');
    expect(result.current.usageStats?.requests_used).toBe(3);
    expect(result.current.isPro).toBe(true);
    expect(getUsageStats).toHaveBeenCalledWith('A', expect.anything(), { requests: 150, audioSeconds: 36000 });
  });

  it('load_for_user_uses_given_config_promise', async () => {
    getUserSubscription.mockResolvedValue(sub('active'));
    getUsageStats.mockResolvedValue(stats(1));
    const { result, getModelConfig } = setup();
    await act(async () => { await result.current.loadForUser('A', Promise.resolve(config)); });
    expect(getModelConfig).not.toHaveBeenCalled();
    expect(result.current.usageStats?.requests_used).toBe(1);
  });

  it('load_without_config_leaves_stats_null', async () => {
    getUserSubscription.mockResolvedValue(sub('inactive'));
    const { result } = setup('A', null);
    await act(async () => { await result.current.loadForUser('A'); });
    expect(result.current.subscription).not.toBeNull();
    expect(result.current.usageStats).toBeNull();
    expect(getUsageStats).not.toHaveBeenCalled();
  });

  it('refresh_drops_result_after_user_change', async () => {
    const d = deferred<UserSubscription>();
    getUserSubscription.mockReturnValue(d.promise);
    const { result, authUserIdRef } = setup('A');
    let p!: Promise<void>;
    act(() => { p = result.current.refreshUsageCounts(); });
    authUserIdRef.current = 'B';
    await act(async () => { d.resolve(sub('active')); await p; });
    expect(result.current.subscription).toBeNull();
    expect(result.current.subscriptionRef.current).toBeNull();
  });

  it('refresh_for_free_user_skips_usage_stats', async () => {
    getUserSubscription.mockResolvedValue(sub('inactive', 3));
    const { result } = setup();
    await act(async () => { await result.current.refreshUsageCounts(); });
    expect(result.current.subscription?.lifetime_ai_calls).toBe(3);
    expect(getUsageStats).not.toHaveBeenCalled();
  });

  it('refresh_without_user_does_nothing', async () => {
    const { result } = setup(null);
    await act(async () => { await result.current.refreshUsageCounts(); });
    expect(getUserSubscription).not.toHaveBeenCalled();
  });

  it('apply_proxy_usage_updates_requests_used', async () => {
    getUserSubscription.mockResolvedValue(sub('active'));
    getUsageStats.mockResolvedValue(stats(3));
    const { result } = setup();
    await act(async () => { await result.current.loadForUser('A'); });
    getUserSubscription.mockClear();
    await act(async () => { await result.current.applyProxyUsage({ requests_used: 4, is_paid: true }); });
    expect(result.current.usageStats?.requests_used).toBe(4);
    expect(getUserSubscription).not.toHaveBeenCalled();
  });

  it('apply_proxy_usage_refetches_free_subscription', async () => {
    getUserSubscription.mockResolvedValue(sub('inactive', 3));
    const { result } = setup();
    await act(async () => { await result.current.applyProxyUsage({ requests_used: 3, is_paid: false }); });
    expect(getUserSubscription).toHaveBeenCalledWith('A');
    expect(result.current.subscription?.lifetime_ai_calls).toBe(3);
  });

  it('apply_proxy_usage_ignores_refetch_after_user_change', async () => {
    const d = deferred<UserSubscription>();
    getUserSubscription.mockReturnValue(d.promise);
    const { result, authUserIdRef } = setup('A');
    let p!: Promise<void>;
    act(() => { p = result.current.applyProxyUsage({ requests_used: 1, is_paid: false }); });
    authUserIdRef.current = 'B';
    await act(async () => { d.resolve(sub('inactive', 1)); await p; });
    expect(result.current.subscription).toBeNull();
  });

  it('apply_proxy_usage_without_stats_keeps_null', async () => {
    const { result } = setup();
    await act(async () => { await result.current.applyProxyUsage({ requests_used: 5, is_paid: true }); });
    expect(result.current.usageStats).toBeNull();
  });

  it('ref_follows_state_and_refresh', async () => {
    getUserSubscription.mockResolvedValue(sub('inactive', 1));
    const { result } = setup();
    await act(async () => { await result.current.loadForUser('A'); });
    expect(result.current.subscriptionRef.current).toBe(result.current.subscription);
    const next = sub('inactive', 2);
    getUserSubscription.mockResolvedValue(next);
    await act(async () => { await result.current.refreshUsageCounts(); });
    expect(result.current.subscriptionRef.current).toBe(next);
  });

  it('clear_resets_everything', async () => {
    getUserSubscription.mockResolvedValue(sub('active'));
    getUsageStats.mockResolvedValue(stats(3));
    const { result } = setup();
    await act(async () => { await result.current.loadForUser('A'); });
    act(() => result.current.clear());
    expect(result.current.subscription).toBeNull();
    expect(result.current.usageStats).toBeNull();
    expect(result.current.subscriptionRef.current).toBeNull();
  });

  it('load_stats_if_missing_keeps_existing', async () => {
    getUsageStats.mockResolvedValue(stats(9));
    const { result } = setup();
    await act(async () => { result.current.loadStatsIfMissing('A', config); await Promise.resolve(); });
    expect(result.current.usageStats?.requests_used).toBe(9);
  });
});
