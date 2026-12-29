// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import ListeningStrip from './ListeningStrip';

it('explains the configured shortcut and dismisses without toggling Auto-Solve', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const change = vi.fn();
  try {
    act(() => root.render(
      <ListeningStrip audioSelected isLiveTranscribing audioSeconds={500}
        liveTranscriptFinal="question" liveTranscriptInterim="" silenceCountdown={2}
        solveHotkey="⌘9" onAutoSolve={change} conversationHistory={[]} onClearConversation={vi.fn()} />
    ));
    const help = host.querySelector<HTMLButtonElement>('[aria-label="How Auto-Solve works"]')!;
    const toggle = () => act(() => help.click());
    const note = () => host.querySelector('[role="note"]');
    expect(note()).toBeNull();
    toggle();
    expect(note()?.textContent).toContain('⌘9');
    expect(note()?.textContent).toContain('5 seconds');
    toggle();
    expect(note()).toBeNull();
    toggle();
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(note()).toBeNull();
    toggle();
    act(() => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(note()).toBeNull();
    expect(change).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLInputElement>('[role="switch"]')?.checked).toBe(true);
    expect(host.textContent).toContain('question');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
