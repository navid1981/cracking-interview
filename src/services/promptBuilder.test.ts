import { describe, it, expect, beforeEach, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

import {
  BUILDER_MAX_CALLS,
  BuilderError,
  builderReducer,
  createDirectTransport,
  createProxyTransport,
  extractJsonObject,
  parseQuestions,
  runGenerateStep,
  shouldResetTransport,
  validateGenerated,
  type BuilderEvent,
  type BuilderState,
  type BuilderTransport,
} from './promptBuilder';

const mockInvoke = vi.mocked(invoke);
beforeEach(() => {
  mockInvoke.mockReset();
});

const KNOWN = { variableNames: [], documentNames: [] };
const SYS = 'RESPONSE FORMAT\nEXPLANATION_START\nx\nEXPLANATION_END\nSOLUTION_START\ny\nSOLUTION_END';
const USER = 'Do the task.\n{CONTENT}';
const good = { systemPrompt: SYS, userPrompt: USER, notes: [] as string[] };

describe('extractJsonObject', () => {
  it('extract_json_handles_bare_fenced_and_prose', () => {
    expect(extractJsonObject('{"a":1}')).toEqual({ a: 1 });
    expect(extractJsonObject('```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(extractJsonObject('Sure! Here:\n{"a":{"b":"}"}}\nHope that helps')).toEqual({ a: { b: '}' } });
  });
  it('extract_json_returns_null_for_garbage', () => {
    expect(extractJsonObject('no json here')).toBeNull();
    expect(extractJsonObject('{broken')).toBeNull();
    expect(extractJsonObject('')).toBeNull();
    expect(extractJsonObject(undefined as unknown as string)).toBeNull();
  });
});

describe('parseQuestions', () => {
  it('parse_questions_caps_and_drops_invalid', () => {
    const q = (i: number) => ({ id: `q${i}`, text: `Question ${i}?`, type: 'text' });
    expect(parseQuestions({ questions: [1, 2, 3, 4, 5, 6].map(q) })).toHaveLength(5);
    const opts = parseQuestions({
      questions: [{ id: 'a', text: 'T', type: 'choice', options: ['1', '2', '3', '4', '5', '6', '7', '8'] }],
    });
    expect(opts[0].options).toHaveLength(6);
    const mixed = parseQuestions({
      questions: [
        { id: 'a', text: '', type: 'text' },
        { id: 'b', text: 'ok', type: 'weird' },
        { id: 'c', text: 'good', type: 'text', help: 'use {RESUME}' },
      ],
    });
    expect(mixed).toHaveLength(1);
    expect(mixed[0].id).toBe('c');
    expect(mixed[0].help).toBe('use {RESUME}');
    expect(parseQuestions({ questions: [{ text: '', type: 'x' }] })).toEqual([]);
    expect(parseQuestions(null)).toEqual([]);
    expect(parseQuestions({ questions: 'nope' })).toEqual([]);
  });
  it('client_parse_questions_duplicate_long_ids_stay_within_40_chars_and_unique', () => {
    const long = 'x'.repeat(60);
    const out = parseQuestions({
      questions: [1, 2, 3, 4, 5].map(i => ({ id: long, text: `Q${i}?`, type: 'text' })),
    });
    expect(out).toHaveLength(5);
    for (const q of out) expect(q.id.length).toBeLessThanOrEqual(40);
    expect(new Set(out.map(q => q.id)).size).toBe(5);
  });
  it('parse_questions_dedupe_skips_taken_suffix', () => {
    const out = parseQuestions({
      questions: ['a', 'a_3', 'a'].map(id => ({ id, text: 'Q?', type: 'text' })),
    });
    expect(out.map(q => q.id)).toEqual(['a', 'a_3', 'a_4']);
  });
  it('parse_questions_single_option_degrades_to_text_and_dedupes_ids', () => {
    const out = parseQuestions({
      questions: [
        { id: 'a', text: 'One option only', type: 'choice', options: ['only'] },
        { id: 'a', text: 'Dup', type: 'text' },
      ],
    });
    expect(out[0].type).toBe('text');
    expect(out[0].options).toBeUndefined();
    expect(out[1].id).toBe('a_2');
  });
});

describe('validateGenerated', () => {
  it('validate_requires_markers_and_content_placeholder', () => {
    expect(validateGenerated(good, KNOWN).ok).toBe(true);
    const r = validateGenerated({ systemPrompt: 'no markers', userPrompt: 'no placeholder' }, KNOWN);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const text = r.errors.join('\n');
      for (const m of ['EXPLANATION_START', 'EXPLANATION_END', 'SOLUTION_START', 'SOLUTION_END', '{CONTENT}']) {
        expect(text).toContain(m);
      }
    }
    expect(validateGenerated(null, KNOWN).ok).toBe(false);
    expect(validateGenerated({ systemPrompt: SYS }, KNOWN).ok).toBe(false);
  });
  it('validate_accepts_problem_alias', () => {
    expect(validateGenerated({ ...good, userPrompt: 'Solve {PROBLEM}' }, KNOWN).ok).toBe(true);
  });
  it('validate_unknown_placeholders_are_warnings_not_errors', () => {
    const r = validateGenerated(
      { ...good, systemPrompt: `${SYS}\n{TONE}`, userPrompt: 'Use {RESUME} {CONTENT}' },
      KNOWN,
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.warnings.join(' ')).toContain('{TONE}');
      expect(r.warnings.join(' ')).toContain('{RESUME}');
      expect(r.value.notes.join(' ')).toContain('{RESUME}');
    }
    const clean = validateGenerated(
      {
        ...good,
        systemPrompt: `${SYS}\n{LANGUAGE} {INTERVIEW_LANGUAGE} {MY_VAR}`,
        userPrompt: '{CONTENT} {MY_DOC}',
      },
      { variableNames: ['MY_VAR'], documentNames: ['MY_DOC'] },
    );
    expect(clean.ok).toBe(true);
    if (clean.ok) expect(clean.warnings).toEqual([]);
  });
  it('validate_warns_when_content_in_system_prompt', () => {
    const r = validateGenerated({ ...good, systemPrompt: `${SYS}\n{CONTENT}` }, KNOWN);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.warnings.join(' ')).toContain('never filled');
  });
  it('validate_enforces_length_caps', () => {
    expect(validateGenerated({ ...good, systemPrompt: SYS + 'a'.repeat(6000) }, KNOWN).ok).toBe(false);
    expect(validateGenerated({ ...good, userPrompt: USER + 'a'.repeat(3000) }, KNOWN).ok).toBe(false);
    const sys = SYS + 'a'.repeat(6000 - SYS.length);
    const usr = USER + 'a'.repeat(3000 - USER.length);
    expect(validateGenerated({ ...good, systemPrompt: sys, userPrompt: usr }, KNOWN).ok).toBe(true);
  });
});

const run = (events: BuilderEvent[], from?: BuilderState) =>
  events.reduce(builderReducer, from ?? ({ phase: 'goal', goal: '' } as BuilderState));
const Q = [{ id: 'q1', text: 'Tone?', type: 'text' as const }];
const ANS = [{ id: 'q1', question: 'Tone?', answer: 'formal' }];
const prev = { systemPrompt: 'a', userPrompt: 'b' };

describe('builderReducer', () => {
  it('reducer_happy_path', () => {
    let s = run([{ type: 'submitGoal', goal: 'make a prompt' }]);
    expect(s.phase).toBe('loadingQuestions');
    s = builderReducer(s, { type: 'questionsLoaded', questions: Q, callsUsed: 1 });
    expect(s.phase).toBe('form');
    s = builderReducer(s, { type: 'submitAnswers', answers: ANS });
    expect(s.phase).toBe('generating');
    s = builderReducer(s, { type: 'generateValid', value: { ...good }, callsUsed: 2 });
    expect(s).toMatchObject({ phase: 'done', value: good });
  });
  it('reducer_repair_then_error_when_still_invalid', () => {
    let s = run([
      { type: 'submitGoal', goal: 'g' },
      { type: 'questionsLoaded', questions: Q, callsUsed: 1 },
      { type: 'submitAnswers', answers: ANS },
    ]);
    s = builderReducer(s, { type: 'generateInvalid', errors: ['e1'], previous: prev, callsUsed: 2 });
    expect(s).toMatchObject({ phase: 'generating', repair: { previous: prev, errors: ['e1'] } });
    s = builderReducer(s, { type: 'generateInvalid', errors: ['e2'], previous: prev, callsUsed: 3 });
    expect(s.phase).toBe('error');
    expect('value' in s).toBe(false);
    if (s.phase === 'error') {
      expect(s.canRetry).toBe(false);
      expect(s.goal).toBe('g');
    }
  });
  it('reducer_no_repair_when_no_call_left', () => {
    let s = run([
      { type: 'submitGoal', goal: 'g' },
      { type: 'questionsLoaded', questions: Q, callsUsed: 2 },
      { type: 'submitAnswers', answers: ANS },
    ]);
    s = builderReducer(s, { type: 'generateInvalid', errors: ['e'], previous: prev, callsUsed: 3 });
    expect(s.phase).toBe('error');
  });
  it('reducer_failed_questions_allows_retry_within_cap', () => {
    let s = run([{ type: 'submitGoal', goal: 'keep me' }]);
    s = builderReducer(s, { type: 'questionsFailed', error: { code: 'bad_model_output', message: 'x' }, callsUsed: 1 });
    expect(s).toMatchObject({ phase: 'error', retry: 'questions', canRetry: true, goal: 'keep me' });
    s = builderReducer(s, { type: 'retry' });
    expect(s).toMatchObject({ phase: 'loadingQuestions', goal: 'keep me' });
    // second failed A leaves no slot for generate: no more retries
    s = builderReducer(s, { type: 'questionsFailed', error: { code: 'bad_model_output', message: 'x' }, callsUsed: 2 });
    expect(s).toMatchObject({ phase: 'error', canRetry: false });
    const stay = builderReducer(s, { type: 'retry' });
    expect(stay).toBe(s);
  });
  it('call_cap_after_generate_is_not_repairable', () => {
    let s = run([
      { type: 'submitGoal', goal: 'g' },
      { type: 'questionsLoaded', questions: Q, callsUsed: 2 },
      { type: 'submitAnswers', answers: ANS },
    ]);
    s = builderReducer(s, { type: 'generateInvalid', errors: ['e'], previous: prev, callsUsed: 2 });
    expect(s.phase).toBe('generating');
    s = builderReducer(s, { type: 'generateFailed', error: { code: 'call_cap', message: 'cap' }, callsUsed: 3 });
    expect(s).toMatchObject({ phase: 'error', canRetry: false, retry: null });
    if (s.phase === 'error') expect(s.message.toLowerCase()).toContain('fix');
  });
  it('reducer_generate_failure_keeps_answers_and_allows_retry', () => {
    let s = run([
      { type: 'submitGoal', goal: 'g' },
      { type: 'questionsLoaded', questions: Q, callsUsed: 1 },
      { type: 'submitAnswers', answers: ANS },
    ]);
    s = builderReducer(s, { type: 'generateFailed', error: { code: 'provider_error', message: 'x' }, callsUsed: 2 });
    expect(s).toMatchObject({ phase: 'error', retry: 'generate', canRetry: true, answers: ANS });
    s = builderReducer(s, { type: 'retry' });
    expect(s).toMatchObject({ phase: 'generating', answers: ANS });
  });
  it('reducer_ignores_events_in_wrong_phase', () => {
    const s = run([]);
    expect(builderReducer(s, { type: 'generateValid', value: good, callsUsed: 2 })).toBe(s);
  });
  it('reducer_reset_returns_to_goal_keeping_text', () => {
    const s = run([{ type: 'submitGoal', goal: 'g' }, { type: 'reset' }]);
    expect(s).toMatchObject({ phase: 'goal', goal: 'g' });
  });
});

describe('proxy transport', () => {
  it('proxy_transport_surfaces_error_code_and_session_id', async () => {
    mockInvoke.mockRejectedValueOnce(
      JSON.stringify({ error: 'nope', code: 'bad_model_output', session_id: 'sid-1', calls_used: 1 }),
    );
    const t = createProxyTransport({ model: 'm', accessToken: 'tok' });
    await expect(t.questions('goal')).rejects.toMatchObject({
      name: 'BuilderError',
      code: 'bad_model_output',
      sessionId: 'sid-1',
      callsUsed: 1,
      message: 'nope',
    });
    // the retry of A reuses the session id
    mockInvoke.mockResolvedValueOnce({ session_id: 'sid-1', calls_used: 2, questions: Q });
    const r = await t.questions('goal');
    expect(r).toEqual({ questions: Q, callsUsed: 2 });
    const body = JSON.parse((mockInvoke.mock.calls[1][1] as { bodyJson: string }).bodyJson);
    expect(body).toMatchObject({ action: 'questions', model: 'm', goal: 'goal', session_id: 'sid-1' });
    expect(mockInvoke.mock.calls[1][0]).toBe('prompt_builder_request');
    expect((mockInvoke.mock.calls[1][1] as { accessToken: string }).accessToken).toBe('tok');
  });
  it('proxy_transport_non_json_rejection_becomes_readable_error', async () => {
    mockInvoke.mockRejectedValueOnce('network down');
    const t = createProxyTransport({ model: 'm', accessToken: 't' });
    const e = await t.questions('g').catch((x) => x);
    expect(e).toBeInstanceOf(BuilderError);
    expect(e.message).toBe('network down');
    expect(e.sessionId).toBeUndefined();
  });
  it('proxy_transport_generate_uses_kept_session_and_omit_null_keys', async () => {
    mockInvoke.mockResolvedValueOnce({ session_id: 'sid-9', calls_used: 1, questions: Q });
    mockInvoke.mockResolvedValueOnce({ calls_used: 2, result: good });
    const t = createProxyTransport({ model: 'm', accessToken: 't' });
    await t.questions('g');
    const out = await t.generate('g', ANS);
    expect(out).toEqual({ result: good, callsUsed: 2 });
    const raw = (mockInvoke.mock.calls[1][1] as { bodyJson: string }).bodyJson;
    const body = JSON.parse(raw);
    expect(body).toMatchObject({ action: 'generate', session_id: 'sid-9', answers: ANS });
    expect('repair' in body).toBe(false);
    expect(raw).not.toContain('null');
    mockInvoke.mockResolvedValueOnce({ calls_used: 3, result: good });
    await t.generate('g', ANS, { previous: prev, errors: ['e'] });
    const body2 = JSON.parse((mockInvoke.mock.calls[2][1] as { bodyJson: string }).bodyJson);
    expect(body2.repair).toEqual({ previous: prev, errors: ['e'] });
  });
  it('proxy_transport_generate_without_session_fails_locally', async () => {
    const t = createProxyTransport({ model: 'm', accessToken: 't' });
    await expect(t.generate('g', ANS)).rejects.toMatchObject({ code: 'session_invalid' });
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});

describe('direct transport', () => {
  const cfg = { selected_model: 'gemini-x', gemini_api_key: 'KEY', max_output_tokens: 4000 };
  function wire(texts: string[]) {
    const queue = [...texts];
    mockInvoke.mockImplementation(async (...a: unknown[]) => {
      const cmd = a[0];
      if (cmd === 'prompt_builder_request') return { messages: [{ role: 'system', content: 's' }], capabilities_version: 'v' };
      if (cmd === 'flatten_builder_messages') return 'FLAT';
      if (cmd === 'query_ai_direct') return queue.shift() ?? '';
      throw new Error(`unexpected ${String(cmd)}`);
    });
  }
  it('direct_transport_stops_after_3_calls', async () => {
    wire([
      JSON.stringify({ questions: Q }),
      JSON.stringify(good),
      JSON.stringify(good),
    ]);
    const t = createDirectTransport({ accessToken: 'tok', geminiConfig: cfg });
    expect((await t.questions('g')).callsUsed).toBe(1);
    expect((await t.generate('g', ANS)).callsUsed).toBe(2);
    expect((await t.generate('g', ANS, { previous: prev, errors: ['e'] })).callsUsed).toBe(3);
    mockInvoke.mockClear();
    await expect(t.generate('g', ANS)).rejects.toMatchObject({ code: 'call_cap' });
    await expect(t.questions('g')).rejects.toMatchObject({ code: 'call_cap' });
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(BUILDER_MAX_CALLS).toBe(3);
  });
  it('direct_transport_never_uses_proxy_questions_or_generate_and_omits_nulls', async () => {
    wire([JSON.stringify({ questions: Q }), JSON.stringify(good)]);
    const t = createDirectTransport({ accessToken: 'tok', geminiConfig: cfg });
    await t.questions('g');
    await t.generate('g', ANS);
    const proxyCalls = mockInvoke.mock.calls.filter((c) => c[0] === 'prompt_builder_request');
    expect(proxyCalls).toHaveLength(2);
    for (const c of proxyCalls) {
      const raw = (c[1] as { bodyJson: string }).bodyJson;
      const body = JSON.parse(raw);
      expect(body.action).toBe('messages_only');
      expect(raw).not.toContain('null');
    }
    expect(JSON.parse((proxyCalls[0][1] as { bodyJson: string }).bodyJson).step).toBe('questions');
    expect('repair' in JSON.parse((proxyCalls[1][1] as { bodyJson: string }).bodyJson)).toBe(false);
    const q = mockInvoke.mock.calls.find((c) => c[0] === 'query_ai_direct')!;
    expect(q[1]).toEqual({ prompt: 'FLAT', config: cfg });
    const f = mockInvoke.mock.calls.find((c) => c[0] === 'flatten_builder_messages')!;
    expect(f[1]).toEqual({ messagesJson: JSON.stringify([{ role: 'system', content: 's' }]) });
  });
  it('direct_transport_unusable_output_is_bad_model_output_and_counts', async () => {
    wire(['sorry, no json', 'still nothing']);
    const t = createDirectTransport({ accessToken: 'tok', geminiConfig: cfg });
    await expect(t.questions('g')).rejects.toMatchObject({ code: 'bad_model_output', callsUsed: 1 });
    await expect(t.questions('g')).rejects.toMatchObject({ code: 'bad_model_output', callsUsed: 2 });
  });
  it('direct_transport_gemini_failure_is_provider_error', async () => {
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'prompt_builder_request') return { messages: [] };
      if (cmd === 'flatten_builder_messages') return 'F';
      throw 'Gemini said no';
    });
    const t = createDirectTransport({ accessToken: 'tok', geminiConfig: cfg });
    await expect(t.questions('g')).rejects.toMatchObject({ code: 'provider_error', message: 'Gemini said no' });
  });
});

describe('runGenerateStep', () => {
  const generating = (): BuilderState =>
    run([
      { type: 'submitGoal', goal: 'g' },
      { type: 'questionsLoaded', questions: Q, callsUsed: 1 },
      { type: 'submitAnswers', answers: ANS },
    ]);
  function drive(transport: BuilderTransport) {
    let state = generating();
    const events: BuilderEvent[] = [];
    const dispatch = (e: BuilderEvent) => {
      events.push(e);
      state = builderReducer(state, e);
    };
    return { get state() { return state; }, events, dispatch, transport };
  }
  it('invalid_result_triggers_exactly_one_repair_then_done', async () => {
    const generate = vi
      .fn()
      .mockResolvedValueOnce({ result: { systemPrompt: 'bad', userPrompt: 'bad' }, callsUsed: 2 })
      .mockResolvedValueOnce({ result: good, callsUsed: 3 });
    const d = drive({ reset: vi.fn(), questions: vi.fn(), generate });
    await runGenerateStep(d.transport, d.state as never, KNOWN, d.dispatch);
    expect(d.state.phase).toBe('generating');
    await runGenerateStep(d.transport, d.state as never, KNOWN, d.dispatch);
    expect(d.state.phase).toBe('done');
    expect(generate.mock.calls[1][2]).toMatchObject({ previous: { systemPrompt: 'bad' } });
  });
  it('call_cap_during_repair_is_a_clear_error', async () => {
    const generate = vi
      .fn()
      .mockResolvedValueOnce({ result: { systemPrompt: 'bad', userPrompt: 'bad' }, callsUsed: 2 })
      .mockRejectedValueOnce(new BuilderError('call_cap', 'cap', { callsUsed: 3 }));
    const d = drive({ reset: vi.fn(), questions: vi.fn(), generate });
    await runGenerateStep(d.transport, d.state as never, KNOWN, d.dispatch);
    await runGenerateStep(d.transport, d.state as never, KNOWN, d.dispatch);
    expect(d.state).toMatchObject({ phase: 'error', canRetry: false });
  });
});

describe('review fixes round 1', () => {
  const cfg = { selected_model: 'g', gemini_api_key: 'K', max_output_tokens: 10 };

  it('direct_transport_concurrent_calls_cannot_exceed_cap', async () => {
    const texts = [JSON.stringify({ questions: Q }), JSON.stringify(good), JSON.stringify(good)];
    mockInvoke.mockImplementation(async (...a: unknown[]) => {
      if (a[0] === 'prompt_builder_request') return { messages: [] };
      if (a[0] === 'flatten_builder_messages') return 'F';
      return texts.shift() ?? '';
    });
    const t = createDirectTransport({ accessToken: 't', geminiConfig: cfg });
    await t.questions('g');
    await t.generate('g', ANS); // calls === 2
    mockInvoke.mockClear();
    const results = await Promise.allSettled([t.generate('g', ANS), t.generate('g', ANS)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: 'call_cap' });
    expect(mockInvoke.mock.calls.filter((c) => c[0] === 'query_ai_direct')).toHaveLength(1);
    expect(mockInvoke.mock.calls.filter((c) => c[0] === 'prompt_builder_request')).toHaveLength(1);
  });

  it('direct_transport_hands_slot_back_when_messages_only_fails', async () => {
    mockInvoke.mockRejectedValueOnce(JSON.stringify({ error: 'x', code: 'unauthorized' }));
    const t = createDirectTransport({ accessToken: 't', geminiConfig: cfg });
    await expect(t.questions('g')).rejects.toMatchObject({ code: 'unauthorized' });
    mockInvoke.mockImplementation(async (...a: unknown[]) => {
      if (a[0] === 'prompt_builder_request') return { messages: [] };
      if (a[0] === 'flatten_builder_messages') return 'F';
      return JSON.stringify({ questions: Q });
    });
    expect((await t.questions('g')).callsUsed).toBe(1);
  });

  it('direct_transport_reset_allows_3_new_calls', async () => {
    mockInvoke.mockImplementation(async (...a: unknown[]) => {
      if (a[0] === 'prompt_builder_request') return { messages: [] };
      if (a[0] === 'flatten_builder_messages') return 'F';
      return JSON.stringify(good);
    });
    const t = createDirectTransport({ accessToken: 't', geminiConfig: cfg });
    for (let i = 0; i < 3; i++) await t.generate('g', ANS);
    await expect(t.generate('g', ANS)).rejects.toMatchObject({ code: 'call_cap' });
    t.reset();
    for (let i = 1; i <= 3; i++) expect((await t.generate('g', ANS)).callsUsed).toBe(i);
  });

  it('proxy_transport_reset_drops_session_but_retry_reuses_it', async () => {
    const sent = () => mockInvoke.mock.calls.map((c) => JSON.parse((c[1] as { bodyJson: string }).bodyJson));
    mockInvoke.mockRejectedValueOnce(JSON.stringify({ error: 'bad', code: 'bad_model_output', session_id: 'S1', calls_used: 1 }));
    mockInvoke.mockResolvedValueOnce({ session_id: 'S1', calls_used: 2, questions: Q });
    const t = createProxyTransport({ model: 'm', accessToken: 't' });
    await t.questions('g').catch(() => undefined);
    await t.questions('g'); // retry after failed A
    expect(sent()[0].session_id).toBeUndefined();
    expect(sent()[1].session_id).toBe('S1');
    t.reset();
    mockInvoke.mockResolvedValueOnce({ session_id: 'S2', calls_used: 1, questions: Q });
    await t.questions('g2');
    expect(sent()[2].session_id).toBeUndefined();
    t.reset();
    await expect(t.generate('g', ANS)).rejects.toMatchObject({ code: 'session_invalid' });
  });

  it('reducer_marks_fresh_start_vs_retry_for_transport_reset', () => {
    const start = (s: BuilderState) => builderReducer(s, { type: 'submitGoal', goal: 'g' });
    const s1 = start({ phase: 'goal', goal: '' });
    expect(s1).toMatchObject({ phase: 'loadingQuestions', freshStart: true });
    expect(shouldResetTransport(s1)).toBe(true);
    const failed = builderReducer(s1, { type: 'questionsFailed', error: { code: 'bad_model_output', message: 'x' }, callsUsed: 1 });
    const retried = builderReducer(failed, { type: 'retry' });
    expect(retried).toMatchObject({ phase: 'loadingQuestions', freshStart: false });
    expect(shouldResetTransport(retried)).toBe(false);
    // start again after a generate-phase error is a fresh start
    let g = run([
      { type: 'submitGoal', goal: 'g' },
      { type: 'questionsLoaded', questions: Q, callsUsed: 1 },
      { type: 'submitAnswers', answers: ANS },
      { type: 'generateFailed', error: { code: 'call_cap', message: 'c' }, callsUsed: 3 },
    ]);
    g = start(g);
    expect(shouldResetTransport(g)).toBe(true);
    expect(shouldResetTransport({ phase: 'goal', goal: '' })).toBe(false);
  });

  it('validate_accepts_lowercase_content_placeholder', () => {
    expect(validateGenerated({ ...good, userPrompt: 'Do {content}' }, KNOWN).ok).toBe(true);
    expect(validateGenerated({ ...good, userPrompt: 'Do {Problem}' }, KNOWN).ok).toBe(true);
    const r = validateGenerated({ ...good, systemPrompt: `${SYS}\n{content}` }, KNOWN);
    expect(r.ok && r.warnings.join(' ')).toContain('never filled');
  });

  it('validate_system_prompt_warning_names_the_matched_token', () => {
    const r = validateGenerated({ ...good, systemPrompt: `${SYS}\n{Problem}` }, KNOWN);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.warnings.join(' ')).toContain('{Problem} in the system prompt is never filled');
      expect(r.warnings.join(' ')).not.toContain('{CONTENT}');
    }
  });
});

describe('final fixes', () => {
  const LOST =
    'The connection was lost. Your request may already have been used — check your remaining requests, then start again.';

  it('proxy_questions_transport_failure_without_session_is_not_retryable', async () => {
    for (const rejection of ['Prompt builder request timed out after 80 seconds. Please try again.', 'plain string']) {
      mockInvoke.mockReset();
      mockInvoke.mockRejectedValueOnce(rejection);
      const t = createProxyTransport({ model: 'm', accessToken: 't' });
      const err = await t.questions('g').catch((e) => e);
      expect(err).toBeInstanceOf(BuilderError);
      expect(err.chargeUncertain).toBe(true);
      const loading = builderReducer({ phase: 'goal', goal: '' }, { type: 'submitGoal', goal: 'g' });
      const s = builderReducer(loading, { type: 'questionsFailed', error: err, callsUsed: 1 });
      expect(s).toMatchObject({ phase: 'error', canRetry: false, retry: null, message: LOST });
    }
  });

  it('proxy_questions_server_error_with_session_stays_retryable', async () => {
    mockInvoke.mockRejectedValueOnce(
      JSON.stringify({ error: 'x', code: 'provider_error', session_id: 'S1', calls_used: 1 }),
    );
    const t = createProxyTransport({ model: 'm', accessToken: 't' });
    const err = await t.questions('g').catch((e) => e);
    expect(err.chargeUncertain).toBeFalsy();
    const loading = builderReducer({ phase: 'goal', goal: '' }, { type: 'submitGoal', goal: 'g' });
    const s = builderReducer(loading, { type: 'questionsFailed', error: err, callsUsed: 1 });
    expect(s).toMatchObject({ phase: 'error', canRetry: true, retry: 'questions' });
  });

  const W = (sys: string, usr: string, known = { variableNames: ['TONE'], documentNames: ['My_Resume'] }) => {
    const r = validateGenerated({ systemPrompt: SYS + sys, userPrompt: usr, notes: [] }, known);
    if (!r.ok) throw new Error('invalid');
    return r.warnings.join('\n');
  };

  it('lowercase_known_names_warn_as_unfilled', () => {
    const w = W('{tone}', '{CONTENT} {language} {interview_language} {my_resume}');
    for (const t of ['{tone}', '{language}', '{interview_language}', '{my_resume}']) expect(w).toContain(t);
    expect(w).toContain('case-sensitive');
  });

  it('content_and_problem_stay_case_insensitive', () => {
    expect(W('', '{content} {Problem}')).toBe('');
  });

  it('exact_known_names_do_not_warn', () => {
    expect(W('{TONE} {LANGUAGE} {INTERVIEW_LANGUAGE}', '{CONTENT} {My_Resume}')).toBe('');
  });
});
