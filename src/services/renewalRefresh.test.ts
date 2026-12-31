// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { watchRenewal } from './renewalRefresh';

afterEach(() => vi.useRealTimers());

it('keeps checking long Checkout sessions, then waits for a return event', async () => {
  vi.useFakeTimers();
  const refresh = vi.fn(async () => {});
  const stop = watchRenewal(refresh, true);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(refresh).toHaveBeenCalledTimes(25);
  await vi.advanceTimersByTimeAsync(29_999);
  expect(refresh).toHaveBeenCalledTimes(25);
  await vi.advanceTimersByTimeAsync(1);
  expect(refresh).toHaveBeenCalledTimes(26);
  await vi.advanceTimersByTimeAsync(30 * 60_000);
  expect(vi.getTimerCount()).toBe(0);
  refresh.mockClear();
  document.documentElement.dispatchEvent(new Event('pointerenter'));
  window.dispatchEvent(new Event('focus'));
  expect(refresh).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(2_000);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(refresh).toHaveBeenCalledTimes(2);
  stop();
  await vi.advanceTimersByTimeAsync(2_000);
  window.dispatchEvent(new Event('focus'));
  expect(refresh).toHaveBeenCalledTimes(2);
});

it('does not overlap refreshes or keep polling after confirmation', async () => {
  vi.useFakeTimers();
  const refresh = vi.fn(() => new Promise<void>(() => {}));
  const stop = watchRenewal(refresh, true);
  await vi.advanceTimersByTimeAsync(15_000);
  expect(refresh).toHaveBeenCalledTimes(1);
  stop();
  expect(vi.getTimerCount()).toBe(0);
});

it('does not poll when Account is open without a renewal', async () => {
  vi.useFakeTimers();
  const refresh = vi.fn(async () => {});
  const stop = watchRenewal(refresh, false);
  await vi.advanceTimersByTimeAsync(90_000);
  expect(refresh).toHaveBeenCalledTimes(1);
  stop();
});
