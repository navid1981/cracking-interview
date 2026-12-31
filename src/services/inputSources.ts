// Input sources the user can solve from: Chrome tabs, displays and system audio.

export interface ChromeTab {
  id: string;
  url: string;
  title: string;
  tab_type: string;
  thumbnail?: string; // Base64 data URL
  window_id?: number; // Chrome window this tab is the active tab of
  visible?: boolean;  // false = hidden or ambiguous; not safe to capture
  focused?: boolean;
}

export interface DisplayInfo {
  id: string;
  name: string;
  width: number;
  height: number;
  is_main: boolean;
  thumbnail?: string;
}

export interface AudioSource {
  id: string;
  name: string;
  source_type: 'audio';
  thumbnail?: string;
}

export type InputSource = ChromeTab | DisplayInfo | AudioSource;

export function isDisplay(source: InputSource): source is DisplayInfo {
  return 'width' in source && 'height' in source;
}

export function isChromeTab(source: InputSource): source is ChromeTab {
  return 'url' in source && !isDisplay(source);
}

export function decodeHtmlEntities(text: string): string {
  const div = document.createElement('div');
  div.innerHTML = text;
  return div.textContent || div.innerText || text;
}

export function isAudio(source: InputSource): source is AudioSource {
  return (source as any).source_type === 'audio';
}

/** Default input source: the main display, then any display, then whatever is first. */
export function pickDefaultSource(sources: InputSource[]): InputSource | null {
  const displays = sources.filter(isDisplay);
  return displays.find(d => d.is_main) ?? displays[0] ?? sources[0] ?? null;
}

export const CHROME_HIDDEN_MESSAGE = '❌ Could not confirm the active Chrome tab. Bring the tab to the front and refresh Input Source.';

/**
 * Manual refresh can follow the frontmost Chrome window. Otherwise stay in the
 * selected window even if its previous tab has since moved to another window.
 */
export function activeTabForSelection(selected: ChromeTab, activeTabs: ChromeTab[], preferFocused = false): ChromeTab | undefined {
  const visible = activeTabs.filter(t => t.visible !== false);
  if (preferFocused) {
    const focused = visible.filter(t => t.focused);
    if (focused.length === 1) return focused[0];
  }
  return visible.find(t => selected.window_id !== undefined
    ? t.window_id === selected.window_id : t.id === selected.id);
}
