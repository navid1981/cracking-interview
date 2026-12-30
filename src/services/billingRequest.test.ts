import { afterEach, expect, it, vi } from 'vitest';
import { billingRequest, EDGE_FUNCTION_URL } from './supabase';

vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({}) }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  [true, 'false', '-v2'],
  [true, 'true', '-v2-test'],
  [false, 'true', '-v2'],
  [false, undefined, '-v2'],
] as const)('routes billing with DEV=%s and VITE_STRIPE_TEST=%s to %s', async (dev, test, suffix) => {
  vi.stubEnv('DEV', dev);
  vi.stubEnv('VITE_STRIPE_TEST', test);
  const request = vi.fn(async () => Response.json({ url: 'https://billing.stripe.com/session' }));
  vi.stubGlobal('fetch', request);
  for (const endpoint of ['create-checkout', 'create-billing-portal', 'renew-subscription'] as const) {
    await billingRequest(endpoint, 'session');
    expect(request).toHaveBeenLastCalledWith(`${EDGE_FUNCTION_URL}/${endpoint}${suffix}`,
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer session' }) }));
  }
});

it('never falls back to anonymous v1 billing on failure', async () => {
  const request = vi.fn(async () => Response.json({ error: 'Unauthorized' }, { status: 401 }));
  vi.stubGlobal('fetch', request);
  await expect(billingRequest('create-checkout', '')).rejects.toThrow('sign in');
  await expect(billingRequest('create-checkout', 'expired')).rejects.toThrow('Unauthorized');
  expect(request).toHaveBeenCalledTimes(1);
});
