// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PromptListView from './PromptListView';

const select = vi.fn();
const edit = vi.fn();
const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
const click = (element: HTMLElement) => act(() => element.click());
const buttons = (selector: string) => Array.from(host.querySelectorAll<HTMLButtonElement>(selector));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.setItem('custom_prompts', JSON.stringify([{ id: 'custom_demo', name: 'Practice' }]));
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(
    <PromptListView selectedTemplate="algorithm_optimal" onSelectTemplate={select} onEditPrompt={edit}
      onOpenDocuments={vi.fn()} onOpenVariables={vi.fn()} documents={[]} variablesVersion={0}
      onCreateWithAI={vi.fn()} aiCostNotice={null} />
  ));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.removeItem('custom_prompts');
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('keeps selection and editing independent of the disclosure', () => {
  expect(host.querySelector('.is-active input:checked')).toBeTruthy();
  expect(buttons('.prompt-options button')).toHaveLength(0);
  click(buttons('[aria-label="Edit Practice"]')[0]);
  expect(edit).toHaveBeenCalledWith('custom_demo');
  expect(select).not.toHaveBeenCalled();
  click(buttons('[aria-label="Edit Practice"]')[0].closest('.prompt-item')!.querySelector<HTMLElement>('.prompt-name')!);
  expect(select).toHaveBeenCalledWith('custom_demo');
});

it('closes on Escape and keeps restore and delete behind confirmation', () => {
  const first = buttons('.prompt-more')[0];
  click(first);
  expect(buttons('.prompt-options button').map(b => b.textContent?.trim())).toEqual(['Duplicate', 'Restore to default']);
  act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  expect(document.activeElement).toBe(first);
  expect(first.getAttribute('aria-expanded')).toBe('false');
  click(first);
  click(buttons('.prompt-options button')[1]);
  expect(host.querySelector('.dialog-box h3')?.textContent).toBe('Restore Prompt?');
  click(buttons('.dialog-btn.cancel')[0]);
  click(buttons('[aria-label="More actions for Practice"]')[0]);
  expect(buttons('.prompt-options button').map(b => b.textContent?.trim())).toEqual(['Rename', 'Delete']);
  click(buttons('.prompt-options button')[1]);
  expect(host.querySelector('.dialog-box h3')?.textContent).toBe('Delete Prompt?');
  expect(localStorage.getItem('custom_prompts')).toContain('Practice');
});
