import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ComponentProps } from 'react';

vi.mock('../ModeHelp', () => ({ default: () => <div data-stub="mode-help" /> }));

import AppHeader from './AppHeader';
import type { UserSubscription, UsageStats } from '../../services/supabase';

type Props = ComponentProps<typeof AppHeader>;
const noop = () => {};
const tab = { id: 't', url: 'https://leetcode.com/x', title: 'T', tab_type: 'page' };
const display = { id: 'd', name: 'Main', width: 1, height: 1, is_main: true };
const stats: UsageStats = {
  requests_used: 42, requests_limit: 150, audio_seconds_used: 3600, audio_seconds_limit: 36000,
  period_start: new Date('2026-11-01'), period_end: new Date('2026-12-01'),
};
const base: Props = {
  selectedTab: tab,
  useScreenshot: false,
  onUseScreenshotChange: noop,
  isLoading: false,
  withHotkey: (label) => label,
  hotkeys: null,
  isMacPlatform: true,
  isPaidUser: false,
  subscription: { lifetime_ai_calls: 2 } as UserSubscription,
  usageStats: null,
  proRequestLimitLabel: 150,
  usingByoKey: false,
  freeCallsUsed: 2,
  freeCallLimitLabel: 4,
  onOpenSettings: noop,
  setup: { oneTimeMissing: 0, steps: [] },
  onShowSetup: noop,
  cdpReady: true,
  chromeConnectionMode: 'user',
  isOpeningChrome: false,
  onOpenChrome: noop,
};
const render = (p: Partial<Props> = {}) => renderToStaticMarkup(<AppHeader {...base} {...p} />);

describe('AppHeader', () => {
  it('keeps the Stealth Mode preview out of the toolbar', () => {
    expect(render()).not.toContain('Stealth Mode');
  });
  it('free_user_quota_badge', () => {
    const html = render();
    expect(html).toContain('</svg> 2/4 calls');
    expect(html).toContain('title="2 of 4 lifetime free calls used"');
    expect(html).toContain('role="button"');
  });

  it('byo_key_badge', () => {
    const html = render({ usingByoKey: true });
    expect(html).toContain('</svg> BYO Key');
    expect(html).toContain('Using your own Gemini API key (unlimited)');
  });

  it('pro_user_quota_badge', () => {
    const html = render({ isPaidUser: true, usageStats: stats });
    expect(html).toContain('42/150');
    expect(html).toContain('ui-icon-headphones');
    expect(html).toContain('1.0/10h');
    expect(html).toContain('42 of 150 AI calls used this month · 1.0 of 10 audio hours');
    expect(html).not.toContain('role="button"');
  });

  it('no_subscription_no_badge', () => {
    expect(render({ subscription: null })).not.toContain('quota-badge');
  });

  it('chrome_connected_vs_not', () => {
    expect(render()).toContain('Chrome Ready · Connected to your existing Chrome browser');
    expect(render({ chromeConnectionMode: 'app' })).toContain('Connected to a Chrome window opened by this app');
    const off = render({ cdpReady: false });
    expect(off).toContain('Chrome not connected · Click to open Chrome');
    expect(render({ cdpReady: false, isOpeningChrome: true })).toContain('Opening Chrome… check Chrome for a permission dialog');
  });

  it('mode_segment_only_for_chrome_tab', () => {
    expect(render()).toContain('aria-label="Input mode"');
    expect(render({ selectedTab: display })).not.toContain('aria-label="Input mode"');
    expect(render({ selectedTab: null })).not.toContain('aria-label="Input mode"');
    expect(render({ useScreenshot: true })).toContain('mode-segment is-screenshot');
  });

  it('setup_badge', () => {
    const html = render({ setup: { oneTimeMissing: 1, steps: [{ done: true }, { done: false }, { done: false }] } });
    expect(html).toContain('</svg> Setup 1/3');
    expect(render()).not.toContain('setup-badge');
  });
});
