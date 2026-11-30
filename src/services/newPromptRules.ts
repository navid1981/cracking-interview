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
