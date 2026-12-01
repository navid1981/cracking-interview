import { describe, expect, it } from 'vitest';
import { CHECK_FAILED, isCurrentCheck, updateStateFromResponse } from './updateCheck';

describe('updateStateFromResponse', () => {
  it('available_when_server_says_so', () => {
    const s = updateStateFromResponse('2.0.0', {
      update: { latest_version: '2.1.0', update_available: true, download_url: 'https://x.test/d' },
    });
    expect(s).toEqual({ status: 'available', current: '2.0.0', latest: '2.1.0', downloadUrl: 'https://x.test/d' });
  });
  it('up_to_date', () => {
    const s = updateStateFromResponse('2.0.0', {
      update: { latest_version: '2.0.0', update_available: false, download_url: 'https://x.test/d' },
    });
    expect(s).toEqual({ status: 'up_to_date', current: '2.0.0' });
  });
  it('missing_update_block_is_error', () => {
    expect(updateStateFromResponse('2.0.0', { announcement: null })).toEqual({ status: 'error', message: CHECK_FAILED });
    expect(updateStateFromResponse('2.0.0', null)).toEqual({ status: 'error', message: CHECK_FAILED });
  });
  it('malformed_update_block_is_error', () => {
    expect(updateStateFromResponse('2.0.0', { update: { update_available: 'yes' } })).toEqual({ status: 'error', message: CHECK_FAILED });
    expect(updateStateFromResponse('2.0.0', { update: { update_available: true, latest_version: '2.1.0' } })).toEqual({ status: 'error', message: CHECK_FAILED });
    expect(updateStateFromResponse('2.0.0', { update: 'x' })).toEqual({ status: 'error', message: CHECK_FAILED });
  });
});

describe('isCurrentCheck', () => {
  it('only the latest request id is current', () => {
    expect(isCurrentCheck(3, 3)).toBe(true);
    expect(isCurrentCheck(3, 4)).toBe(false);
  });
});
