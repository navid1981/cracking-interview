// Test-only: render a hook in jsdom without @testing-library (React 18.3 `act` + createRoot).
import { act } from 'react';
import { createRoot } from 'react-dom/client';

// Lets React know act() is in use (silences "not configured to support act" warnings).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export function renderHook<T>(hook: () => T): { result: { current: T }; rerender(): void; unmount(): void } {
  const result = { current: undefined as unknown as T };
  function Probe() {
    result.current = hook();
    return null;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<Probe />));
  return {
    result,
    rerender: () => act(() => root.render(<Probe />)),
    unmount: () => act(() => root.unmount()),
  };
}

/** A promise you resolve from the test, to control ordering. */
export function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
