/**
 * Session length sent to the native recorder so it never stops before the app does.
 * `null` = unknown; the native side then uses its own default (≥ the server's 90-minute cap).
 */
export function maxSessionSecsArg(effectiveMaxSeconds: number): number | null {
  if (!Number.isFinite(effectiveMaxSeconds) || effectiveMaxSeconds <= 0) return null;
  return Math.ceil(effectiveMaxSeconds);
}

/**
 * Lets only the first finish of a live session run (the user's Stop and a native
 * "stopped unexpectedly" can race). Reset `finishing` when a new session starts.
 */
export function claimFinish(state: { finishing: boolean }): boolean {
  if (state.finishing) return false;
  state.finishing = true;
  return true;
}
