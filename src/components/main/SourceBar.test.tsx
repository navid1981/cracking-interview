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
  onListen: noop,
  audioPhase: 'offline',
  hasDraft: false,
  isMacPlatform: true,
};
const render = (p: Partial<Props> = {}) => renderToStaticMarkup(<SourceBar {...base} {...p} />);
const visibleLabel = (html: string) =>
  [...html.matchAll(/<span class="solve-button-label">(?:<svg[^>]*ui-icon-(\w+)"[^>]*>.*?<\/svg>\s*)?(Solve)/g)].map(m => [m[1], m[2]].filter(Boolean).join(' '));

describe('SourceBar', () => {
  it('selected_source_passed_to_dropdown', () => {
    expect(render()).toContain('<div data-stub="dropdown">tab1</div>');
  });

  it('solve_button_label_per_kind', () => {
    expect(visibleLabel(render())).toEqual(['file Solve']);
    expect(visibleLabel(render({ useScreenshot: true }))).toEqual(['camera Solve']);
    expect(visibleLabel(render({ selectedTab: display }))).toEqual(['camera Solve']);
    expect(visibleLabel(render({ selectedTab: audio }))).toEqual(['Solve']);
  });

  it('replaces refresh with Listen or Stop and enables Solve only for pending speech', () => {
    const idle = render({ selectedTab: audio });
    expect(idle).toContain('</svg> Listen');
    expect(idle).not.toContain('Refresh Input Sources');
    expect(idle).toContain('disabled="" class="solve-button"');
    for (const audioPhase of ['listening', 'connecting', 'reconnecting'] as const) {
      expect(render({ selectedTab: audio, audioPhase })).toContain('</svg> Stop');
    }
    expect(render({ selectedTab: audio, hasDraft: true })).not.toContain('disabled="" class="solve-button"');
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
