import { beforeEach, describe, expect, it } from 'vitest';
import { getStoredAccessToken } from './sessionToken';

const KEY = 'sb-uudwpcjxbwtszhhcgybj-auth-token';

describe('getStoredAccessToken', () => {
  beforeEach(() => localStorage.clear());
  it('reads_access_token', () => {
    localStorage.setItem(KEY, '{"access_token":"t"}');
    expect(getStoredAccessToken()).toBe('t');
  });
  it('missing_is_empty', () => {
    expect(getStoredAccessToken()).toBe('');
  });
  it('bad_json_is_empty', () => {
    localStorage.setItem(KEY, '{bad');
    expect(getStoredAccessToken()).toBe('');
  });
  it('no_token_field_is_empty', () => {
    localStorage.setItem(KEY, '{}');
    expect(getStoredAccessToken()).toBe('');
  });
});
