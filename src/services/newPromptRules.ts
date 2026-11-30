import type { BuilderAnswer, BuilderQuestion } from './promptBuilder';

// Pure rules for the New Prompt dialog (shared by "Create manually" and "Create with AI").

export const MAX_CUSTOM_PROMPTS = 3;

export type NewPromptCheck = { ok: true; name: string } | { ok: false; message: string };

/** Runs the name / duplicate / limit checks. `existingNames` are display names (no emoji), compared case-insensitively. */
export function checkNewPrompt(args: {
  name: string;
  existingNames: string[];
  customCount: number;
  maxCustom: number;
}): NewPromptCheck {
  const name = args.name.trim();
  if (!name) return { ok: false, message: 'Please enter a prompt name' };
  const lower = name.toLowerCase();
  if (args.existingNames.some((n) => n.trim().toLowerCase() === lower)) {
    return { ok: false, message: 'A prompt with this name already exists. Please choose a different name.' };
  }
  if (args.customCount >= args.maxCustom) {
    return { ok: false, message: 'Maximum 3 custom prompts allowed. Please delete an existing custom prompt first.' };
  }
  return { ok: true, name };
}

/** Cost notice shown before the AI builder opens. Only free users without their own key pay with a free request. */
export function costNotice(args: {
  isPro: boolean;
  hasByoKey: boolean;
  lifetimeUsed: number;
  freeLimit: number;
}): string | null {
  if (args.isPro || args.hasByoKey) return null;
  const remaining = args.freeLimit - args.lifetimeUsed;
  if (remaining <= 0) return 'You have no free requests remaining.';
  return `This uses 1 of your ${remaining} remaining ${remaining === 1 ? 'request' : 'requests'}.`;
}

/** AI notes belong to one prompt: only hand them to the editor while that same prompt is open. */
export function notesForPrompt(
  state: { id: string; notes: string[] } | null | undefined,
  editingId: string | null,
): string[] | undefined {
  return state && editingId !== null && state.id === editingId ? state.notes : undefined;
}

export type FormValues = Record<string, string | string[] | undefined>;

/** Only `choice` questions are required; `multi` and `text` may stay empty. */
export function questionsComplete(questions: BuilderQuestion[], values: FormValues): boolean {
  return questions.every((q) => {
    if (q.type !== 'choice') return true;
    const v = values[q.id];
    return typeof v === 'string' && v.trim() !== '';
  });
}

/** Answers for the request; empty strings/arrays are omitted. */
export function buildAnswers(questions: BuilderQuestion[], values: FormValues): BuilderAnswer[] {
  const out: BuilderAnswer[] = [];
  for (const q of questions) {
    const v = values[q.id];
    if (Array.isArray(v)) {
      if (v.length > 0) out.push({ id: q.id, question: q.text, answer: v });
    } else if (typeof v === 'string' && v.trim() !== '') {
      out.push({ id: q.id, question: q.text, answer: v.trim() });
    }
  }
  return out;
}
