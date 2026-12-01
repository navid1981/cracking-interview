import { invoke } from '@tauri-apps/api/core';
import { PromptTemplate, normalizeTemplateId } from './prompts';
import type { CustomPrompt } from './prompts';
import {
  DEFAULT_LANGUAGES,
  LANGUAGE_NAME,
  MAX_VARIABLES,
  ensureSeeded,
  getChosenValues,
  getVariables,
  mergeChosenValues,
  sanitizeVariables,
  saveVariables,
  setChosenValue,
  type PromptVariable,
} from './variables';

/**
 * Cross-process prompt synchronization.
 *
 * Prompt selection and custom prompt definitions live in WebView
 * `localStorage`, which is scoped to the WebView2 profile. The desktop
 * worker runs an isolated profile (`WebView2_DeskWorker`), so it cannot
 * see the main GUI's prompts. The Rust backend owns a shared
 * `prompt-state.json` in the app config dir; this service keeps the local
 * `localStorage` view and the shared file in sync in both directions:
 *
 * - local edits (selection, custom prompt CRUD, built-in overrides) are
 *   detected by polling the serialized local bundle and pushed;
 * - changes made by the other process are detected via the backend
 *   revision counter, applied to `localStorage`, and reported through
 *   `onRemoteChange` so React state can refresh.
 *
 * Conflict model: last-writer-wins, coordinated by the backend revision.
 */

export interface BuiltinPromptOverride {
  system: string | null;
  user: string | null;
}

export interface PromptBundle {
  selectedTemplateId: string | null;
  customPrompts: CustomPrompt[];
  builtinOverrides: Record<string, BuiltinPromptOverride>;
  variables: PromptVariable[];
  variableValues: Record<string, string>;
}

interface SharedPromptState extends PromptBundle {
  schemaVersion: number;
  revision: number;
  updatedAtUnixMs: number;
}

const SELECTED_KEY = 'prompt_template';
const CUSTOM_PROMPTS_KEY = 'custom_prompts';

export function collectLocalPromptBundle(): PromptBundle {
  ensureSeeded();
  let customPrompts: CustomPrompt[] = [];
  try {
    const parsed = JSON.parse(localStorage.getItem(CUSTOM_PROMPTS_KEY) || '[]');
    if (Array.isArray(parsed)) {
      customPrompts = parsed;
    }
  } catch {
    customPrompts = [];
  }

  const builtinOverrides: Record<string, BuiltinPromptOverride> = {};
  for (const id of Object.values(PromptTemplate)) {
    const system = localStorage.getItem(`custom_${id}_system`);
    const user = localStorage.getItem(`custom_${id}_user`);
    if (system !== null || user !== null) {
      builtinOverrides[id] = { system, user };
    }
  }

  return {
    selectedTemplateId: localStorage.getItem(SELECTED_KEY),
    customPrompts,
    builtinOverrides,
    variables: getVariables(),
    variableValues: getChosenValues(),
  };
}

export function applySharedPromptBundle(bundle: PromptBundle): void {
  applyVariablesFromBundle(bundle);
  localStorage.setItem(CUSTOM_PROMPTS_KEY, JSON.stringify(bundle.customPrompts ?? []));
  if (bundle.selectedTemplateId) {
    localStorage.setItem(SELECTED_KEY, normalizeTemplateId(bundle.selectedTemplateId));
  } else {
    localStorage.removeItem(SELECTED_KEY);
  }
  for (const id of Object.values(PromptTemplate)) {
    const override = bundle.builtinOverrides?.[id];
    if (override?.system != null) {
      localStorage.setItem(`custom_${id}_system`, override.system);
    } else {
      localStorage.removeItem(`custom_${id}_system`);
    }
    if (override?.user != null) {
      localStorage.setItem(`custom_${id}_user`, override.user);
    } else {
      localStorage.removeItem(`custom_${id}_user`);
    }
  }
}

function applyVariablesFromBundle(bundle: PromptBundle): void {
  // Seed first so an unseeded profile has definitions to merge against
  // (otherwise the merge would prune every local choice).
  ensureSeeded();
  const localChosen = getChosenValues();
  if (bundle.variables && bundle.variables.length > 0) {
    // Synced definitions are not trusted: drop reserved names, bad names and placeholder-bearing values, and
    // keep the undeletable LANGUAGE variable even if the remote lacks it or its values were all invalid.
    const clean = sanitizeVariables(bundle.variables);
    if (!clean.some((v) => v.name === LANGUAGE_NAME)) {
      clean.unshift({ name: LANGUAGE_NAME, values: [...DEFAULT_LANGUAGES] });
    }
    // LANGUAGE (built-in, never counted) + at most MAX_VARIABLES user variables; sanitize already caps users.
    saveVariables(clean.slice(0, MAX_VARIABLES + 1));
  }
  // Remote keys win; keys absent from the remote map keep the local choice. A valid INTERVIEW_LANGUAGE pick
  // (built-in, not a stored definition) is kept too.
  const merged = mergeChosenValues(localChosen, bundle.variableValues, getVariables());
  for (const [name, value] of Object.entries(merged)) {
    setChosenValue(name, value);
  }
}

/** True when the variable definitions are exactly the untouched seed. */
function isSeedVariables(variables: PromptVariable[]): boolean {
  if (variables.length === 0) return true;
  if (variables.length !== 1) return false;
  const [v] = variables;
  return (
    v.name === 'LANGUAGE' &&
    v.values.length === DEFAULT_LANGUAGES.length &&
    v.values.every((x, i) => x === DEFAULT_LANGUAGES[i])
  );
}

/**
 * A bundle with no real prompt data. The untouched seeded LANGUAGE variable
 * does not count: a fresh worker profile would otherwise seed an empty
 * shared file and the main window would pull `customPrompts: []`.
 */
export function isEmptyBundle(bundle: PromptBundle): boolean {
  return (
    !bundle.selectedTemplateId &&
    bundle.customPrompts.length === 0 &&
    Object.keys(bundle.builtinOverrides).length === 0 &&
    isSeedVariables(bundle.variables ?? []) &&
    Object.keys(bundle.variableValues ?? {}).length === 0
  );
}

/**
 * Real prompt data required before this profile may CREATE the shared file.
 * Variables / chosen values alone never qualify: a worker profile gets a
 * restored LANGUAGE choice from the session snapshot and would otherwise
 * push empty prompts and wipe the main window's.
 */
function hasPromptData(bundle: PromptBundle): boolean {
  return (
    !!bundle.selectedTemplateId ||
    bundle.customPrompts.length > 0 ||
    Object.keys(bundle.builtinOverrides).length > 0
  );
}

function bundleOf(state: SharedPromptState): PromptBundle {
  return {
    selectedTemplateId: state.selectedTemplateId ?? null,
    customPrompts: state.customPrompts ?? [],
    builtinOverrides: state.builtinOverrides ?? {},
    variables: state.variables ?? [],
    variableValues: state.variableValues ?? {},
  };
}

export function startPromptStateSync(
  handlers: {
    onRemoteChange?: (bundle: PromptBundle) => void;
    onInitialSync?: () => void;
  } = {},
): () => void {
  let stopped = false;
  let initialized = false;
  let applyingRemote = false;
  let knownRevision = 0;
  let lastLocalKey = '';

  const keyOf = (bundle: PromptBundle) => JSON.stringify(bundle);

  async function push(bundle: PromptBundle): Promise<void> {
    const saved = await invoke<SharedPromptState>('save_prompt_state', {
      snapshot: {
        schemaVersion: 1,
        revision: 0,
        updatedAtUnixMs: Date.now(),
        selectedTemplateId: bundle.selectedTemplateId,
        customPrompts: bundle.customPrompts,
        builtinOverrides: bundle.builtinOverrides,
        variables: bundle.variables,
        variableValues: bundle.variableValues,
      },
    });
    knownRevision = saved.revision;
  }

  // True in the `--desktop-worker` process. A worker never CREATES the shared file: its profile is
  // isolated and may hold prompt data of its own (e.g. a template picked or auto-switched there),
  // and seeding a missing file from it would hand the main window an empty/foreign prompt list.
  let isWorker = false;

  async function init(): Promise<void> {
    try {
      isWorker = (await invoke<boolean>('is_desktop_worker').catch(() => false)) === true;
      const remote = await invoke<SharedPromptState | null>('get_prompt_state');
      if (remote) {
        applyingRemote = true;
        applySharedPromptBundle(bundleOf(remote));
        applyingRemote = false;
        knownRevision = remote.revision;
        handlers.onInitialSync?.();
      } else {
        // No shared state yet: seed it from this profile, but only if this
        // profile actually has prompt data — an empty desktop-worker
        // profile must not overwrite the main GUI's prompts with nothing.
        const local = collectLocalPromptBundle();
        if (!isWorker && hasPromptData(local)) {
          await push(local);
        }
      }
    } catch {
      // Backend unavailable (e.g. plain browser dev): localStorage-only mode.
    }
    lastLocalKey = keyOf(collectLocalPromptBundle());
    initialized = true;
  }

  async function tick(): Promise<void> {
    if (stopped || !initialized || applyingRemote) {
      return;
    }
    try {
      const local = collectLocalPromptBundle();
      if (keyOf(local) !== lastLocalKey) {
        if (knownRevision === 0 && (isWorker || !hasPromptData(local))) {
          // Never create the shared file from variables alone, nor from a desktop worker.
          lastLocalKey = keyOf(local);
        } else {
          lastLocalKey = keyOf(local);
          await push(local);
          return;
        }
      }
      const remote = await invoke<SharedPromptState | null>('get_prompt_state');
      if (remote && remote.revision > knownRevision) {
        knownRevision = remote.revision;
        applyingRemote = true;
        const bundle = bundleOf(remote);
        applySharedPromptBundle(bundle);
        applyingRemote = false;
        lastLocalKey = keyOf(collectLocalPromptBundle());
        handlers.onRemoteChange?.(bundle);
      }
    } catch {
      // Transient IPC errors are fine; the next tick retries.
    }
  }

  void init();
  const timer = setInterval(() => {
    void tick();
  }, 1000);

  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
