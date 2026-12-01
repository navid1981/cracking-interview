import { INTERVIEW_LANGUAGE_LABELS } from './interviewLanguages';
import { RESERVED_NAMES, findPlaceholderToken } from './variables';

/**
 * What each `{TOKEN}` in a prompt becomes, using the app's real substitution rules
 * (see fillPlaceholders / applyVariables / getConversationPrompts in prompts.ts):
 * - {CONTENT}/{PROBLEM}: case-insensitive, filled only in the User prompt;
 * - variables and documents: exact case, filled in both prompts;
 * - {INTERVIEW_LANGUAGE}: filled during Live Audio;
 * - anything else is sent to the AI as the literal text.
 * Agrees with the AI prompt builder's unknown-placeholder warnings (validateGenerated).
 */

export type PlaceholderField = 'system' | 'user';

export interface PlaceholderContext {
  variables: Array<{ name: string; value: string }>;
  documents: Array<{ name: string; fileName: string }>;
  /** Current INTERVIEW_LANGUAGE pick (label); missing means Auto-detect. */
  interviewLanguage?: string;
}

export type PlaceholderStatus = 'ok' | 'wrong_field' | 'unknown';

export interface PlaceholderInfo {
  token: string;
  name: string;
  status: PlaceholderStatus;
  hover: string;
}

const TOKEN_RE = /\{([A-Za-z0-9_]+)\}/g;
const CONTENT_NAMES = ['CONTENT', 'PROBLEM'];
const INTERVIEW_LANGUAGE = 'INTERVIEW_LANGUAGE';

function classifyOne(token: string, name: string, field: PlaceholderField, ctx: PlaceholderContext): PlaceholderInfo {
  if (CONTENT_NAMES.includes(name.toUpperCase())) {
    return field === 'user'
      ? { token, name, status: 'ok', hover: 'The page text (or what was said in Live Audio)' }
      : { token, name, status: 'wrong_field', hover: `Only filled in the User prompt — here it is sent as the text ${token}` };
  }
  if (name === INTERVIEW_LANGUAGE) {
    return {
      token,
      name,
      status: 'ok',
      hover: `Interview language · ${ctx.interviewLanguage || INTERVIEW_LANGUAGE_LABELS[0]} (filled during Live Audio; otherwise sent as the text ${token})`,
    };
  }
  const variable = ctx.variables.find(v => v.name === name);
  // applyVariables skips a value that itself contains a {TOKEN}: it is then sent as literal text.
  if (variable && findPlaceholderToken(variable.value) === null) {
    return { token, name, status: 'ok', hover: `Variable · ${variable.value}` };
  }
  const doc = ctx.documents.find(d => d.name === name);
  if (doc) return { token, name, status: 'ok', hover: `Document · ${doc.fileName}` };
  // Names are case-sensitive and always uppercase: a case-only mismatch can't be fixed by
  // uploading or creating something new, so point to the existing name.
  const sameIgnoringCase = [...ctx.variables, ...ctx.documents].find(x => x.name.toUpperCase() === name.toUpperCase());
  if (sameIgnoringCase) {
    return {
      token,
      name,
      status: 'unknown',
      hover: `Placeholders are case-sensitive — did you mean {${sameIgnoringCase.name}}? Here it is sent as the text ${token}.`,
    };
  }
  return {
    token,
    name,
    status: 'unknown',
    hover: `Not set up — sent to the AI as the text ${token}. Upload a document or create a variable named ${name}.`,
  };
}

/** Every distinct `{TOKEN}` in `text`, in order of first appearance. */
export function classifyPlaceholders(text: string, field: PlaceholderField, ctx: PlaceholderContext): PlaceholderInfo[] {
  const seen = new Set<string>();
  const out: PlaceholderInfo[] = [];
  for (const m of text.matchAll(TOKEN_RE)) {
    if (seen.has(m[0])) continue;
    seen.add(m[0]);
    out.push(classifyOne(m[0], m[1], field, ctx));
  }
  return out;
}

/** Tokens offered as insert chips for a prompt box. */
export function insertChips(ctx: PlaceholderContext, field: PlaceholderField): string[] {
  // Reserved names (CONTENT, PROBLEM, INTERVIEW_LANGUAGE) are never a variable/document; no duplicates.
  const named = [...ctx.variables, ...ctx.documents]
    .map(x => x.name)
    .filter(n => !RESERVED_NAMES.includes(n.toUpperCase()))
    .map(n => `{${n}}`);
  const all = [...(field === 'user' ? ['{CONTENT}'] : []), ...named, `{${INTERVIEW_LANGUAGE}}`];
  return [...new Set(all)];
}
