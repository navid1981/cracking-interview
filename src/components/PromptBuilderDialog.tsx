import { useEffect, useRef, useState } from 'react';
import { CustomPromptsManager, newCustomPrompt } from '../services/prompts';
import {
  BuilderAnswer,
  BuilderQuestion,
  BuilderState,
  BuilderEvent,
  BuilderTransport,
  builderReducer,
  initialBuilderState,
  shouldResetTransport,
  runQuestionsStep,
  runGenerateStep,
} from '../services/promptBuilder';
import './PromptBuilderDialog.css';

// Privacy: nothing here may log the goal, the answers or the AI output.

const GOAL_MAX = 600;

interface PromptBuilderDialogProps {
  promptName: string;
  costNotice: string | null;
  createTransport: () => BuilderTransport;
  knownNames: { variableNames: string[]; documentNames: string[] };
  onCreated: (prompt: { id: string; notes: string[] }) => void;
  onClose: () => void;
}

type FormValue = string | string[];

function friendlyError(state: Extract<BuilderState, { phase: 'error' }>): string {
  switch (state.code) {
    case 'quota_exceeded':
      return 'You have used all your free requests. Upgrade to Pro or add your own Gemini API key in Settings.';
    case 'rate_limited':
      return 'You have started too many Create with AI sessions recently. Please wait a while and try again.';
    case 'session_invalid':
    case 'session_expired':
      return 'This Create with AI session is no longer valid. Nothing was saved. Start again.';
    case 'unauthorized':
      return 'Your sign-in expired. Please sign in again and retry.';
    case 'bad_model_output':
      return 'The AI returned something unusable. You can try again.';
    case 'provider_error':
      return 'The AI service had a problem. You can try again.';
    default:
      return state.message;
  }
}

function isAnswered(q: BuilderQuestion, v: FormValue | undefined): boolean {
  if (q.type === 'multi') return Array.isArray(v) && v.length > 0;
  return typeof v === 'string' && v.trim() !== '';
}

export default function PromptBuilderDialog({
  promptName,
  costNotice,
  createTransport,
  knownNames,
  onCreated,
  onClose,
}: PromptBuilderDialogProps) {
  const [transport] = useState(createTransport);
  const [state, setState] = useState<BuilderState>(initialBuilderState);
  const stateRef = useRef<BuilderState>(initialBuilderState);
  const [goal, setGoal] = useState('');
  const [values, setValues] = useState<Record<string, FormValue>>({});
  const [saveError, setSaveError] = useState('');

  // Guards: a request counter (stale responses are ignored), an in-flight flag (no double submit) and a saved flag.
  const requestRef = useRef(0);
  const inFlightRef = useRef(false);
  const savedRef = useRef(false);
  const knownRef = useRef(knownNames);
  knownRef.current = knownNames;
  const onCreatedRef = useRef(onCreated);
  onCreatedRef.current = onCreated;

  // Anything still in flight when the dialog unmounts is stale.
  useEffect(() => () => { requestRef.current += 1; }, []);

  const send = (event: BuilderEvent): BuilderState => {
    const next = builderReducer(stateRef.current, event);
    if (next !== stateRef.current) {
      stateRef.current = next;
      setState(next);
    }
    return next;
  };

  const finish = (value: { systemPrompt: string; userPrompt: string; notes: string[] }) => {
    if (savedRef.current) return;
    try {
      const id = `custom_${Date.now()}`;
      CustomPromptsManager.save(newCustomPrompt({ id, name: promptName, systemPrompt: value.systemPrompt, userPrompt: value.userPrompt }));
      savedRef.current = true;
      onCreatedRef.current({ id, notes: value.notes });
    } catch {
      setSaveError('The prompt could not be saved. Check your browser storage and start again.');
    }
  };

  const runQuestions = (goalText: string, callsUsedHint: number) => {
    const id = ++requestRef.current;
    inFlightRef.current = true;
    void runQuestionsStep(transport, goalText, (event) => {
      if (id !== requestRef.current) return; // stale
      inFlightRef.current = false;
      send(event);
    }, callsUsedHint);
  };

  const runGenerate = (generating: Extract<BuilderState, { phase: 'generating' }>) => {
    const id = ++requestRef.current;
    inFlightRef.current = true;
    void runGenerateStep(transport, generating, knownRef.current, (event) => {
      if (id !== requestRef.current) return; // stale
      const next = send(event);
      if (next.phase === 'generating') {
        runGenerate(next); // the single repair call
        return;
      }
      inFlightRef.current = false;
      if (next.phase === 'done') finish(next.value);
    });
  };

  const handleSubmitGoal = () => {
    const text = goal.trim();
    if (!text || inFlightRef.current) return;
    const next = send({ type: 'submitGoal', goal: text });
    if (next.phase !== 'loadingQuestions') return;
    if (shouldResetTransport(next)) transport.reset(); // once, in the handler (not in an effect)
    runQuestions(next.goal, 1);
  };

  const handleSubmitAnswers = () => {
    if (inFlightRef.current || stateRef.current.phase !== 'form') return;
    const form = stateRef.current;
    const answers: BuilderAnswer[] = form.questions.map((q) => ({
      id: q.id,
      question: q.text,
      answer: q.type === 'multi' ? ((values[q.id] as string[] | undefined) ?? []) : ((values[q.id] as string | undefined) ?? '').trim(),
    }));
    const next = send({ type: 'submitAnswers', answers });
    if (next.phase === 'generating') runGenerate(next);
  };

  const handleRetry = () => {
    if (inFlightRef.current) return;
    const prev = stateRef.current;
    const next = send({ type: 'retry' });
    if (next === prev) return;
    // A retry of `questions` must NOT reset the transport: it reuses the session.
    if (next.phase === 'loadingQuestions') runQuestions(next.goal, prev.phase === 'error' ? prev.callsUsed + 1 : 1);
    else if (next.phase === 'generating') runGenerate(next);
  };

  const handleStartAgain = () => {
    requestRef.current += 1; // anything in flight is now stale
    inFlightRef.current = false;
    savedRef.current = false;
    setValues({});
    setSaveError('');
    send({ type: 'reset' });
  };

  const setSingle = (id: string, v: string) => setValues((cur) => ({ ...cur, [id]: v }));
  const toggleMulti = (id: string, option: string) =>
    setValues((cur) => {
      const list = Array.isArray(cur[id]) ? (cur[id] as string[]) : [];
      return { ...cur, [id]: list.includes(option) ? list.filter((o) => o !== option) : [...list, option] };
    });

  const busy = state.phase === 'loadingQuestions' || state.phase === 'generating' || state.phase === 'done';

  return (
    <div className="builder-overlay">
      <div className="builder-dialog" role="dialog" aria-modal="true" aria-label="Create prompt with AI">
        <div className="builder-header">
          <h3>Create with AI: {promptName}</h3>
          <button className="builder-close" onClick={onClose} aria-label="Close" title="Close">×</button>
        </div>

        {state.phase === 'goal' && (
          <>
            <label className="builder-label" htmlFor="builder-goal">What should this prompt help you with?</label>
            <textarea
              id="builder-goal"
              className="builder-textarea"
              value={goal}
              maxLength={GOAL_MAX}
              rows={5}
              autoFocus
              placeholder="e.g. Answer system design questions for senior backend interviews, with trade-offs and a short summary."
              onChange={(e) => setGoal(e.target.value)}
            />
            <div className="builder-counter">{goal.length}/{GOAL_MAX}</div>
            {costNotice && <p className="builder-note">{costNotice}</p>}
            <div className="builder-actions">
              <button className="builder-btn secondary" onClick={onClose}>Cancel</button>
              <button className="builder-btn primary" onClick={handleSubmitGoal} disabled={!goal.trim()}>Next</button>
            </div>
          </>
        )}

        {state.phase === 'loadingQuestions' && <p className="builder-status" role="status">Thinking…</p>}

        {state.phase === 'form' && (
          <>
            <p className="builder-note">Answer a few questions so the prompt fits you.</p>
            <div className="builder-questions">
              {state.questions.map((q) => (
                <fieldset key={q.id} className="builder-question">
                  <legend>{q.text}</legend>
                  {q.help && <p className="builder-help">{q.help}</p>}
                  {q.type === 'choice' && q.options?.map((o) => (
                    <label key={o} className="builder-option">
                      <input type="radio" name={`q-${q.id}`} checked={values[q.id] === o} onChange={() => setSingle(q.id, o)} />
                      <span>{o}</span>
                    </label>
                  ))}
                  {q.type === 'multi' && q.options?.map((o) => (
                    <label key={o} className="builder-option">
                      <input
                        type="checkbox"
                        checked={Array.isArray(values[q.id]) && (values[q.id] as string[]).includes(o)}
                        onChange={() => toggleMulti(q.id, o)}
                      />
                      <span>{o}</span>
                    </label>
                  ))}
                  {q.type === 'text' && (
                    <input
                      type="text"
                      className="input-field"
                      maxLength={500}
                      value={(values[q.id] as string | undefined) ?? ''}
                      onChange={(e) => setSingle(q.id, e.target.value)}
                    />
                  )}
                </fieldset>
              ))}
            </div>
            <div className="builder-actions">
              <button className="builder-btn secondary" onClick={onClose}>Cancel</button>
              <button
                className="builder-btn primary"
                onClick={handleSubmitAnswers}
                disabled={!state.questions.every((q) => isAnswered(q, values[q.id]))}
              >
                Write my prompt
              </button>
            </div>
          </>
        )}

        {state.phase === 'generating' && <p className="builder-status" role="status">Writing your prompt…</p>}

        {state.phase === 'done' && !saveError && <p className="builder-status" role="status">Saving…</p>}

        {saveError && (
          <>
            <p className="builder-error" role="alert">{saveError}</p>
            <div className="builder-actions">
              <button className="builder-btn secondary" onClick={onClose}>Close</button>
              <button className="builder-btn primary" onClick={handleStartAgain}>Start again</button>
            </div>
          </>
        )}

        {state.phase === 'error' && (
          <>
            <p className="builder-error" role="alert">{friendlyError(state)}</p>
            <div className="builder-actions">
              <button className="builder-btn secondary" onClick={onClose}>Close</button>
              {state.code !== 'quota_exceeded' && state.code !== 'unauthorized' && (
                <button className="builder-btn secondary" onClick={handleStartAgain}>Start again</button>
              )}
              {state.canRetry && <button className="builder-btn primary" onClick={handleRetry}>Try again</button>}
            </div>
          </>
        )}

        {busy && <div className="builder-actions"><button className="builder-btn secondary" onClick={onClose}>Cancel</button></div>}
      </div>
    </div>
  );
}
