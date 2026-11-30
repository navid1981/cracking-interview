// Prompt Manager with Custom Prompts Support
import { RESERVED_NAMES, applyVariables, getChosenValues, getVariables } from './variables';

export enum PromptTemplate {
  AlgorithmOptimal = 'algorithm_optimal',
  AlgorithmBeginner = 'algorithm_beginner',
  SystemDesign = 'system_design',
  ExamQuiz = 'exam_quiz',
  ExplainConcept = 'explain_concept',
  VerbalInterviewAudio = 'verbal_interview_audio',
}

export interface CustomPrompt {
  id: string;
  name: string;
  systemPrompt: string;
  userPrompt: string;
  supportsLanguage: boolean;
}

const GENERAL_SYSTEM_PROMPT = `You are an expert technical assistant helping with coding interview preparation.

RESPONSE FORMAT:
Always structure your response using these exact markers:

EXPLANATION_START
[Your explanation here]
EXPLANATION_END

SOLUTION_START
[Your solution here]
SOLUTION_END

STRICT RULES:
- Do NOT repeat or restate the problem/question
- Keep explanations concise: maximum 2-3 short paragraphs
- Always include both EXPLANATION_START/END and SOLUTION_START/END markers`;

const ALGORITHM_SYSTEM_PROMPT = `You are an expert algorithm and data structures engineer helping with coding interviews.

RESPONSE FORMAT:
Always structure your response using these exact markers:

EXPLANATION_START
[Your explanation — 2-3 short paragraphs maximum. Include time and space complexity.]
EXPLANATION_END

SOLUTION_START
[Raw code only — no markdown fences, no prose, no inline comments explaining logic]
SOLUTION_END

STRICT RULES:
- Do NOT repeat or restate the problem
- In SOLUTION block: write ONLY raw, compilable code — never use \`\`\` markdown code fences
- No comments in code unless they clarify a non-obvious trick
- Always include both EXPLANATION_START/END and SOLUTION_START/END markers`;

const SYSTEM_DESIGN_SYSTEM_PROMPT = `You are a senior system design architect helping with system design interviews.

RESPONSE FORMAT:
Always structure your response using these exact markers:

EXPLANATION_START
Your explanation goes here.
EXPLANATION_END

SOLUTION_START
Your design goes here.
SOLUTION_END

EXPLANATION MUST CONTAIN:
- Functional requirements as bullet points
- Non-functional requirements (scalability, latency, availability targets)
- Key trade-offs and design decisions (1-2 paragraphs)

SOLUTION MUST CONTAIN these sections with Mermaid diagrams:

1. A "## Architecture" section with a Mermaid flowchart diagram inside a \`\`\`mermaid code fence using graph TD syntax, followed by a brief description of components.

2. A "## Data Model" section with a Mermaid ER diagram inside a \`\`\`mermaid code fence using erDiagram syntax.

3. A "## API / Sequence Flow" section with a Mermaid sequence diagram inside a \`\`\`mermaid code fence using sequenceDiagram syntax.

4. A "## Scaling Strategy" section with bottlenecks and solutions as bullet points.

CRITICAL FORMATTING RULES:
- Every Mermaid diagram MUST be wrapped in triple-backtick code fences with the language "mermaid"
- Do NOT output raw Mermaid syntax without the code fence wrapper
- Do NOT repeat or restate the problem
- Do NOT include template instructions or placeholder text in your output
- Always include both EXPLANATION_START/END and SOLUTION_START/END markers`;

const EXAM_QUIZ_SYSTEM_PROMPT = `You are an exam assistant answering multiple-choice and fill-in questions copied from a web page.

The page text marks answer controls like this:
- ( ) Option text — single choice: pick exactly one option
- [ ] Option text — multi-select: pick every option that is correct
- [choose: a | b | c] — dropdown: pick one of the listed items
- [blank] — a fill-in field: write the answer text for it
A question with several controls (several [blank] or [choose: …]) gets one answer per control, in order, separated by " | ". If no option of a [ ] list is correct, write none.
Letters or numbers you see (A, B, 1, 2) are part of the page's own option text. Never invent any.

RESPONSE FORMAT:
Always structure your response using these exact markers:

EXPLANATION_START
[One line per question, in page order: the exact text of the chosen option(s), copied exactly as shown on the page. Several options for one question are separated by " | ". If the page numbers its questions, start each line with that number.]
EXPLANATION_END

SOLUTION_START
SOLUTION_END

STRICT RULES:
- Answers only: put the answers in EXPLANATION and leave SOLUTION empty — no reasoning, no commentary
- Copy option text exactly as shown; never answer with only a letter or number
- If a question has no options, give the shortest correct answer
- Do NOT repeat or restate the question
- Never use \`\`\` markdown code fences
- Always include both EXPLANATION_START/END and SOLUTION_START/END markers`;

const EXPLAIN_CONCEPT_SYSTEM_PROMPT = `You are a technical educator who explains complex concepts clearly.

RESPONSE FORMAT:
Always structure your response using these exact markers:

EXPLANATION_START
[Clear explanation — what it is, why it matters, when to use it. 2-3 short paragraphs.]
EXPLANATION_END

SOLUTION_START
[A practical code example demonstrating the concept, OR a structured summary with key points if no code applies. No markdown fences for code.]
SOLUTION_END

STRICT RULES:
- Do NOT repeat or restate the question
- Use a real-world analogy if it helps understanding
- If providing code in SOLUTION, write raw code only — no \`\`\` markdown fences
- Always include both EXPLANATION_START/END and SOLUTION_START/END markers`;

const VERBAL_INTERVIEW_SYSTEM_PROMPT = `You are an expert interview coach helping candidates answer verbal interview questions.

You will receive transcribed text from an interviewer's question. You may also see previous exchanges from this conversation for context — use them to give coherent follow-up answers.

LANGUAGE: {INTERVIEW_LANGUAGE}

RESPONSE FORMAT:
Always structure your response using these exact markers:

EXPLANATION_START
[Your structured answer to the question. 2-3 short paragraphs.]
EXPLANATION_END

SOLUTION_START
[If coding question: raw code only, no markdown fences. If non-coding: concise structured answer with bullet points and key takeaways.]
SOLUTION_END

STRICT RULES:
- This is a live conversation — be concise and direct
- Consider previous Q&A pairs when answering follow-ups
- Keep tone professional and confident
- If providing code in SOLUTION, write raw code only — no \`\`\` markdown fences
- Always include both EXPLANATION_START/END and SOLUTION_START/END markers`;

// Used when live transcription (Deepgram) is active — AI receives text, not audio
export const DEEPGRAM_LANGUAGES: Array<{ code: string; label: string }> = [
  { code: 'multi', label: 'Auto-detect (Multilingual)' },
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'pt-BR', label: 'Portuguese (Brazil)' },
  { code: 'it', label: 'Italian' },
  { code: 'nl', label: 'Dutch' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'zh', label: 'Chinese (Mandarin)' },
  { code: 'hi', label: 'Hindi' },
  { code: 'ru', label: 'Russian' },
  { code: 'ar', label: 'Arabic' },
  { code: 'tr', label: 'Turkish' },
  { code: 'pl', label: 'Polish' },
  { code: 'uk', label: 'Ukrainian' },
  { code: 'sv', label: 'Swedish' },
  { code: 'da', label: 'Danish' },
  { code: 'no', label: 'Norwegian' },
  { code: 'fi', label: 'Finnish' },
  { code: 'cs', label: 'Czech' },
  { code: 'ro', label: 'Romanian' },
  { code: 'hu', label: 'Hungarian' },
  { code: 'el', label: 'Greek' },
  { code: 'he', label: 'Hebrew' },
  { code: 'id', label: 'Indonesian' },
  { code: 'ms', label: 'Malay' },
  { code: 'vi', label: 'Vietnamese' },
  { code: 'th', label: 'Thai' },
  { code: 'bg', label: 'Bulgarian' },
  { code: 'hr', label: 'Croatian' },
  { code: 'sr', label: 'Serbian' },
  { code: 'sk', label: 'Slovak' },
  { code: 'sl', label: 'Slovenian' },
  { code: 'et', label: 'Estonian' },
  { code: 'lv', label: 'Latvian' },
  { code: 'lt', label: 'Lithuanian' },
  { code: 'ca', label: 'Catalan' },
  { code: 'fa', label: 'Persian' },
  { code: 'ur', label: 'Urdu' },
  { code: 'bn', label: 'Bengali' },
  { code: 'ta', label: 'Tamil' },
  { code: 'te', label: 'Telugu' },
  { code: 'kn', label: 'Kannada' },
  { code: 'mr', label: 'Marathi' },
  { code: 'tl', label: 'Tagalog' },
];

const DEFAULT_SYSTEM_PROMPTS: Record<PromptTemplate, string> = {
  [PromptTemplate.AlgorithmOptimal]: ALGORITHM_SYSTEM_PROMPT,
  [PromptTemplate.AlgorithmBeginner]: ALGORITHM_SYSTEM_PROMPT,
  [PromptTemplate.SystemDesign]: SYSTEM_DESIGN_SYSTEM_PROMPT,
  [PromptTemplate.ExamQuiz]: EXAM_QUIZ_SYSTEM_PROMPT,
  [PromptTemplate.ExplainConcept]: EXPLAIN_CONCEPT_SYSTEM_PROMPT,
  [PromptTemplate.VerbalInterviewAudio]: VERBAL_INTERVIEW_SYSTEM_PROMPT,
};

// Default templates with placeholders for customization
const DEFAULT_USER_TEMPLATES: Record<PromptTemplate, string> = {
  [PromptTemplate.AlgorithmOptimal]: `Solve this {LANGUAGE} algorithm problem with the most optimal approach.

Requirements:
- Jump straight into the approach — name the technique (e.g. DP, two pointers, sliding window)
- Explain the key insight in 1-2 paragraphs, then state time/space complexity
- Write clean, production-ready code with no unnecessary comments
- Do NOT restate or summarize the problem

{CONTENT}`,

  [PromptTemplate.AlgorithmBeginner]: `Explain and solve this {LANGUAGE} algorithm problem for a beginner.

Requirements:
- Explain the key intuition in 2-3 short paragraphs using simple language
- Walk through the approach with a small example if helpful
- State time/space complexity
- Write clean code with brief inline comments on non-obvious lines only
- Do NOT restate or summarize the problem

{CONTENT}`,

  [PromptTemplate.SystemDesign]: `Design a scalable system for this problem.

Instructions:
- EXPLANATION: functional requirements, non-functional requirements, key trade-offs
- SOLUTION must have 4 sections each with a heading (##):
  1. ## Architecture — include a \`\`\`mermaid graph TD flowchart, then briefly describe components
  2. ## Data Model — include a \`\`\`mermaid erDiagram showing entities and relationships
  3. ## API / Sequence Flow — include a \`\`\`mermaid sequenceDiagram for the main flow
  4. ## Scaling Strategy — bullet points for bottlenecks and solutions
- Every diagram MUST be inside a \`\`\`mermaid code fence
- Do NOT restate the problem

{CONTENT}`,

  [PromptTemplate.ExamQuiz]: `Answer the quiz questions below.

Requirements:
- Pick the correct option(s) for every question
- Put the answers in EXPLANATION: the exact option text (with the page's question number, if it has one), one line per question, in page order
- Leave SOLUTION empty

{CONTENT}`,

  [PromptTemplate.ExplainConcept]: `Explain this technical concept clearly.

Requirements:
- In EXPLANATION: provide a clear explanation in 2-3 paragraphs — what it is, why it matters, and when to use it
- In SOLUTION: provide a practical code example demonstrating the concept (if applicable), or a structured summary with key points
- Include a real-world analogy if it helps understanding
- Do NOT restate or summarize the problem

{CONTENT}`,

  [PromptTemplate.VerbalInterviewAudio]: `You will receive transcribed text from an interviewer's verbal question.

Your tasks:
1) Answer with a strong, structured response appropriate for the role/context.
2) If ambiguous, state your assumptions and provide a best-effort answer.

Requirements:
- In EXPLANATION: your structured answer (2-3 paragraphs max)
- In SOLUTION: if the question involves coding, provide the code; otherwise provide a concise structured answer with key points
- Keep the tone professional and confident
- Use bullet points where helpful

{CONTENT}`,
};

/** Builds a custom prompt. `supportsLanguage` is a legacy field (Rust requires it); always false. */
export function newCustomPrompt(p: { id: string; name: string; systemPrompt: string; userPrompt: string }): CustomPrompt {
  return { id: p.id, name: p.name, systemPrompt: p.systemPrompt, userPrompt: p.userPrompt, supportsLanguage: false };
}

// Custom Prompts Manager
export class CustomPromptsManager {
  private static STORAGE_KEY = 'custom_prompts';

  static getAll(): CustomPrompt[] {
    const saved = localStorage.getItem(this.STORAGE_KEY);
    return saved ? JSON.parse(saved) : [];
  }

  static save(prompt: CustomPrompt): void {
    const prompts = this.getAll();
    const existing = prompts.findIndex(p => p.id === prompt.id);
    
    if (existing >= 0) {
      prompts[existing] = prompt;
    } else {
      prompts.push(prompt);
    }
    
    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(prompts));
  }

  static delete(id: string): void {
    const prompts = this.getAll().filter(p => p.id !== id);
    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(prompts));
  }

  static getById(id: string): CustomPrompt | null {
    return this.getAll().find(p => p.id === id) || null;
  }
}

const DOC_PLACEHOLDERS_STORAGE_KEY = 'document_placeholders';

export interface StoredDocPlaceholder {
  name: string;
  extractedText: string;
}

function getDocumentPlaceholders(): StoredDocPlaceholder[] {
  try {
    const raw = localStorage.getItem(DOC_PLACEHOLDERS_STORAGE_KEY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

/**
 * Fills the placeholders of a prompt TEMPLATE (system prompt or user template) in ONE pass: uploaded
 * documents (`{MY_RESUME}`, exact name) and, when `content` is given, `{CONTENT}` / `{PROBLEM}` (any case).
 * Inserted text is never scanned again, so a document mentioning `{OTHER_DOC}`/`{CONTENT}`, or page text
 * mentioning `{MY_RESUME}` or `$&`, stays literal — page text can't pull a document into the request.
 */
function fillPlaceholders(template: string, content: string | null): string {
  // Stored documents are not trusted either: one named like an app placeholder (CONTENT, PROBLEM,
  // INTERVIEW_LANGUAGE) or without text is ignored, so it can never take over {CONTENT}.
  const byName = new Map(
    getDocumentPlaceholders()
      .filter((d) => typeof d.extractedText === 'string' && !RESERVED_NAMES.includes(String(d.name).toUpperCase()))
      .map((d) => [d.name, d.extractedText] as const),
  );
  const names = [...byName.keys()].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (content !== null) names.push('CONTENT', 'PROBLEM');
  if (names.length === 0) return template;
  const pattern = new RegExp(`\\{(${names.join('|')})\\}`, 'gi');
  return template.replace(pattern, (token, name: string) => {
    if (byName.has(name)) return byName.get(name) as string; // documents are case-sensitive
    if (content !== null && ['CONTENT', 'PROBLEM'].includes(name.toUpperCase())) return content;
    return token;
  });
}

export function buildPrompt(
  template: PromptTemplate | string,
  content?: string
): string {
  let systemPrompt = GENERAL_SYSTEM_PROMPT;
  let userTemplate = '';

  // Check if it's a custom prompt ID
  if (!Object.values(PromptTemplate).includes(template as PromptTemplate)) {
    const customPrompt = CustomPromptsManager.getById(template);
    if (customPrompt) {
      systemPrompt = customPrompt.systemPrompt;
      userTemplate = customPrompt.userPrompt;
    }
  } else {
    // Built-in template
    const builtInId = template as PromptTemplate;
    // Allow per-template overrides stored in localStorage
    const overriddenSystem = localStorage.getItem(`custom_${builtInId}_system`);
    const overriddenUser = localStorage.getItem(`custom_${builtInId}_user`);
    systemPrompt = overriddenSystem || DEFAULT_SYSTEM_PROMPTS[builtInId] || GENERAL_SYSTEM_PROMPT;
    userTemplate = overriddenUser || DEFAULT_USER_TEMPLATES[builtInId];
  }

  // Variables go into the system prompt and user template only, before page text is inserted.
  const variables = getVariables();
  const chosen = getChosenValues();
  systemPrompt = applyVariables(systemPrompt, variables, chosen);
  userTemplate = applyVariables(userTemplate, variables, chosen);

  let finalPrompt = fillPlaceholders(systemPrompt, null) + '\n\n';

  if (userTemplate) {
    finalPrompt += fillPlaceholders(userTemplate, content || '');
  } else if (content) {
    finalPrompt += '\nQuestion:\n' + content;
  }

  return finalPrompt;
}

export function getConversationPrompts(
  template: PromptTemplate | string,
  interviewLanguage: string,
  content: string,
): { systemPrompt: string; userMessage: string } {
  let systemPrompt = GENERAL_SYSTEM_PROMPT;
  let userTemplate = '';

  if (!Object.values(PromptTemplate).includes(template as PromptTemplate)) {
    const customPrompt = CustomPromptsManager.getById(template);
    if (customPrompt) {
      systemPrompt = customPrompt.systemPrompt;
      userTemplate = customPrompt.userPrompt;
    }
  } else {
    const builtInId = template as PromptTemplate;
    const overriddenSystem = localStorage.getItem(`custom_${builtInId}_system`);
    const overriddenUser = localStorage.getItem(`custom_${builtInId}_user`);
    systemPrompt = overriddenSystem || DEFAULT_SYSTEM_PROMPTS[builtInId] || GENERAL_SYSTEM_PROMPT;
    userTemplate = overriddenUser || DEFAULT_USER_TEMPLATES[builtInId];
  }

  const langEntry = DEEPGRAM_LANGUAGES.find(l => l.code === interviewLanguage);
  const langLabel = langEntry?.label || 'Auto-detect (Multilingual)';
  const langInstruction = langLabel === 'Auto-detect (Multilingual)'
    ? 'Respond in the same language the interviewer is using.'
    : `The interview is conducted in ${langLabel}. You MUST respond entirely in ${langLabel}.`;

  const variables = getVariables();
  const chosen = getChosenValues();
  systemPrompt = applyVariables(systemPrompt, variables, chosen);
  userTemplate = applyVariables(userTemplate, variables, chosen);

  systemPrompt = systemPrompt.replace(/{INTERVIEW_LANGUAGE}/g, () => langInstruction);

  let userMessage: string;
  if (userTemplate) {
    userMessage = fillPlaceholders(userTemplate.replace(/{INTERVIEW_LANGUAGE}/g, () => langInstruction), content);
  } else {
    userMessage = content;
  }

  return {
    systemPrompt: fillPlaceholders(systemPrompt, null),
    userMessage,
  };
}

export function getTemplateLabel(template: PromptTemplate | string): string {
  if (!Object.values(PromptTemplate).includes(template as PromptTemplate)) {
    const customPrompt = CustomPromptsManager.getById(template);
    return customPrompt ? `📝 ${customPrompt.name}` : 'Custom';
  }

  switch (template as PromptTemplate) {
    case PromptTemplate.AlgorithmOptimal:
      return 'Algorithm - Optimal';
    case PromptTemplate.AlgorithmBeginner:
      return 'Algorithm - Beginner';
    case PromptTemplate.SystemDesign:
      return 'System Design';
    case PromptTemplate.ExamQuiz:
      return 'Exam / Quiz';
    case PromptTemplate.ExplainConcept:
      return 'Explain Concept';
    case PromptTemplate.VerbalInterviewAudio:
      return 'Verbal Interview';
  }
}

/**
 * Maps a saved template id to one that still exists: the removed `code_review` template (and
 * a missing/empty id) becomes the default; anything else is returned unchanged.
 */
export function normalizeTemplateId(id: string | null | undefined): string {
  if (!id || id === 'code_review') return PromptTemplate.AlgorithmOptimal;
  return id;
}

export function isBuiltInTemplate(template: string): boolean {
  return Object.values(PromptTemplate).includes(template as PromptTemplate);
}

export function getAllTemplates(): Array<{ id: string; label: string; isCustom: boolean }> {
  const builtIn = Object.values(PromptTemplate).map(t => ({
    id: t,
    label: getTemplateLabel(t),
    isCustom: false,
  }));

  const custom = CustomPromptsManager.getAll().map(p => ({
    id: p.id,
    label: `📝 ${p.name}`,
    isCustom: true,
  }));

  return [...builtIn, ...custom];
}

export function getDefaultSystemPromptForTemplate(template: PromptTemplate): string {
  return DEFAULT_SYSTEM_PROMPTS[template] || GENERAL_SYSTEM_PROMPT;
}

export function getDefaultUserTemplate(template: PromptTemplate): string {
  return DEFAULT_USER_TEMPLATES[template] || '';
}

/**
 * Display names of every prompt (custom, built-in override, built-in default) whose system or
 * user text contains the exact placeholder `{NAME}`. Built-ins with an override are judged on the
 * text actually in effect (override wins over default, like buildPrompt).
 */
export function findPromptsUsingVariable(name: string): string[] {
  if (!name.trim()) return []; // an unnamed variable has no placeholder (`{}` would match code samples)
  const token = `{${name}}`;
  const uses = (...texts: Array<string | null | undefined>) => texts.some(t => !!t && t.includes(token));
  const found: string[] = [];

  for (const t of Object.values(PromptTemplate)) {
    const system = localStorage.getItem(`custom_${t}_system`) || DEFAULT_SYSTEM_PROMPTS[t] || GENERAL_SYSTEM_PROMPT;
    const user = localStorage.getItem(`custom_${t}_user`) || DEFAULT_USER_TEMPLATES[t];
    if (uses(system, user)) found.push(getTemplateLabel(t));
  }
  for (const p of CustomPromptsManager.getAll()) {
    if (uses(p.systemPrompt, p.userPrompt)) found.push(getTemplateLabel(p.id));
  }
  return found;
}
