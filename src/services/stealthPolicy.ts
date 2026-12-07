/**
 * Stealth Mode is Pro-only. Decides what App should do once the user's plan is known:
 * - free: always tell the native side "off" (its saved state can differ from the UI's copy),
 * - Pro: switch it on once by default; after that the user's own choice is kept and re-sent to the
 *   native side (its stealth.json can differ: another build, an earlier free session).
 * Before the plan is known (signed out, subscription still loading) nothing changes.
 */
export type StealthSyncAction =
  | { kind: 'none' }
  | { kind: 'force_off'; clearProDefault: true }
  | { kind: 'pro_default_on' }
  | { kind: 'sync'; enabled: boolean };

export function stealthSyncAction(input: {
  planKnown: boolean;
  isPro: boolean;
  stealthMode: boolean;
  proDefaultApplied: boolean;
}): StealthSyncAction {
  if (!input.planKnown) return { kind: 'none' };
  if (!input.isPro) return { kind: 'force_off', clearProDefault: true };
  if (!input.proDefaultApplied) return { kind: 'pro_default_on' };
  return { kind: 'sync', enabled: input.stealthMode };
}
