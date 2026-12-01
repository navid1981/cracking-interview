import { describe, expect, it } from 'vitest';
import {
  activeTabForSelection, decodeHtmlEntities, isAudio, isChromeTab, isDisplay, pickDefaultSource,
  type AudioSource, type ChromeTab, type DisplayInfo,
} from './inputSources';

const display = (id: string, is_main = false): DisplayInfo => ({ id, name: id, width: 100, height: 100, is_main });
const tab = (id: string, window_id?: number): ChromeTab => ({ id, url: `https://x/${id}`, title: id, tab_type: 'page', window_id });
const audio: AudioSource = { id: 'audio', name: 'Audio (System)', source_type: 'audio' };

describe('inputSources', () => {
  it('type_guards', () => {
    expect([isDisplay(display('d')), isChromeTab(display('d')), isAudio(display('d'))]).toEqual([true, false, false]);
    expect([isDisplay(tab('t')), isChromeTab(tab('t')), isAudio(tab('t'))]).toEqual([false, true, false]);
    expect([isDisplay(audio), isChromeTab(audio), isAudio(audio)]).toEqual([false, false, true]);
  });

  it('decode_html_entities', () => {
    expect(decodeHtmlEntities('A &amp; B &lt;x&gt;')).toBe('A & B <x>');
    expect(decodeHtmlEntities('plain')).toBe('plain');
  });

  it('pick_default_source', () => {
    const main = display('m', true);
    expect(pickDefaultSource([tab('t'), display('d'), main, audio])).toBe(main);
    const d = display('d');
    expect(pickDefaultSource([tab('t'), d, audio])).toBe(d);
    const t = tab('t');
    expect(pickDefaultSource([t, audio])).toBe(t);
    expect(pickDefaultSource([])).toBeNull();
  });

  it('active_tab_for_selection', () => {
    const same = tab('a', 1);
    const other = tab('b', 1);
    expect(activeTabForSelection(tab('a', 1), [same, tab('c', 2)])).toBe(same);
    expect(activeTabForSelection(tab('a', 1), [other])).toBe(other);
    expect(activeTabForSelection(tab('a', 1), [tab('c', 2)])).toBeUndefined();
    expect(activeTabForSelection(tab('a'), [tab('c', 2)])).toBeUndefined();
  });
});
