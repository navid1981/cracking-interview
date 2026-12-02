import { INTERVIEW_LANGUAGE_LABELS } from './interviewLanguages';

/**
 * Session length sent to the native recorder so it never stops before the app does.
 * `null` = unknown; the native side then uses its own default (≥ the server's 90-minute cap).
 */
export function maxSessionSecsArg(effectiveMaxSeconds: number): number | null {
  if (!Number.isFinite(effectiveMaxSeconds) || effectiveMaxSeconds <= 0) return null;
  return Math.ceil(effectiveMaxSeconds);
}

/**
 * Lets only the first finish of a live session run (the user's Stop and a native
 * "stopped unexpectedly" can race). Reset `finishing` when a new session starts.
 */
export function claimFinish(state: { finishing: boolean }): boolean {
  if (state.finishing) return false;
  state.finishing = true;
  return true;
}

/**
 * Shown while listening when the selected prompt doesn't contain {INTERVIEW_LANGUAGE}: transcription still uses
 * the chosen language, but the AI is only told the language through that placeholder (no hidden instructions).
 */
export function interviewLanguageTip(label: string, promptHasPlaceholder: boolean): string | null {
  if (promptHasPlaceholder) return null;
  const target = label === INTERVIEW_LANGUAGE_LABELS[0] ? "the interviewer's language" : label;
  return `Tip: add {INTERVIEW_LANGUAGE} to this prompt so the AI answers in ${target}.`;
}
