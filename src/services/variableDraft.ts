// Value-editing rules for the Variables screen's dropdown. Pure: the component only forwards the
// user's actions here and shows the returned error text.

import { MAX_VALUES, MAX_VALUE_LENGTH, findPlaceholderToken } from './variables';

export interface DraftEdit {
  values: string[];
  /** Explicit "current value" pick, or null to follow the first value. */
  pick: string | null;
}

export type DraftEditResult = DraftEdit | { error: string };

function checkText(text: string, others: string[]): { text: string } | { error: string } {
  const t = text.trim();
  if (t === '') return { error: 'Enter a value.' };
  if (t.length > MAX_VALUE_LENGTH) return { error: `A value can be at most ${MAX_VALUE_LENGTH} characters.` };
  const token = findPlaceholderToken(t);
  if (token) return { error: `A value can't contain a placeholder like ${token}.` };
  if (others.includes(t)) return { error: `"${t}" already exists.` };
  return { text: t };
}

export function addValueToDraft(values: string[], pick: string | null, text: string): DraftEditResult {
  if (values.length >= MAX_VALUES) return { error: `A variable can have at most ${MAX_VALUES} values.` };
  const checked = checkText(text, values);
  if ('error' in checked) return checked;
  return { values: [...values, checked.text], pick };
}

export function renameValueInDraft(values: string[], pick: string | null, index: number, text: string): DraftEditResult {
  const checked = checkText(text, values.filter((_, i) => i !== index));
  if ('error' in checked) return checked;
  return {
    values: values.map((v, i) => (i === index ? checked.text : v)),
    pick: pick !== null && pick === values[index] ? checked.text : pick,
  };
}

export function removeValueFromDraft(values: string[], pick: string | null, index: number): DraftEdit {
  return {
    values: values.filter((_, i) => i !== index),
    pick: pick !== null && pick === values[index] ? null : pick,
  };
}
