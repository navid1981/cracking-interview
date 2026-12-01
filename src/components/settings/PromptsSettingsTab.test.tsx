import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ComponentProps } from 'react';

vi.mock('../PromptListView', () => ({
  default: (props: { selectedTemplate: string }) => <div data-stub="list">{props.selectedTemplate}</div>,
}));
vi.mock('../PromptEditor', () => ({
  default: (props: { currentTemplateId: string; aiNotes?: string[] }) => (
    <div data-stub="editor">{props.currentTemplateId}|{(props.aiNotes ?? []).join(',')}</div>
  ),
}));

import PromptsSettingsTab from './PromptsSettingsTab';

type Props = ComponentProps<typeof PromptsSettingsTab>;

const base: Props = {
  mode: 'list',
  listKey: 'prompt-list-0',
  editingPromptId: null,
  listProps: { selectedTemplate: 'exam_quiz' } as Props['listProps'],
  aiNotes: undefined,
  onCancelEdit: () => {},
  placeholderContext: { variables: [], documents: [] },
  onFixPlaceholder: () => {},
};
const render = (p: Partial<Props> = {}) => renderToStaticMarkup(<PromptsSettingsTab {...base} {...p} />);

describe('PromptsSettingsTab', () => {
  it('list_mode_renders_prompt_list_with_props', () => {
    const html = render();
    expect(html).toContain('<div data-stub="list">exam_quiz</div>');
    expect(html).not.toContain('data-stub="editor"');
  });

  it('edit_mode_renders_editor_for_prompt', () => {
    const html = render({ mode: 'edit', editingPromptId: 'custom_1', aiNotes: ['Upload RESUME'] });
    expect(html).toContain('<div data-stub="editor">custom_1|Upload RESUME</div>');
    expect(html).not.toContain('data-stub="list"');
  });

  it('edit_mode_without_id_falls_back_to_default_template', () => {
    expect(render({ mode: 'edit' })).toContain('<div data-stub="editor">algorithm_optimal|</div>');
  });
});
