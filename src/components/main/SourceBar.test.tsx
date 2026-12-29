import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ComponentProps } from 'react';

vi.mock('../TabDropdown', () => ({
  default: (p: { selectedSource: { id: string } | null }) => <div data-stub="dropdown">{p.selectedSource?.id ?? 'none'}</div>,
}));

import SourceBar from './SourceBar';

type Props = ComponentProps<typeof SourceBar>;
const noop = () => {};
const tab = { id: 'tab1', url: 'https://x', title: 'T', tab_type: 'page' };
const display = { id: 'disp1', name: 'Main', width: 1, height: 1, is_main: true };
const audio = { id: 'audio', name: 'Audio (System)', source_type: 'audio' as const };
const base: Props = {
  allSources: [tab, display, audio],
  selectedTab: tab,
  onSelectSource: noop,
  onOpenSources: noop,
  cdpReady: true,
  isPaidUser: true,
  onOpenChrome: noop,
  onRefresh: noop,
  isRefreshing: false,
  onSolve: noop,
  isLoading: false,
  audioLockedForFree: false,
  solveHotkey: '',
  solveHotkeyRaw: '',
  solveActionLabel: 'Solve from text',
  useScreenshot: false,
  hotkeys: null,
  isRecordingAudio: false,
  isMacPlatform: true,
};
const render = (p: Partial<Props> = {}) => renderToStaticMarkup(<SourceBar {...base} {...p} />);
const visibleLabel = (html: string) =>
  [...html.matchAll(/<span class="solve-button-label ([^"]*)"[^>]*>([^<]*)/g)].filter(m => !m[1].includes('is-hidden')).map(m => m[2]);

describe('SourceBar', () => {
  it('selected_source_passed_to_dropdown', () => {
    expect(render()).toContain('<div data-stub="dropdown">tab1</div>');
  });

  it('solve_button_label_per_kind', () => {
    expect(visibleLabel(render())).toEqual(['📝 Solve']);
    expect(visibleLabel(render({ useScreenshot: true }))).toEqual(['📸 Solve']);
    expect(visibleLabel(render({ selectedTab: display }))).toEqual(['📸 Solve']);
    expect(visibleLabel(render({ selectedTab: audio }))).toEqual(['Reconnect']);
    expect(visibleLabel(render({ selectedTab: audio, audioPhase: 'connecting' }))).toEqual(['Connecting…']);
    expect(visibleLabel(render({ selectedTab: audio, isRecordingAudio: true }))).toEqual(['🎧 Solve']);
  });

  it('solve_title_with_hotkey', () => {
    expect(render({ solveHotkey: '⌘⇧1', solveHotkeyRaw: 'Cmd+Shift+1' })).toContain('title="Solve from text (⌘⇧1)"');
  });

  it('audio_locked_for_free', () => {
    const html = render({ selectedTab: audio, isPaidUser: false, audioLockedForFree: true });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*class="solve-button"[^>]*title="Audio input requires Pro subscription"/);
  });

  it('loading_or_no_source_disables_solve', () => {
    expect(render({ isLoading: true })).toMatch(/<button[^>]*disabled=""[^>]*class="solve-button"/);
    expect(render({ selectedTab: null })).toMatch(/<button[^>]*disabled=""[^>]*class="solve-button"/);
    expect(render()).not.toMatch(/<button[^>]*disabled=""[^>]*class="solve-button"/);
  });

  it('refresh_button_state', () => {
    expect(render({ isRefreshing: true })).toContain('refresh-btn refreshing');
  });
});
