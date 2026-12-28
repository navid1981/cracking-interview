// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import StealthPreview from './StealthPreview';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
const button = (text: string) => Array.from(host.querySelectorAll('button')).find(b => b.textContent === text)!;
const frame = {
  image: 'data:image/jpeg;base64,abc', bounds: [-1000, -500, 1000, 500],
  rect: [0.1, 0.2, 0.3, 0.4], overlay: 'none',
};
const open = async (isPro = false) => {
  await act(async () => {
    root.render(<StealthPreview isPro={isPro} enabled={isPro} onClose={() => root.render(null)} onUpgrade={vi.fn()} />);
  });
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  root = createRoot(host);
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
  vi.mocked(invoke).mockImplementation(async cmd => cmd === 'preview_pointer' ? [-750, -250] : frame);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('starts on open, positions the pointer on a secondary display and stops both timers', async () => {
  await open();
  expect(invoke).toHaveBeenCalledWith('capture_preview_frame', { exclude: false });
  expect(host.querySelector('img')?.src).toBe('data:image/jpeg;base64,abc');
  const pointer = host.querySelector<SVGElement>('.preview-pointer')!;
  expect(pointer.style.left).toBe('25%');
  expect(pointer.style.top).toBe('50%');
  expect(pointer.style.width).toBe('1.6%');
  expect(host.textContent).not.toMatch(/Start preview|Stop preview/);
  vi.mocked(invoke).mockResolvedValueOnce([-500, -250]);
  await act(async () => vi.advanceTimersByTimeAsync(17));
  expect(pointer.style.left).toBe('50%');
  await act(async () => vi.advanceTimersByTimeAsync(210));
  expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'capture_preview_frame')).toHaveLength(2);
  act(() => button('×').click());
  expect(host.querySelector('img')).toBeNull();
  vi.mocked(invoke).mockClear();
  await vi.advanceTimersByTimeAsync(1000);
  expect(invoke).not.toHaveBeenCalled();
});

it.each([false, true])('switches only the preview for isPro=%s', async isPro => {
  await open(isPro);
  expect(host.textContent).toContain('Hidden hotkeys');
  expect(host.textContent).toContain('Dock / Taskbar');
  expect(host.textContent).not.toContain('Manage in Settings');
  expect(Boolean(button('Upgrade to Pro'))).toBe(!isPro);
  const toggle = host.querySelector<HTMLInputElement>('[role=switch]')!;
  expect(toggle.checked).toBe(isPro);
  await act(async () => toggle.click());
  expect(invoke).toHaveBeenCalledWith('capture_preview_frame', { exclude: !isPro });
  expect(host.textContent).toContain(`saved setting stays ${isPro ? 'on' : 'off'}`);
  expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === 'set_stealth_mode')).toBe(false);
});

it('does not overlap captures or render late frames', async () => {
  let resolve!: (image: string) => void;
  vi.mocked(invoke).mockReturnValue(new Promise(done => { resolve = done; }));
  await open();
  await vi.advanceTimersByTimeAsync(1500);
  expect(invoke).toHaveBeenCalledTimes(1);
  act(() => button('×').click());
  await act(async () => resolve('late'));
  expect(host.querySelector('img')).toBeNull();
});

it('offers retry on permission denial without polling', async () => {
  vi.mocked(invoke).mockRejectedValue('Allow Screen Recording');
  await open();
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Allow Screen Recording');
  expect(button('Retry preview')).toBeDefined();
  await vi.advanceTimersByTimeAsync(1000);
  expect(invoke).toHaveBeenCalledTimes(1);
});
