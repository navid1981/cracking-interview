import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ComponentProps } from 'react';
import ModelsSettingsTab from './ModelsSettingsTab';
import type { ModelConfig } from '../../services/modelConfig';

type Props = ComponentProps<typeof ModelsSettingsTab>;

const models: ModelConfig = {
  pro_models: [
    { id: 'p1', name: 'Pro One', provider: 'OpenAI' },
    { id: 'p2', name: 'Pro Two', provider: 'Anthropic' },
  ],
  free_model: { id: 'f', name: 'Free Model', provider: 'Google' },
  byo_model: { id: 'b', name: 'BYO Model', provider: 'Google' },
  default_pro_model: 'p1',
  free_call_limit: 4,
  pro_request_limit: 150,
  pro_audio_seconds_limit: 36000,
  audio_session_max_seconds: 3600,
  free_allowed_domains: ['leetcode.com'],
  max_output_tokens: 16384,
} as ModelConfig;

const noop = () => {};
const base: Props = {
  isPaidUser: false,
  modelConfig: models,
  selectedModel: 'p1',
  onSelectedModelChange: noop,
  savedKey: undefined,
  usingByoKey: false,
  freeCallsUsed: 1,
  freeCallLimit: 4,
  freeCallLimitLabel: 4,
  freeCallsExhausted: false,
  freeSitesRestricted: true,
  proRequestLimitLabel: 150,
  byoKeyDraft: '',
  byoKeyError: '',
  byoKeyVerifying: false,
  onByoKeyDraftChange: noop,
  onSaveByoKey: noop,
  onRemoveByoKey: noop,
  onOpenKeyPage: noop,
  isSubscribing: false,
  onSubscribe: noop,
};
const render = (p: Partial<Props> = {}) => renderToStaticMarkup(<ModelsSettingsTab {...base} {...p} />);

describe('ModelsSettingsTab', () => {
  it('pro_user_gets_model_select_and_pro_features', () => {
    const html = render({ isPaidUser: true });
    expect(html).toContain('<select');
    expect(html).toContain('Pro One (OpenAI)');
    expect(html).toContain('Pro Two (Anthropic)');
    expect(html).toContain('</svg> Pro Features');
    expect(html).toContain('All 2 premium AI models');
    expect(html).toContain('150 requests per month');
    expect(html).not.toContain('Bring Your Own API Key');
    expect(html).not.toContain('Free Tier Limitations');
  });

  it('free_user_without_key_sees_optional_byo_text', () => {
    const html = render();
    expect(html).toContain('</svg> Bring Your Own API Key');
    expect(html).toContain('Optional: add your own Gemini API key');
    expect(html).toContain('Free Model (Google) - Free Tier');
    expect(html).toContain('3 of 4 free requests remaining');
    expect(html).toContain('Only works on: leetcode.com');
    expect(html).toContain('Paste your Gemini API key');
    expect(html).not.toContain('</svg> Active');
    expect(html).not.toContain('>Remove<');
    expect(html).not.toContain('<select');
  });

  it('free_user_with_key_uses_byo_model_and_shows_remove', () => {
    const html = render({ savedKey: 'AIzaXYZ1234', usingByoKey: true });
    expect(html).toContain('BYO Model (Google) - Your API Key');
    expect(html).toContain('</svg> Active');
    expect(html).toContain('A saved Gemini API key is used instead of your free tries');
    expect(html).toContain('••••1234');
    expect(html).toContain('>Remove<');
    expect(html).toContain('with your own key.');
    expect(html).toContain('BYO Model (with your API key)');
  });

  it('remove_hidden_while_typing_a_new_key', () => {
    expect(render({ savedKey: 'AIzaXYZ1234', usingByoKey: true, byoKeyDraft: 'new' })).not.toContain('>Remove<');
  });

  it('exhausted_free_user_without_key', () => {
    const html = render({ freeCallsUsed: 4, freeCallsExhausted: true });
    expect(html).toContain('Your 4 free tries are used.');
    expect(html).toContain('(with same domain restrictions)');
    expect(html).toContain('4 lifetime AI requests + Your own Gemini API key');
  });

  it('exhausted_free_user_with_key', () => {
    const html = render({ freeCallsUsed: 4, freeCallsExhausted: true, savedKey: 'AIzaXYZ1234', usingByoKey: true });
    expect(html).toContain('Unlimited with your API key');
  });

  it('loading_models', () => {
    expect(render({ modelConfig: null })).toContain('Loading models…');
  });

  it('byo_error_and_verifying', () => {
    const html = render({ byoKeyDraft: 'k', byoKeyError: 'bad key', byoKeyVerifying: true });
    expect(html).toContain('bad key');
    expect(html).toContain('</svg> Verifying…');
  });

  it('save_disabled_when_draft_empty', () => {
    expect(render()).toMatch(/<button[^>]*disabled=""[^>]*>Save &amp; Verify/);
  });
});
