export interface ModelInfo {
  id: string;
  name: string;
  provider: string;
}

export const PRO_MODELS: ModelInfo[] = [
  { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', provider: 'Google' },
  { id: 'claude-sonnet-5.6', name: 'Claude Sonnet 5.6', provider: 'Anthropic' },
  { id: 'grok-4.7', name: 'Grok 4.7', provider: 'xAI' },
  { id: 'gpt-5.2-codex', name: 'GPT-5.2 Codex', provider: 'OpenAI' },
];

export const FREE_MODEL: ModelInfo = {
  id: 'gemini-3.5-flash-lite',
  name: 'Gemini 3.5 Flash-Lite',
  provider: 'Google',
};

// Used by free users who paste their own Gemini API key; the app calls the
// Google Generative Language API directly, so `id` must be a native Gemini model ID.
// Must be a model on the Gemini API Free tier (AI Studio key, no billing account);
// 2.5 models are restricted to accounts that already used them.
export const BYO_MODEL: ModelInfo = {
  id: 'gemini-3.5-flash-lite',
  name: 'Gemini 3.5 Flash-Lite',
  provider: 'Google',
};

// Served by `get-models` to app releases that don't send `?v=2`. Those releases use
// `free_model.id` for BYO-key calls and their Rust only accepts 'gemini-2.5-flash',
// so this must stay frozen until those releases are retired.
export const LEGACY_FREE_MODEL: ModelInfo = {
  id: 'gemini-2.5-flash',
  name: 'Gemini 2.5 Flash',
  provider: 'Google',
};

// Deepgram speech-to-text model for live transcription (returned by `deepgram-key`).
export const TRANSCRIPTION_MODEL = 'nova-3';

export const DEFAULT_PRO_MODEL = 'gemini-4-hydrogen';

export const PRO_ROUTING = { sort: 'latency', allow_fallbacks: true } as const;

export const PRO_MODEL_IDS = PRO_MODELS.map(m => m.id);

export const MODEL_MAP: Record<string, string> = {
  'gpt-5.2-codex': 'openai/gpt-5.2-codex',
  'claude-sonnet-5.6': 'anthropic/claude-sonnet-5.6',
  'gemini-4-hydrogen': 'google/gemini-4-hydrogen',
  'grok-4.7': 'x-ai/grok-4.7',
  'gemini-3.5-flash-lite': 'google/gemini-3.5-flash-lite',
};
