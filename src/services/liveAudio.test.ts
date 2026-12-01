import { describe, expect, it } from 'vitest';
import { maxSessionSecsArg } from './liveAudio';

describe('maxSessionSecsArg', () => {
  it('rounds_up_a_finite_limit', () => {
    expect(maxSessionSecsArg(5400)).toBe(5400);
    expect(maxSessionSecsArg(1234.2)).toBe(1235);
  });
  it('unknown_or_invalid_limit_is_null_so_the_native_side_uses_its_default', () => {
    expect(maxSessionSecsArg(Infinity)).toBeNull();
    expect(maxSessionSecsArg(NaN)).toBeNull();
    expect(maxSessionSecsArg(0)).toBeNull();
    expect(maxSessionSecsArg(-5)).toBeNull();
  });
});

import { claimFinish } from './liveAudio';

describe('claimFinish', () => {
  it('only_the_first_finish_of_a_session_runs', () => {
    const state = { finishing: false };
    expect(claimFinish(state)).toBe(true);
    expect(claimFinish(state)).toBe(false);
    state.finishing = false; // a new session started
    expect(claimFinish(state)).toBe(true);
  });
});
