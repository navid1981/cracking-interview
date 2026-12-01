import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import AboutHelpSection from './AboutHelpSection';

describe('AboutHelpSection', () => {
  it('shows version, support email and buttons', () => {
    const noop = () => {};
    const html = renderToStaticMarkup(
      <AboutHelpSection version="2.0.0" onCheckUpdates={noop} onOpenGuide={noop} onContactSupport={noop} />,
    );
    expect(html).toContain('Version 2.0.0');
    expect(html).toContain('support@crackinginterview.org');
    expect(html).toContain('Check for Updates');
    expect(html).toContain('Guide');
    expect(html).toContain('Contact Support');
  });
});
