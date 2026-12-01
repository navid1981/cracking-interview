// Pure data rules for user-defined prompt variables ({NAME} placeholders with dropdown values).

import { INTERVIEW_LANGUAGE_LABELS, INTERVIEW_LANGUAGE_NAME, interviewLanguageLabel } from './interviewLanguages';

export interface PromptVariable {
  name: string;
  values: string[];
}

/** Maximum USER variables; the built-ins (LANGUAGE, INTERVIEW_LANGUAGE) never count. */
export const MAX_VARIABLES = 5;
export const MAX_VALUES = 10;
export const MAX_VALUE_LENGTH = 60;

/** Placeholders the app itself fills in; no variable or document may use these names. */
export const RESERVED_NAMES: readonly string[] = ['CONTENT', 'PROBLEM', 'INTERVIEW_LANGUAGE'];
/** The seeded, undeletable variable with fixed values; documents may not use its name. */
export const LANGUAGE_NAME = 'LANGUAGE';
/**
 * Built-in variables: fixed values, choose only. LANGUAGE is stored (values forced to DEFAULT_LANGUAGES);
 * INTERVIEW_LANGUAGE is not a stored definition (it stays reserved), only its pick is stored.
 */
export const BUILT_IN_NAMES: readonly string[] = [LANGUAGE_NAME, INTERVIEW_LANGUAGE_NAME];

export const DEFAULT_LANGUAGES: readonly string[] = [
  'Java',
  'Python',
  'JavaScript',
  'C++',
  'Swift',
  'Go',
  'PHP',
  'Ruby',
  'SQL',
];

const VARIABLES_KEY = 'prompt_variables';
const VALUES_KEY = 'prompt_variable_values';
const OLD_LANGUAGE_KEY = 'language';
const OLD_INTERVIEW_LANGUAGE_KEY = 'interview_language';
const INTERVIEW_LANGUAGE_MIGRATED_KEY = 'interview_language_migrated';
const NAME_PATTERN = /^[A-Z][A-Z0-9_]*$/;

export function toPlaceholderKey(name: string): string {
  return name.trim().toUpperCase().replace(/\s+/g, '_').replace(/[^A-Z0-9_]/g, '');
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    return null;
  }
}

/** LANGUAGE's values are fixed: whatever was stored or synced, it reads (and saves) as DEFAULT_LANGUAGES. */
function withFixedLanguage(v: PromptVariable): PromptVariable {
  return v.name === LANGUAGE_NAME ? { name: v.name, values: [...DEFAULT_LANGUAGES] } : v;
}

export function getVariables(): PromptVariable[] {
  const parsed = readJson<unknown>(VARIABLES_KEY);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((v): v is PromptVariable => !!v && typeof v.name === 'string' && Array.isArray(v.values))
    .map((v) => withFixedLanguage({ name: v.name, values: v.values.filter((x): x is string => typeof x === 'string') }));
}

export function getChosenValues(): Record<string, string> {
  const parsed = readJson<unknown>(VALUES_KEY);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

/** localStorage write that reports failure (blocked or full storage) instead of throwing. */
function safeSet(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function writeChosen(chosen: Record<string, string>): boolean {
  return safeSet(VALUES_KEY, JSON.stringify(chosen));
}

/**
 * Keep only choices whose variable exists and whose value is still offered, plus a valid INTERVIEW_LANGUAGE
 * pick (a built-in that is not a stored definition).
 */
function pruneChosen(chosen: Record<string, string>, variables: PromptVariable[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of variables) {
    const c = chosen[v.name];
    if (c !== undefined && v.values.includes(c)) out[v.name] = c;
  }
  const pick = chosen[INTERVIEW_LANGUAGE_NAME];
  if (pick !== undefined && INTERVIEW_LANGUAGE_LABELS.includes(pick)) out[INTERVIEW_LANGUAGE_NAME] = pick;
  return out;
}

/**
 * Returns false when storage rejected a write. Definitions are written first: if only the chosen-values write
 * then fails, the new definitions are already stored (the caller should refresh its snapshot before retrying).
 */
export function saveVariables(variables: PromptVariable[]): boolean {
  const normalized = variables.map((v) =>
    withFixedLanguage({
      name: toPlaceholderKey(v.name),
      values: v.values.map((x) => x.trim()),
    }),
  );
  if (!safeSet(VARIABLES_KEY, JSON.stringify(normalized))) return false;
  return writeChosen(pruneChosen(getChosenValues(), normalized));
}

export function setChosenValue(name: string, value: string | null): boolean {
  const chosen = getChosenValues();
  if (value === null) delete chosen[name];
  else chosen[name] = value;
  return writeChosen(chosen);
}

export function effectiveValues(
  variables: PromptVariable[],
  chosen: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of variables) {
    const c = chosen[v.name];
    out[v.name] = c !== undefined && v.values.includes(c) ? c : (v.values[0] ?? '');
  }
  return out;
}

/** Runs at app start: seeds LANGUAGE on a fresh profile and migrates the old interview-language setting. */
export function ensureSeeded(): void {
  seedLanguage();
  migrateInterviewLanguage();
}

function seedLanguage(): void {
  if (Array.isArray(readJson<unknown>(VARIABLES_KEY))) return;
  // Best effort: a blocked/full storage must never crash app start (variables then read as empty).
  if (!safeSet(VARIABLES_KEY, JSON.stringify([{ name: 'LANGUAGE', values: [...DEFAULT_LANGUAGES] }]))) return;
  let old: string | undefined;
  try {
    old = localStorage.getItem(OLD_LANGUAGE_KEY)?.trim();
  } catch {
    old = undefined;
  }
  if (old) writeChosen({ LANGUAGE: old });
}

/** The INTERVIEW_LANGUAGE pick as a label; an absent or unknown pick means Auto-detect. */
export function getInterviewLanguagePick(): string {
  return interviewLanguageFrom(getChosenValues());
}

function interviewLanguageFrom(chosen: Record<string, string>): string {
  const pick = chosen[INTERVIEW_LANGUAGE_NAME];
  return pick !== undefined && INTERVIEW_LANGUAGE_LABELS.includes(pick) ? pick : INTERVIEW_LANGUAGE_LABELS[0];
}

/**
 * Once per profile: turn the old `interview_language` code into an INTERVIEW_LANGUAGE pick, unless a pick
 * already exists. The old key is left in place. Never throws (blocked storage just retries next start).
 */
export function migrateInterviewLanguage(): void {
  let code: string | null;
  try {
    if (localStorage.getItem(INTERVIEW_LANGUAGE_MIGRATED_KEY) !== null) return;
    code = localStorage.getItem(OLD_INTERVIEW_LANGUAGE_KEY);
  } catch {
    return;
  }
  const chosen = getChosenValues();
  if (code && chosen[INTERVIEW_LANGUAGE_NAME] === undefined) {
    const label = interviewLanguageLabel(code.trim());
    // Unknown codes map to Auto-detect = the sparse default, so nothing is stored for them.
    if (label !== INTERVIEW_LANGUAGE_LABELS[0] && !writeChosen({ ...chosen, [INTERVIEW_LANGUAGE_NAME]: label })) return;
  }
  safeSet(INTERVIEW_LANGUAGE_MIGRATED_KEY, '1');
}

/** Serialized definitions + chosen values (stable key order), to detect edits made elsewhere. */
export function snapshotVariables(): string {
  const chosen = getChosenValues();
  const sorted = Object.fromEntries(Object.keys(chosen).sort().map((k) => [k, chosen[k]]));
  return JSON.stringify({ variables: getVariables(), chosen: sorted });
}

/** True when the stored variables/choices differ from `snapshot` (taken when a screen opened). */
export function changedSince(snapshot: string): boolean {
  return snapshotVariables() !== snapshot;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function applyVariables(
  text: string,
  variables: PromptVariable[],
  chosen: Record<string, string>,
): string {
  const effective = effectiveValues(variables, chosen);
  // Run-time backstop (validation guards the UI, but synced/stored data is not trusted): never substitute an
  // app placeholder's name (CONTENT, PROBLEM, INTERVIEW_LANGUAGE), nor a value that itself contains a `{TOKEN}`.
  const usable = variables.filter(
    (v) => !RESERVED_NAMES.includes(v.name.toUpperCase()) && findPlaceholderToken(effective[v.name] ?? '') === null,
  );
  if (usable.length === 0) return text;
  const names = usable.map((v) => escapeRegExp(v.name)).join('|');
  const re = new RegExp(`\\{(${names})\\}`, 'g');
  return text.replace(re, (_m, name: string) => effective[name] ?? _m);
}

/**
 * Cleans variable definitions that did not come through the Variables screen (e.g. a synced bundle): names are
 * normalized and must be valid and not reserved; values are trimmed, non-empty, ≤60 chars, free of `{TOKEN}`s
 * and unique; limits are enforced (LANGUAGE + MAX_VARIABLES user variables); duplicates keep the first; a
 * variable left without values is dropped. LANGUAGE always gets its fixed values.
 */
export function sanitizeVariables(variables: PromptVariable[]): PromptVariable[] {
  const out: PromptVariable[] = [];
  const seen = new Set<string>();
  let userCount = 0;
  for (const v of variables) {
    const name = toPlaceholderKey(String(v?.name ?? ''));
    if (!NAME_PATTERN.test(name) || RESERVED_NAMES.includes(name) || seen.has(name)) continue;
    if (name === LANGUAGE_NAME) {
      seen.add(name);
      out.push({ name, values: [...DEFAULT_LANGUAGES] });
      continue;
    }
    if (userCount >= MAX_VARIABLES) continue;
    const values: string[] = [];
    for (const raw of Array.isArray(v.values) ? v.values : []) {
      const val = String(raw ?? '').trim();
      if (!val || val.length > MAX_VALUE_LENGTH || findPlaceholderToken(val) !== null || values.includes(val)) continue;
      if (values.length < MAX_VALUES) values.push(val);
    }
    if (values.length === 0) continue;
    seen.add(name);
    userCount++;
    out.push({ name, values });
  }
  return out;
}

// Matches any `{NAME}` token, including digit-led document names like `{2024_CV}` (documents accept them).
const PLACEHOLDER_TOKEN = /\{[A-Za-z0-9_]+\}/;

/** The first `{NAME}`-style token in `text` (e.g. `{CONTENT}`), or null. Variable values may not contain one. */
export function findPlaceholderToken(text: string): string | null {
  const match = PLACEHOLDER_TOKEN.exec(text);
  return match ? match[0] : null;
}

/** Names an uploaded document may NOT use: app placeholders, LANGUAGE, and every variable name. */
export function namesForbiddenToDocuments(variableNames: string[]): string[] {
  return [...new Set([...RESERVED_NAMES, LANGUAGE_NAME, ...variableNames.map(toPlaceholderKey)])];
}

/**
 * Names that are used twice (a variable AND a document) or that clash with an app placeholder / LANGUAGE
 * as a document name. Used to warn about conflicts that slipped in from another window.
 */
export function findNameConflicts(variableNames: string[], documentNames: string[]): string[] {
  const vars = new Set(variableNames.map(toPlaceholderKey));
  const docs = new Set(documentNames.map(toPlaceholderKey));
  const conflicts = new Set<string>();
  for (const d of docs) {
    if (vars.has(d) || RESERVED_NAMES.includes(d) || d === LANGUAGE_NAME) conflicts.add(d);
  }
  for (const v of vars) {
    if (RESERVED_NAMES.includes(v)) conflicts.add(v);
  }
  return [...conflicts].sort();
}

export function validateVariables(
  variables: PromptVariable[],
  forbiddenNames: string[],
): string | null {
  const userCount = variables.filter((v) => toPlaceholderKey(v.name) !== LANGUAGE_NAME).length;
  if (userCount > MAX_VARIABLES) {
    return `Too many variables (${userCount}); the maximum is ${MAX_VARIABLES} besides the built-in ones.`;
  }
  const forbidden = new Set(forbiddenNames.map(toPlaceholderKey));
  const seen = new Set<string>();
  for (let i = 0; i < variables.length; i++) {
    const v = variables[i];
    const key = toPlaceholderKey(v.name);
    if (!NAME_PATTERN.test(key)) {
      return `Variable #${i + 1} has an invalid name "${v.name}": use letters, digits and underscores, starting with a letter.`;
    }
    if (seen.has(key)) return `Duplicate variable name ${key}.`;
    seen.add(key);
    if (RESERVED_NAMES.includes(key)) return `Variable name ${key} is reserved.`;
    if (forbidden.has(key)) return `Variable name ${key} is already used by a document.`;
    if (v.values.length === 0) return `Variable ${key} needs at least one value.`;
    if (v.values.length > MAX_VALUES) {
      return `Variable ${key} has too many values (${v.values.length}); the maximum is ${MAX_VALUES}.`;
    }
    const vals = new Set<string>();
    for (let j = 0; j < v.values.length; j++) {
      const val = v.values[j].trim();
      if (!val) return `Variable ${key} has an empty value (#${j + 1}).`;
      if (val.length > MAX_VALUE_LENGTH) {
        return `Variable ${key} value #${j + 1} is longer than ${MAX_VALUE_LENGTH} characters.`;
      }
      const token = findPlaceholderToken(val);
      if (token) {
        return `Variable ${key} value #${j + 1} contains the placeholder ${token}; values can't contain placeholders.`;
      }
      if (vals.has(val)) return `Variable ${key} has a duplicate value "${val}".`;
      vals.add(val);
    }
  }
  return null;
}

export function mergeChosenValues(
  local: Record<string, string>,
  remote: Record<string, string> | undefined,
  variables: PromptVariable[],
): Record<string, string> {
  return pruneChosen({ ...local, ...(remote ?? {}) }, variables);
}

export function summarizeVariables(
  variables: PromptVariable[],
  chosen: Record<string, string>,
): string {
  const effective = effectiveValues(variables, chosen);
  return [
    ...variables.map((v) => `{${v.name}}: ${effective[v.name]}`),
    `{${INTERVIEW_LANGUAGE_NAME}}: ${interviewLanguageFrom(chosen)}`,
  ].join(' · ');
}

/** "+ Add variable" is offered while there are fewer than MAX_VARIABLES user variables (built-ins don't count). */
export function canAddVariable(userCount: number): boolean {
  return userCount < MAX_VARIABLES;
}

/** `{MY_RESUME}: resume.pdf · {LETTER}: cover.docx` — placeholder name and the uploaded file's name. */
export function summarizeDocuments(docs: Array<{ name: string; file_name: string }>): string {
  return docs.map((d) => `{${d.name}}: ${d.file_name}`).join(' · ');
}
