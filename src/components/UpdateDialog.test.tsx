import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import UpdateDialog from './UpdateDialog';
import type { UpdateState } from '../services/updateCheck';

const noop = () => {};
const render = (state: UpdateState) =>
  renderToStaticMarkup(<UpdateDialog state={state} onDownload={noop} onClose={noop} />);

describe('UpdateDialog', () => {
  it('shows checking', () => {
    expect(render({ status: 'checking' })).toContain('Checking for updates…');
  });
  it('shows up to date with version', () => {
    const html = render({ status: 'up_to_date', current: '2.0.0' });
    expect(html).toContain("You&#x27;re up to date");
    expect(html).toContain('2.0.0');
  });
  it('shows available with Download', () => {
    const html = render({ status: 'available', current: '2.0.0', latest: '2.1.0', downloadUrl: 'https://x.test/d' });
    expect(html).toContain('Version 2.1.0 is available');
    expect(html).toContain('Download');
  });
  it('shows error message', () => {
    expect(render({ status: 'error', message: 'Boom' })).toContain('Boom');
  });
});
