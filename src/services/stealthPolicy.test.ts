import { describe, expect, it } from 'vitest';
import { stealthSyncAction } from './stealthPolicy';

describe('stealthSyncAction', () => {
  it('waits_until_the_plan_is_known', () => {
    expect(stealthSyncAction({ planKnown: false, isPro: false, stealthMode: true, proDefaultApplied: false })).toEqual({ kind: 'none' });
  });

  it('free_user_always_turns_stealth_off_even_if_local_setting_is_already_off', () => {
    expect(stealthSyncAction({ planKnown: true, isPro: false, stealthMode: false, proDefaultApplied: true }))
      .toEqual({ kind: 'force_off', clearProDefault: true });
    expect(stealthSyncAction({ planKnown: true, isPro: false, stealthMode: true, proDefaultApplied: false }))
      .toEqual({ kind: 'force_off', clearProDefault: true });
  });

  it('pro_user_gets_stealth_on_once_by_default', () => {
    expect(stealthSyncAction({ planKnown: true, isPro: true, stealthMode: false, proDefaultApplied: false })).toEqual({ kind: 'pro_default_on' });
  });

  it('pro_user_choice_is_kept_and_resent_to_the_native_side', () => {
    // The native stealth.json can differ from the UI (another build, an earlier free session):
    // send the user's choice every time the plan is known, without changing it.
    expect(stealthSyncAction({ planKnown: true, isPro: true, stealthMode: false, proDefaultApplied: true }))
      .toEqual({ kind: 'sync', enabled: false });
    expect(stealthSyncAction({ planKnown: true, isPro: true, stealthMode: true, proDefaultApplied: true }))
      .toEqual({ kind: 'sync', enabled: true });
  });
});
