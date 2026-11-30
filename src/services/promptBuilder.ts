// "Create with AI" for custom prompts: types, validation, reducer and transports.
// Privacy: nothing in this module may log the goal, the answers or the AI output.
import { invoke } from '@tauri-apps/api/core';

export const BUILDER_MAX_CALLS = 3;
const MAX_QUESTIONS = 5;
const MAX_OPTIONS = 6;
export const SYSTEM_PROMPT_MAX = 6000;
export const USER_PROMPT_MAX = 3000;
const MAX_REPAIR_ERRORS = 10;
const MAX_ERROR_LEN = 300;

export interface BuilderQuestion {
  id: string;
  text: string;
  type: 'choice' | 'multi' | 'text';
  options?: string[];
  help?: string;
}
export interface BuilderAnswer {
  id: string;
  question: string;
  answer: string | string[];
}
export interface GeneratedPrompt {
  systemPrompt: string;
  userPrompt: string;
  notes: string[];
}
export interface BuilderRepair {
  previous: { systemPrompt: string; userPrompt: string };
  errors: string[];
}
export interface GeminiConfig {
  selected_model: string;
  gemini_api_key: string;
  max_output_tokens: number;
}

// ---------- Errors ----------

export type BuilderErrorCode =
  | 'unauthorized' | 'quota_exceeded' | 'rate_limited' | 'session_invalid' | 'session_expired'
  | 'call_cap' | 'bad_model_output' | 'provider_error' | 'bad_request' | 'unknown';

const ERROR_CODES: readonly string[] = [
  'unauthorized', 'quota_exceeded', 'rate_limited', 'session_invalid', 'session_expired',
  'call_cap', 'bad_model_output', 'provider_error', 'bad_request',
];

export interface BuilderErrorInfo {
  code: BuilderErrorCode;
  message: string;
  sessionId?: string;
  callsUsed?: number;
  /** Transport-level failure of call A with no session learned: the server may have charged a session we cannot see. Never retry. */
  chargeUncertain?: boolean;
}

export const CONNECTION_LOST_MESSAGE =
  'The connection was lost. Your request may already have been used — check your remaining requests, then start again.';

export class BuilderError extends Error implements BuilderErrorInfo {
  code: BuilderErrorCode;
  sessionId?: string;
  callsUsed?: number;
  chargeUncertain?: boolean;
  /** Set by toBuilderError when the rejection was not a server JSON error (timeout, unreadable response, ...). */
  transportFailure?: boolean;
  constructor(code: BuilderErrorCode, message: string, extra: { sessionId?: string; callsUsed?: number } = {}) {
    super(message);
    this.name = 'BuilderError';
    this.code = code;
    this.sessionId = extra.sessionId;
    this.callsUsed = extra.callsUsed;
  }
}

/** Turns whatever `invoke` rejected with (raw JSON error body string, plain string, Error) into a BuilderError. */
export function toBuilderError(e: unknown): BuilderError {
  if (e instanceof BuilderError) return e;
  const text = typeof e === 'string' ? e : e instanceof Error ? e.message : 'Request failed';
  try {
    const body = JSON.parse(text) as Record<string, unknown>;
    if (body && typeof body === 'object' && typeof body.error === 'string') {
      const code = typeof body.code === 'string' && ERROR_CODES.includes(body.code) ? (body.code as BuilderErrorCode) : 'unknown';
      return new BuilderError(code, body.error, {
        sessionId: typeof body.session_id === 'string' ? body.session_id : undefined,
        callsUsed: typeof body.calls_used === 'number' ? body.calls_used : undefined,
      });
    }
  } catch {
    // not JSON: a readable message
  }
  const err = new BuilderError('unknown', text || 'Request failed');
  err.transportFailure = true;
  return err;
}

// ---------- JSON / questions parsing (mirrors supabase/functions/_shared/promptBuilder.ts) ----------

/** Tolerant JSON object extraction: bare, ```json fenced, or surrounded by prose. */
export function extractJsonObject(text: string): unknown | null {
  if (typeof text !== 'string') return null;
  const isObj = (v: unknown) => v !== null && typeof v === 'object';
  const tryParse = (s: string): unknown | null => {
    try {
      const v = JSON.parse(s);
      return isObj(v) ? v : null;
    } catch {
      return null;
    }
  };
  const trimmed = text.trim();
  if (!trimmed) return null;
  const direct = tryParse(trimmed);
  if (direct) return direct;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    const v = tryParse(fenced[1].trim());
    if (v) return v;
  }
  for (let start = trimmed.indexOf('{'); start !== -1; start = trimmed.indexOf('{', start + 1)) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < trimmed.length; i++) {
      const c = trimmed[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) {
          const v = tryParse(trimmed.slice(start, i + 1));
          if (v) return v;
          break;
        }
      }
    }
  }
  return null;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/** At most 5 questions, each with at most 6 options; invalid ones are dropped. [] when none is usable. */
export function parseQuestions(raw: unknown): BuilderQuestion[] {
  const list = Array.isArray(raw) ? raw : (raw as { questions?: unknown } | null)?.questions;
  if (!Array.isArray(list)) return [];
  const out: BuilderQuestion[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (out.length >= MAX_QUESTIONS) break;
    if (!item || typeof item !== 'object') continue;
    const q = item as Record<string, unknown>;
    const text = typeof q.text === 'string' ? q.text.trim() : '';
    const type = q.type;
    if (!text || (type !== 'choice' && type !== 'multi' && type !== 'text')) continue;
    let id = typeof q.id === 'string' && q.id.trim() ? clip(q.id.trim(), 40) : `q${out.length + 1}`;
    // Clip AFTER suffixing: the final id must stay <= 40 chars and unique.
    const base = id;
    for (let n = out.length + 1; seen.has(id); n++) {
      const suffix = `_${n}`;
      id = clip(base, 40 - suffix.length) + suffix;
    }
    seen.add(id);
    const question: BuilderQuestion = { id, text: clip(text, 400), type };
    if (type !== 'text') {
      const options = Array.isArray(q.options)
        ? q.options
            .filter((o): o is string => typeof o === 'string' && o.trim() !== '')
            .map((o) => clip(o.trim(), 120))
            .slice(0, MAX_OPTIONS)
        : [];
      if (options.length >= 2) question.options = options;
      else question.type = 'text';
    }
    if (typeof q.help === 'string' && q.help.trim()) question.help = clip(q.help.trim(), 300);
    out.push(question);
  }
  return out;
}

// ---------- Validation of the generated prompt ----------

const MARKERS = ['EXPLANATION_START', 'EXPLANATION_END', 'SOLUTION_START', 'SOLUTION_END'];
const APP_TOKENS = ['INTERVIEW_LANGUAGE', 'LANGUAGE'];

/** Placeholders are case-sensitive in the app, except {CONTENT}/{PROBLEM}: anything else must match exactly. */
function unknownTokens(text: string, known: Set<string>): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/\{([A-Za-z0-9_]+)\}/g)) {
    const name = m[1];
    const upper = name.toUpperCase();
    if (upper === 'CONTENT' || upper === 'PROBLEM') continue;
    if (!known.has(name)) found.add(`{${name}}`);
  }
  return [...found];
}

export function validateGenerated(
  raw: unknown,
  known: { variableNames: string[]; documentNames: string[] },
): { ok: true; value: GeneratedPrompt; warnings: string[] } | { ok: false; errors: string[] } {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const sys = r && typeof r.systemPrompt === 'string' ? r.systemPrompt : null;
  const usr = r && typeof r.userPrompt === 'string' ? r.userPrompt : null;
  const errors: string[] = [];
  if (sys === null || !sys.trim()) errors.push('systemPrompt is missing or empty.');
  if (usr === null || !usr.trim()) errors.push('userPrompt is missing or empty.');
  if (sys && sys.trim()) {
    for (const m of MARKERS) if (!sys.includes(m)) errors.push(`systemPrompt must contain the marker ${m}.`);
    if (sys.length > SYSTEM_PROMPT_MAX) errors.push(`systemPrompt is ${sys.length} characters; the maximum is ${SYSTEM_PROMPT_MAX}.`);
  }
  if (usr && usr.trim()) {
    if (!/\{(CONTENT|PROBLEM)\}/i.test(usr)) errors.push('userPrompt must contain {CONTENT} (or {PROBLEM}).');
    if (usr.length > USER_PROMPT_MAX) errors.push(`userPrompt is ${usr.length} characters; the maximum is ${USER_PROMPT_MAX}.`);
  }
  if (errors.length > 0 || sys === null || usr === null) {
    return { ok: false, errors: errors.slice(0, MAX_REPAIR_ERRORS).map((e) => clip(e, MAX_ERROR_LEN)) };
  }

  const knownKeys = new Set<string>([
    ...APP_TOKENS,
    ...known.variableNames,
    ...known.documentNames,
  ]);
  const warnings: string[] = [];
  for (const m of new Set(sys.match(/\{(?:CONTENT|PROBLEM)\}/gi) ?? [])) {
    warnings.push(`${m} in the system prompt is never filled.`);
  }
  for (const t of unknownTokens(`${sys}\n${usr}`, knownKeys)) {
    warnings.push(`${t} is not a built-in placeholder: create a variable or upload a document with that name, or it stays as literal text (placeholders are case-sensitive).`);
  }
  const modelNotes = r && Array.isArray(r.notes)
    ? r.notes.filter((n): n is string => typeof n === 'string' && n.trim() !== '').map((n) => clip(n.trim(), MAX_ERROR_LEN)).slice(0, 10)
    : [];
  const notes = [...modelNotes, ...warnings.filter((w) => !modelNotes.includes(w))];
  return { ok: true, value: { systemPrompt: sys, userPrompt: usr, notes }, warnings };
}

// ---------- Reducer ----------

export type BuilderState =
  | { phase: 'goal'; goal: string }
  | {
      phase: 'loadingQuestions';
      goal: string;
      /** true on a fresh start (new goal / start again): the dialog must call transport.reset() first. false on a retry of questions (reuse the session). */
      freshStart: boolean;
    }
  | { phase: 'form'; goal: string; questions: BuilderQuestion[]; callsUsed: number }
  | {
      phase: 'generating';
      goal: string;
      questions: BuilderQuestion[];
      answers: BuilderAnswer[];
      callsUsed: number;
      repair?: BuilderRepair;
    }
  | { phase: 'done'; goal: string; questions: BuilderQuestion[]; answers: BuilderAnswer[]; value: GeneratedPrompt; callsUsed: number }
  | {
      phase: 'error';
      goal: string;
      message: string;
      code?: BuilderErrorCode;
      /** What a retry would redo; null when nothing can be retried. */
      retry: 'questions' | 'generate' | null;
      canRetry: boolean;
      callsUsed: number;
      questions?: BuilderQuestion[];
      answers?: BuilderAnswer[];
      repair?: BuilderRepair;
    };

export type BuilderEvent =
  | { type: 'submitGoal'; goal: string }
  | { type: 'questionsLoaded'; questions: BuilderQuestion[]; callsUsed: number }
  | { type: 'questionsFailed'; error: BuilderErrorInfo; callsUsed: number }
  | { type: 'submitAnswers'; answers: BuilderAnswer[] }
  | { type: 'generateValid'; value: GeneratedPrompt; callsUsed: number }
  | { type: 'generateInvalid'; errors: string[]; previous: { systemPrompt: string; userPrompt: string }; callsUsed: number }
  | { type: 'generateFailed'; error: BuilderErrorInfo; callsUsed: number }
  | { type: 'retry' }
  | { type: 'reset' };

export const initialBuilderState: BuilderState = { phase: 'goal', goal: '' };

const STILL_INVALID = "The AI could not produce a prompt that works with the app. Nothing was saved. Try rephrasing your goal.";
const NO_REPAIR_LEFT = "The AI's result needed a fix, but this session has no request left to fix it. Nothing was saved. Start again.";

export function builderReducer(state: BuilderState, event: BuilderEvent): BuilderState {
  switch (event.type) {
    case 'submitGoal':
      if (state.phase !== 'goal' && state.phase !== 'error') return state;
      return { phase: 'loadingQuestions', goal: event.goal, freshStart: true };
    case 'questionsLoaded':
      if (state.phase !== 'loadingQuestions') return state;
      return { phase: 'form', goal: state.goal, questions: event.questions, callsUsed: event.callsUsed };
    case 'questionsFailed': {
      if (state.phase !== 'loadingQuestions') return state;
      // A retry of A uses a call and must leave one for generate.
      if (event.error.chargeUncertain) {
        return {
          phase: 'error', goal: state.goal, message: CONNECTION_LOST_MESSAGE, code: event.error.code,
          retry: null, canRetry: false, callsUsed: event.callsUsed,
        };
      }
      const canRetry = event.error.code !== 'call_cap' && event.callsUsed + 1 < BUILDER_MAX_CALLS && isRetryable(event.error.code);
      return {
        phase: 'error', goal: state.goal, message: event.error.message, code: event.error.code,
        retry: canRetry ? 'questions' : null, canRetry, callsUsed: event.callsUsed,
      };
    }
    case 'submitAnswers':
      if (state.phase !== 'form') return state;
      return { phase: 'generating', goal: state.goal, questions: state.questions, answers: event.answers, callsUsed: state.callsUsed };
    case 'generateValid':
      if (state.phase !== 'generating') return state;
      return { phase: 'done', goal: state.goal, questions: state.questions, answers: state.answers, value: event.value, callsUsed: event.callsUsed };
    case 'generateInvalid': {
      if (state.phase !== 'generating') return state;
      const base = { goal: state.goal, questions: state.questions, answers: state.answers, callsUsed: event.callsUsed };
      if (state.repair) {
        // exactly one repair
        return { phase: 'error', ...base, message: STILL_INVALID, retry: null, canRetry: false };
      }
      if (event.callsUsed >= BUILDER_MAX_CALLS) {
        return { phase: 'error', ...base, message: NO_REPAIR_LEFT, retry: null, canRetry: false };
      }
      return {
        phase: 'generating', ...base,
        repair: { previous: event.previous, errors: event.errors.slice(0, MAX_REPAIR_ERRORS) },
      };
    }
    case 'generateFailed': {
      if (state.phase !== 'generating') return state;
      const base = { goal: state.goal, questions: state.questions, answers: state.answers, repair: state.repair, callsUsed: event.callsUsed };
      if (event.error.code === 'call_cap') {
        // Never offer a repair/retry when the session has no call left.
        return {
          phase: 'error', ...base, code: 'call_cap', retry: null, canRetry: false,
          message: state.repair
            ? "The AI's first result needed a fix, but this session has no request left to fix it. Nothing was saved. Start again."
            : 'This session reached its request limit. Nothing was saved. Start again.',
        };
      }
      const canRetry = event.callsUsed < BUILDER_MAX_CALLS && isRetryable(event.error.code);
      return {
        phase: 'error', ...base, message: event.error.message, code: event.error.code,
        retry: canRetry ? 'generate' : null, canRetry,
      };
    }
    case 'retry':
      if (state.phase !== 'error' || !state.canRetry) return state;
      if (state.retry === 'questions') return { phase: 'loadingQuestions', goal: state.goal, freshStart: false };
      if (state.retry === 'generate' && state.questions && state.answers) {
        return {
          phase: 'generating', goal: state.goal, questions: state.questions, answers: state.answers,
          callsUsed: state.callsUsed, repair: state.repair,
        };
      }
      return state;
    case 'reset':
      return { phase: 'goal', goal: state.goal };
    default: {
      const _exhaustive: never = event;
      return _exhaustive;
    }
  }
}

/** True when the state just entered is a fresh start: call `transport.reset()` before running call A. */
export function shouldResetTransport(next: BuilderState): boolean {
  return next.phase === 'loadingQuestions' && next.freshStart;
}

function isRetryable(code: BuilderErrorCode): boolean {
  return code === 'bad_model_output' || code === 'provider_error' || code === 'unknown';
}

// ---------- Transports ----------

/**
 * Dialog rule: call `reset()` on every FRESH start (new goal after a `reset` event, or "start again" after an
 * error from the generate phase), see `shouldResetTransport`. Do NOT call it when retrying `questions` after
 * `bad_model_output`: that retry must reuse the same session.
 */
export interface BuilderTransport {
  /** Forget the session / local call count so the next `questions` starts a brand-new session. */
  reset(): void;
  questions(goal: string): Promise<{ questions: BuilderQuestion[]; callsUsed: number }>;
  generate(
    goal: string,
    answers: BuilderAnswer[],
    repair?: BuilderRepair,
  ): Promise<{ result: unknown; callsUsed: number }>;
}

/** JSON body that never contains null/undefined values (the server rejects `repair: null`). */
function bodyOf(fields: Record<string, unknown>): string {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null) clean[k] = v;
  return JSON.stringify(clean);
}

async function proxyRequest(fields: Record<string, unknown>, accessToken: string): Promise<Record<string, unknown>> {
  try {
    return (await invoke('prompt_builder_request', { bodyJson: bodyOf(fields), accessToken })) as Record<string, unknown>;
  } catch (e) {
    throw toBuilderError(e);
  }
}

export function createProxyTransport(args: { model: string; accessToken: string }): BuilderTransport {
  let sessionId: string | undefined;
  return {
    reset() {
      sessionId = undefined;
    },
    async questions(goal) {
      try {
        const res = await proxyRequest({ action: 'questions', model: args.model, goal, session_id: sessionId }, args.accessToken);
        if (typeof res.session_id === 'string') sessionId = res.session_id;
        const questions = parseQuestions(res.questions);
        if (questions.length === 0) {
          throw new BuilderError('bad_model_output', 'The AI did not return usable questions', {
            sessionId, callsUsed: typeof res.calls_used === 'number' ? res.calls_used : undefined,
          });
        }
        return { questions, callsUsed: typeof res.calls_used === 'number' ? res.calls_used : 1 };
      } catch (e) {
        const err = toBuilderError(e);
        if (err.sessionId) sessionId = err.sessionId; // a retry of A reuses the same session
        // No session learned and not a server JSON error: the server may have charged a session we
        // never saw, so a retry (which opens a new session) could charge twice.
        if (err.transportFailure && !sessionId) err.chargeUncertain = true;
        throw err;
      }
    },
    async generate(goal, answers, repair) {
      if (!sessionId) throw new BuilderError('session_invalid', 'No Create with AI session. Start again.');
      const res = await proxyRequest(
        { action: 'generate', session_id: sessionId, model: args.model, goal, answers, repair },
        args.accessToken,
      );
      return { result: res.result, callsUsed: typeof res.calls_used === 'number' ? res.calls_used : BUILDER_MAX_CALLS };
    },
  };
}

export function createDirectTransport(args: { accessToken: string; geminiConfig: GeminiConfig }): BuilderTransport {
  let calls = 0;

  async function step(step: 'questions' | 'generate', fields: Record<string, unknown>): Promise<unknown> {
    // Reserve the slot SYNCHRONOUSLY (before any await) so concurrent calls (double click, StrictMode
    // double effect) cannot both pass the check.
    if (calls >= BUILDER_MAX_CALLS) {
      throw new BuilderError('call_cap', 'This session reached its request limit.', { callsUsed: calls });
    }
    calls += 1;
    let res: Record<string, unknown>;
    try {
      res = await proxyRequest({ action: 'messages_only', step, ...fields }, args.accessToken);
    } catch (e) {
      // No Gemini call was made, so hand the slot back. Once Gemini is invoked the slot stays used,
      // success or failure (conservative: a failed Gemini call may still have been billed).
      calls -= 1;
      throw e;
    }
    let text: string;
    try {
      const prompt = (await invoke('flatten_builder_messages', { messagesJson: JSON.stringify(res.messages ?? []) })) as string;
      text = (await invoke('query_ai_direct', { prompt, config: args.geminiConfig })) as string;
    } catch (e) {
      const err = toBuilderError(e);
      throw new BuilderError(err.code === 'unknown' ? 'provider_error' : err.code, err.message, { callsUsed: calls });
    }
    const obj = extractJsonObject(text);
    if (obj === null) throw new BuilderError('bad_model_output', 'The AI did not return usable JSON', { callsUsed: calls });
    return obj;
  }

  return {
    reset() {
      calls = 0;
    },
    async questions(goal) {
      const obj = await step('questions', { goal });
      const questions = parseQuestions(obj);
      if (questions.length === 0) {
        throw new BuilderError('bad_model_output', 'The AI did not return usable questions', { callsUsed: calls });
      }
      return { questions, callsUsed: calls };
    },
    async generate(goal, answers, repair) {
      const result = await step('generate', { goal, answers, repair });
      return { result, callsUsed: calls };
    },
  };
}

// ---------- Orchestration helpers (effects for the dialog) ----------

type Dispatch = (event: BuilderEvent) => void;

/** Call A. `callsUsedHint` is used for a failed call whose error carries no count. */
export async function runQuestionsStep(
  transport: BuilderTransport,
  goal: string,
  dispatch: Dispatch,
  callsUsedHint = 1,
): Promise<void> {
  try {
    const { questions, callsUsed } = await transport.questions(goal);
    dispatch({ type: 'questionsLoaded', questions, callsUsed });
  } catch (e) {
    const error = toBuilderError(e);
    dispatch({ type: 'questionsFailed', error, callsUsed: error.callsUsed ?? callsUsedHint });
  }
}

/** Call B (or the single repair when `state.repair` is set): generate, validate, dispatch the outcome. */
export async function runGenerateStep(
  transport: BuilderTransport,
  state: Extract<BuilderState, { phase: 'generating' }>,
  known: { variableNames: string[]; documentNames: string[] },
  dispatch: Dispatch,
): Promise<void> {
  try {
    const { result, callsUsed } = await transport.generate(state.goal, state.answers, state.repair);
    const checked = validateGenerated(result, known);
    if (checked.ok) {
      dispatch({ type: 'generateValid', value: checked.value, callsUsed });
      return;
    }
    const r = result && typeof result === 'object' ? (result as Record<string, unknown>) : {};
    const previous = {
      systemPrompt: typeof r.systemPrompt === 'string' ? clip(r.systemPrompt, SYSTEM_PROMPT_MAX) : '',
      userPrompt: typeof r.userPrompt === 'string' ? clip(r.userPrompt, USER_PROMPT_MAX) : '',
    };
    dispatch({ type: 'generateInvalid', errors: checked.errors, previous, callsUsed });
  } catch (e) {
    const error = toBuilderError(e);
    dispatch({ type: 'generateFailed', error, callsUsed: error.callsUsed ?? state.callsUsed + 1 });
  }
}
