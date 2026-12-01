import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ComponentProps } from 'react';
import AboutDialog from './AboutDialog';

type Props = ComponentProps<typeof AboutDialog>;
const noop = () => {};
const base: Props = {
  version: '2.0.0', highlightSupport: false, copied: false,
  onCopyEmail: noop, onOpenEmail: noop, onOpenGuide: noop, onOpenWebsite: noop, onClose: noop,
};
const render = (p: Partial<Props> = {}) => renderToStaticMarkup(<AboutDialog {...base} {...p} />);

describe('AboutDialog', () => {
  it('shows_name_version_icon_and_links', () => {
    const html = render();
    expect(html).toContain('CrackingInterview');
    expect(html).toContain('Version 2.0.0');
    expect(html).toContain('src="/icon.png"');
    expect(html).toContain('crackinginterview.org');
    expect(html).toContain('Guide');
  });

  it('shows_support_email_with_copy_and_open_buttons', () => {
    const html = render();
    expect(html).toContain('support@crackinginterview.org');
    expect(html).toContain('>Copy<');
    expect(html).toContain('Open email app');
  });

  it('copied_state_and_support_highlight', () => {
    expect(render({ copied: true })).toContain('Copied');
    expect(render({ highlightSupport: true })).toContain('about-support is-highlighted');
    expect(render()).not.toContain('is-highlighted');
  });
});
