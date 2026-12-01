import { describe, it, expect } from 'vitest';
import {
  DEEPGRAM_LANGUAGES,
  INTERVIEW_LANGUAGE_LABELS,
  INTERVIEW_LANGUAGE_NAME,
  interviewLanguageCode,
  interviewLanguageLabel,
} from './interviewLanguages';

describe('interview languages', () => {
  it('interview_language_code_and_label_round_trip', () => {
    expect(INTERVIEW_LANGUAGE_NAME).toBe('INTERVIEW_LANGUAGE');
    expect(interviewLanguageCode('Spanish')).toBe('es');
    expect(interviewLanguageLabel('es')).toBe('Spanish');
    expect(interviewLanguageCode('Klingon')).toBe('multi');
    expect(interviewLanguageCode('')).toBe('multi');
    expect(interviewLanguageLabel('xx')).toBe('Auto-detect (Multilingual)');
    expect(interviewLanguageLabel('')).toBe('Auto-detect (Multilingual)');
    for (const { code, label } of DEEPGRAM_LANGUAGES) {
      expect(interviewLanguageCode(interviewLanguageLabel(code))).toBe(code);
      expect(interviewLanguageLabel(interviewLanguageCode(label))).toBe(label);
    }
  });

  it('labels_follow_deepgram_list_order_with_auto_detect_first', () => {
    expect(INTERVIEW_LANGUAGE_LABELS).toEqual(DEEPGRAM_LANGUAGES.map((l) => l.label));
    expect(INTERVIEW_LANGUAGE_LABELS[0]).toBe('Auto-detect (Multilingual)');
    expect(new Set(INTERVIEW_LANGUAGE_LABELS).size).toBe(INTERVIEW_LANGUAGE_LABELS.length);
  });
});
