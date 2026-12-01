/**
 * Session length sent to the native recorder so it never stops before the app does.
 * `null` = unknown; the native side then uses its own default (≥ the server's 90-minute cap).
 */
export function maxSessionSecsArg(effectiveMaxSeconds: number): number | null {
  if (!Number.isFinite(effectiveMaxSeconds) || effectiveMaxSeconds <= 0) return null;
  return Math.ceil(effectiveMaxSeconds);
}
