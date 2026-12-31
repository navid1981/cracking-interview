// Hosted Checkout can outlast the initial polling window (for example during 3DS).
// A non-activating Tauri window may also never receive a browser focus event.
export function watchRenewal(refresh: () => Promise<void>, pending: boolean) {
  const started = Date.now();
  let busy = false;
  let timer: number | undefined;
  let lastCheck = -Infinity;
  const check = async () => {
    if (busy) return;
    busy = true;
    lastCheck = Date.now();
    try { await refresh(); } finally { busy = false; }
  };
  const poll = () => {
    const elapsed = Date.now() - started;
    if (elapsed >= 30 * 60_000) return;
    timer = window.setTimeout(() => {
      void check();
      poll();
    }, elapsed < 120_000 ? 5_000 : 30_000);
  };
  const onReturn = () => {
    if (!document.hidden && Date.now() - lastCheck >= 1_000) void check();
  };
  void check();
  if (pending) poll();
  window.addEventListener('focus', onReturn);
  document.addEventListener('visibilitychange', onReturn);
  if (pending) document.documentElement.addEventListener('pointerenter', onReturn);
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener('focus', onReturn);
    document.removeEventListener('visibilitychange', onReturn);
    document.documentElement.removeEventListener('pointerenter', onReturn);
  };
}
