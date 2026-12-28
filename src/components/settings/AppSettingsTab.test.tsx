import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ComponentProps } from 'react';

vi.mock('../SetupChecklist', () => ({ default: () => <div data-stub="setup">Setup &amp; Permissions</div> }));
vi.mock('./AboutHelpSection', () => ({ default: () => <div data-stub="about" /> }));

import AppSettingsTab from './AppSettingsTab';

type Props = ComponentProps<typeof AppSettingsTab>;
const noop = () => {};
const base = {
  windowOpacity: 1, onOpacityChange: noop, theme: 'light', onThemeChange: noop,
  isPro: true, stealthMode: false, onStealthModeChange: noop, hotkeySwallowingActive: false,
  onPreviewStealth: noop,
  isMac: true, isWindows: false, runAsAdmin: false, isElevated: false, adminRestartStatus: '',
  onRunAsAdminChange: noop, onRestartNow: noop, onRequestAccessibility: noop, onRefreshStealthStatus: noop,
  streamLiveAnswers: true, onStreamLiveAnswersChange: noop,
  setupChecklist: {} as Props['setupChecklist'],
  about: {} as Props['about'],
} as Props;

describe('AppSettingsTab', () => {
  it('stream_toggle_sits_under_setup_and_permissions', () => {
    const html = renderToStaticMarkup(<AppSettingsTab {...base} />);
    const setupAt = html.indexOf('data-stub="setup"');
    const toggleAt = html.indexOf('Stream Live Audio answers');
    const aboutAt = html.indexOf('data-stub="about"');
    expect(setupAt).toBeGreaterThan(-1);
    expect(toggleAt).toBeGreaterThan(setupAt);
    expect(toggleAt).toBeLessThan(aboutAt);
    expect(html.indexOf('Stealth Mode')).toBeLessThan(setupAt);
  });

  it('dark_mode_sits_under_setup_and_permissions', () => {
    const html = renderToStaticMarkup(<AppSettingsTab {...base} />);
    const setupAt = html.indexOf('data-stub="setup"');
    const darkAt = html.indexOf('aria-label="Dark mode"');
    expect(darkAt).toBeGreaterThan(setupAt);
    expect(darkAt).toBeLessThan(html.indexOf('data-stub="about"'));
  });

  it('theme_is_a_dark_mode_switch', () => {
    const light = renderToStaticMarkup(<AppSettingsTab {...base} theme="light" />);
    expect(light).toContain('Dark mode');
    expect(light).not.toContain('☀️ Light');
    expect(light).not.toContain('🌙 Dark');
    expect(light).toMatch(/<input type="checkbox" aria-label="Dark mode"\/>/);
    const dark = renderToStaticMarkup(<AppSettingsTab {...base} theme="dark" />);
    expect(dark).toMatch(/<input type="checkbox" aria-label="Dark mode" checked=""\/>/);
  });
  it('focus_protection_is_listed_as_a_stealth_feature', () => {
    const on = renderToStaticMarkup(<AppSettingsTab {...base} isPro stealthMode />);
    expect(on).toContain('Focus protection:');
    const locked = renderToStaticMarkup(<AppSettingsTab {...base} isPro={false} stealthMode={false} />);
    expect(locked).toContain('keep your browser focused');
    expect(locked).toContain('aria-label="Stealth Mode" disabled');
    expect(locked).toContain('Preview Stealth Mode');
    expect(on).toContain('Preview Stealth Mode');
  });
});
