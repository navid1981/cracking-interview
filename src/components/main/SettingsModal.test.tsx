import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import SettingsModal from './SettingsModal';
import AudioPromptWarningDialog from './AudioPromptWarningDialog';

const noop = () => {};

describe('SettingsModal', () => {
  it('renders_all_tabs_marks_active_and_children', () => {
    const html = renderToStaticMarkup(
      <SettingsModal tab="prompts" onTabChange={noop} onClose={noop}><p>TAB BODY</p></SettingsModal>,
    );
    for (const label of ['👤 Account', '🤖 AI Models', '📝 Prompts', '⌨️ HotKeys', '🖥️ App']) expect(html).toContain(label);
    expect(html).toContain('⚙️ Settings');
    expect(html.match(/tab-btn active/g)).toHaveLength(1);
    expect(html).toMatch(/tab-btn active">\s*📝 Prompts/);
    expect(html).toContain('<div class="modal-body"><p>TAB BODY</p></div>');
  });
});

describe('AudioPromptWarningDialog', () => {
  it('renders_texts', () => {
    const html = renderToStaticMarkup(<AudioPromptWarningDialog onClose={noop} />);
    expect(html).toContain('⚠️ Audio Prompt Selected');
    expect(html).toContain('the &quot;Verbal Interview (Audio)&quot; prompt is currently active');
    expect(html).toContain('<strong>Settings → Prompts</strong>');
    expect(html).toContain('OK');
  });
});
