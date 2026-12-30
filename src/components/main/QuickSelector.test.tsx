// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import QuickSelector from './QuickSelector';

const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
const model = (id: string) => ({ id, name: id, provider: 'Example' });
const props: ComponentProps<typeof QuickSelector> = {
  selectedTemplate: 'algorithm_optimal', selectedModel: 'first',
  isLoading: false, isPaidUser: true, usingByoKey: false,
  onTemplateChange: vi.fn(), onModelChange: vi.fn(),
  modelConfig: {
    pro_models: [model('first'), model('second')], default_pro_model: 'first',
    free_model: model('basic'), byo_model: model('own'),
    free_call_limit: 1, pro_request_limit: 10, pro_audio_seconds_limit: 60,
    audio_session_max_seconds: 30, free_allowed_domains: [], max_output_tokens: 100,
  },
};
const render = (overrides: Partial<typeof props> = {}) =>
  act(() => root.render(<QuickSelector {...props} {...overrides} />));
const fields = () => host.querySelectorAll('select');

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.setItem('custom_prompts', JSON.stringify([{ id: 'custom_demo', name: 'Practice' }]));
  document.body.append(host);
  root = createRoot(host);
  render();
  act(() => host.querySelector('button')!.click());
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.removeItem('custom_prompts');
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('offers only prompt and model choices and returns focus on Escape', () => {
  expect(fields()).toHaveLength(2);
  const choices = ['custom_demo', 'second'];
  fields().forEach((field, index) => act(() => {
    field.value = choices[index];
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }));
  expect(props.onTemplateChange).toHaveBeenCalledWith('custom_demo');
  expect(props.onModelChange).toHaveBeenCalledWith('second');
  render({ selectedTemplate: 'custom_demo' });
  expect(host.querySelector('button')?.textContent).toBe('Practice');
  act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  expect(fields()).toHaveLength(0);
  expect(document.activeElement).toBe(host.querySelector('button'));
});

it('limits free and BYO accounts to their actual model', () => {
  for (const usingByoKey of [false, true]) {
    render({ isPaidUser: false, usingByoKey });
    const [prompt, model] = Array.from(fields());
    expect(model.disabled).toBe(true);
    expect(model.options).toHaveLength(1);
    expect(model.value).toBe(usingByoKey ? 'own' : 'basic');
    expect(prompt.disabled).toBe(false);
  }
});

it('locks choices during a solve and closes on outside click', () => {
  render({ isLoading: true });
  expect(host.querySelectorAll('select:disabled')).toHaveLength(2);
  act(() => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
  expect(fields()).toHaveLength(0);
});
