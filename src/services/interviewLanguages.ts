// Transcription (Deepgram) languages and the built-in {INTERVIEW_LANGUAGE} variable's values.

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

export const INTERVIEW_LANGUAGE_NAME = 'INTERVIEW_LANGUAGE';

const AUTO_DETECT_CODE = 'multi';
const AUTO_DETECT_LABEL = 'Auto-detect (Multilingual)';

/** The built-in variable's fixed values: the transcription languages' labels, in order (Auto-detect first). */
export const INTERVIEW_LANGUAGE_LABELS: readonly string[] = DEEPGRAM_LANGUAGES.map((l) => l.label);

/** The transcription code for a label; unknown labels mean Auto-detect (`multi`). */
export function interviewLanguageCode(label: string): string {
  return DEEPGRAM_LANGUAGES.find((l) => l.label === label)?.code ?? AUTO_DETECT_CODE;
}

/** The label for a transcription code; unknown codes mean Auto-detect. */
export function interviewLanguageLabel(code: string): string {
  return DEEPGRAM_LANGUAGES.find((l) => l.code === code)?.label ?? AUTO_DETECT_LABEL;
}
