// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ComponentProps } from 'react';
import AccountSettingsTab from './AccountSettingsTab';
import { usageBarBackground } from './usageBar';

type Props = ComponentProps<typeof AccountSettingsTab>;

const noop = () => {};
const base: Props = {
  email: 'java@x.com',
  isPaidUser: false,
  usageStats: null,
  freeCallsUsed: 2,
  freeCallLimit: 4,
  freeCallLimitLabel: 4,
  proRequestLimitLabel: 150,
  proAudioHoursLabel: 10,
  proModelNames: 'Model A, Model B',
  hasStripeCustomer: false,
  isSubscribing: false,
  onSubscribe: noop,
  onManageSubscription: noop,
  onSignOut: noop,
};
const render = (p: Partial<Props> = {}) => renderToStaticMarkup(<AccountSettingsTab {...base} {...p} />);

describe('usageBarBackground', () => {
  it('usage_bar_background_thresholds', () => {
    const green = 'linear-gradient(90deg, #4caf50, #66bb6a)';
    const amber = 'linear-gradient(90deg, #66bb6a, #ffc107)';
    const red = 'linear-gradient(90deg, #ff9800, #f44336)';
    expect(usageBarBackground(0)).toBe(green);
    expect(usageBarBackground(49.9)).toBe(green);
    expect(usageBarBackground(50)).toBe(amber);
    expect(usageBarBackground(79.9)).toBe(amber);
    expect(usageBarBackground(80)).toBe(red);
    expect(usageBarBackground(100)).toBe(red);
  });
});

describe('AccountSettingsTab', () => {
  const paid = {
    isPaidUser: true, hasStripeCustomer: true,
    onRenew: async () => ({ processing: true as const }),
    usageStats: {
      requests_used: 150, requests_limit: 150, audio_seconds_used: 0, audio_seconds_limit: 36000,
      period_start: new Date(Date.now() - 86400000), period_end: new Date(Date.now() + 86400000),
    },
  };

  it('offers early renewal for either limit, without replacing management', () => {
    expect(render(paid)).toContain('Renew early');
    expect(render(paid)).toContain('Manage Subscription');
    expect(render(paid)).not.toContain('$15');
    const audio = { ...paid.usageStats, requests_used: 149, audio_seconds_used: 36000 };
    expect(render({ ...paid, usageStats: audio })).toContain('Renew early');
    expect(render({ ...paid, usageStats: { ...audio, audio_seconds_used: 35999 } })).not.toContain('Renew early');
  });

  it('does not offer a charge for free, expired, cancelling or listening accounts', () => {
    expect(render({ ...paid, isPaidUser: false })).not.toContain('Renew early');
    expect(render({ ...paid, usageStats: { ...paid.usageStats, period_end: new Date(0) } })).not.toContain('Renew early');
    expect(render({ ...paid, cancelling: true })).toContain('Resume your subscription');
    expect(render({ ...paid, audioActive: true })).toContain('Stop listening');
    const overdue = render({ ...paid, isPaidUser: false, pastDue: true });
    expect(overdue).toContain('Manage Subscription');
    expect(overdue).not.toContain('Subscribe to Pro');
  });

  it('shows a renewal failure as an alert beside the retry button', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const root = createRoot(host);
    const onRenew = vi.fn().mockRejectedValue(new Error('Invoice changed'));
    try {
      act(() => root.render(<AccountSettingsTab {...base} {...paid} onRenew={onRenew} />));
      await act(async () => { host.querySelector('button')!.click(); });
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('Invoice changed');
      expect(host.querySelector('button')?.disabled).toBe(false);
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it('opens Stripe in one click and allows reopening without resetting usage', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const root = createRoot(host);
    const start = paid.usageStats.period_start.toISOString();
    const onRenew = vi.fn(async () => ({ url: 'https://checkout.stripe.com/test' }));
    const click = (text: string) => act(async () => {
      Array.from(host.querySelectorAll('button')).find(b => b.textContent === text)!.click();
    });
    try {
      act(() => root.render(<AccountSettingsTab {...base} {...paid} onRenew={onRenew} />));
      await click('Renew early');
      expect(onRenew).toHaveBeenCalledWith(start);
      expect(host.textContent).toContain('won’t roll over');
      expect(host.textContent).not.toContain('Pay $');
      await click('Check or reopen Stripe');
      expect(onRenew).toHaveBeenCalledTimes(2);
      expect(host.textContent).toContain('Complete payment in Stripe');
      expect(host.textContent).toContain('150 / 150 requests');
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it('free_user_shows_lifetime_usage_and_upgrade', () => {
    const html = render();
    expect(html).toContain('</svg> Free Tier');
    expect(html).toContain('AI Calls (Lifetime):');
    expect(html).toContain('2 / 4 lifetime free calls used');
    expect(html).toContain('</svg> Upgrade to Pro');
    expect(html).toContain('</svg> Subscribe to Pro');
    expect(html).toContain('Model A, Model B');
    expect(html).not.toContain('Manage Subscription');
    expect(html).not.toContain('Live Audio Listening');
  });

  it('pro_user_shows_monthly_usage_audio_and_manage', () => {
    const html = render({
      isPaidUser: true,
      hasStripeCustomer: true,
      usageStats: {
        requests_used: 42,
        requests_limit: 150,
        audio_seconds_used: 3600,
        audio_seconds_limit: 36000,
        period_start: new Date('2026-11-01'),
        period_end: new Date('2026-12-01'),
      },
    });
    expect(html).toContain('</svg> Pro Subscriber');
    expect(html).toContain('AI Calls This Month:');
    expect(html).toContain('42 / 150 requests');
    expect(html).toContain('Live Audio Listening This Month:');
    expect(html).toContain('1.0 / 10 hours');
    expect(html).toContain('</svg> Manage Subscription');
    expect(html).not.toContain('Subscribe to Pro');
  });

  it('pro_user_without_stripe_customer_has_no_manage_button', () => {
    expect(render({ isPaidUser: true })).not.toContain('Manage Subscription');
  });

  it('subscribing_disables_button_and_shows_loading', () => {
    const html = render({ isSubscribing: true });
    expect(html).toContain('</svg> Loading...');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*><svg.*?<\/svg> Loading\.\.\./);
  });

  it('avatar_initial_or_question_mark', () => {
    expect(render()).toContain('<div class="account-avatar">J</div>');
    expect(render({ email: undefined })).toContain('<div class="account-avatar">?</div>');
  });
});
