import { describe, expect, it } from 'vitest';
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
  it('free_user_shows_lifetime_usage_and_upgrade', () => {
    const html = render();
    expect(html).toContain('🎁 Free Tier');
    expect(html).toContain('AI Calls (Lifetime):');
    expect(html).toContain('2 / 4 lifetime free calls used');
    expect(html).toContain('🚀 Upgrade to Pro');
    expect(html).toContain('💳 Subscribe to Pro');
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
    expect(html).toContain('✨ Pro Subscriber');
    expect(html).toContain('AI Calls This Month:');
    expect(html).toContain('42 / 150 requests');
    expect(html).toContain('Live Audio Listening This Month:');
    expect(html).toContain('1.0 / 10 hours');
    expect(html).toContain('📋 Manage Subscription');
    expect(html).not.toContain('Subscribe to Pro');
  });

  it('pro_user_without_stripe_customer_has_no_manage_button', () => {
    expect(render({ isPaidUser: true })).not.toContain('Manage Subscription');
  });

  it('subscribing_disables_button_and_shows_loading', () => {
    const html = render({ isSubscribing: true });
    expect(html).toContain('⏳ Loading...');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>⏳ Loading\.\.\./);
  });

  it('avatar_initial_or_question_mark', () => {
    expect(render()).toContain('<div class="account-avatar">J</div>');
    expect(render({ email: undefined })).toContain('<div class="account-avatar">?</div>');
  });
});
