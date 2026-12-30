import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import SettingsModal from './SettingsModal';

const noop = () => {};

describe('SettingsModal', () => {
  it('renders_all_tabs_marks_active_and_children', () => {
    const html = renderToStaticMarkup(
      <SettingsModal tab="prompts" onTabChange={noop} onClose={noop}><p>TAB BODY</p></SettingsModal>,
    );
    for (const label of ['</svg> Account', '</svg> AI Models', '</svg> Prompts', '</svg> HotKeys', '</svg> App']) expect(html).toContain(label);
    expect(html).toContain('</svg> Settings');
    expect(html.match(/tab-btn active/g)).toHaveLength(1);
    expect(html).toMatch(/tab-btn active">\s*<svg[^>]*ui-icon-file.*?<\/svg> Prompts/);
    expect(html).toContain('<div class="modal-body"><p>TAB BODY</p></div>');
  });
});
