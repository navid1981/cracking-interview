import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ComponentProps } from 'react';

vi.mock('../LiveTranscript', () => ({
  default: (p: { finalText: string; interimText: string; silenceCountdown: number | null }) =>
    <div data-stub="live">{p.finalText}|{p.interimText}|{String(p.silenceCountdown)}</div>,
}));
vi.mock('../AIResponseDisplay', () => ({
  default: (p: { response: string; language: string }) => <div data-stub="answer">{p.response}|{p.language}</div>,
}));
vi.mock('../../services/prompts', () => ({ getTemplateLabel: (id: string) => `label:${id}` }));

import ListeningStrip from './ListeningStrip';
import AnnouncementCard from './AnnouncementCard';
import SolveProgress from './SolveProgress';
import StatusMessage from './StatusMessage';
import ResponseArea from './ResponseArea';
import type { ModelConfig } from '../../services/modelConfig';

const noop = () => {};
const user = (c: string) => ({ role: 'user', content: c });
const ai = (c: string) => ({ role: 'assistant', content: c });

describe('ListeningStrip', () => {
  type P = ComponentProps<typeof ListeningStrip>;
  const base: P = {
    isRecordingAudio: false, isLiveTranscribing: false, audioSeconds: 0,
    liveTranscriptInterim: '', liveTranscriptFinal: '', silenceCountdown: null,
    conversationHistory: [], onClearConversation: noop,
  };
  const r = (p: Partial<P> = {}) => renderToStaticMarkup(<ListeningStrip {...base} {...p} />);

  it('idle_renders_nothing', () => {
    expect(r()).toBe('');
  });
  it('live_shows_the_language_tip', () => {
    const html = r({ isRecordingAudio: true, isLiveTranscribing: true, languageTip: 'Tip: add {INTERVIEW_LANGUAGE}' });
    expect(html).toContain('Tip: add {INTERVIEW_LANGUAGE}');
    expect(r({ isRecordingAudio: true, isLiveTranscribing: true, languageTip: null })).not.toContain('Tip:');
  });
  it('recording_without_transcription_shows_seconds', () => {
    expect(r({ isRecordingAudio: true, audioSeconds: 7 })).toContain('🎧 Listening to system audio… <strong>7s</strong>');
  });
  it('live_shows_transcript', () => {
    const html = r({ isRecordingAudio: true, isLiveTranscribing: true, liveTranscriptFinal: 'hello', liveTranscriptInterim: 'wor', silenceCountdown: 2 });
    expect(html).toContain('<div data-stub="live">hello|wor|2</div>');
    expect(html).not.toContain('Listening to system audio');
  });
  it('conversation_controls_plural', () => {
    expect(r({ conversationHistory: [{ role: 'system', content: 's' }, user('q'), ai('a')] })).toContain('1 exchange in this session');
    expect(r({ conversationHistory: [user('q'), ai('a'), user('q2')] })).toContain('2 exchanges in this session');
    expect(r({ conversationHistory: [user('q')] })).toContain('New Session');
  });
});

describe('AnnouncementCard', () => {
  const a = { id: '1', title: 'Hello', message: '<b>News</b>' };
  it('renders_title_and_html', () => {
    const html = renderToStaticMarkup(<AnnouncementCard announcement={a} showAnnouncement onDismiss={noop} />);
    expect(html).toContain('Hello');
    expect(html).toContain('<b>News</b>');
    expect(html).toContain('title="Dismiss"');
  });
  it('hidden_when_not_shown_or_missing', () => {
    expect(renderToStaticMarkup(<AnnouncementCard announcement={a} showAnnouncement={false} onDismiss={noop} />)).toBe('');
    expect(renderToStaticMarkup(<AnnouncementCard announcement={null} showAnnouncement onDismiss={noop} />)).toBe('');
  });
});

describe('SolveProgress', () => {
  type P = ComponentProps<typeof SolveProgress>;
  const models = {
    free_model: { id: 'f', name: 'Free M', provider: 'G' },
    byo_model: { id: 'b', name: 'BYO M', provider: 'G' },
    pro_models: [{ id: 'p1', name: 'Pro One', provider: 'O' }],
  } as ModelConfig;
  const base: P = {
    solvePhase: 'extract', isLoading: true, isRecordingAudio: false, solveFlowType: 'text',
    modelConfig: models, isPaidUser: true, usingByoKey: false, selectedModel: 'p1', selectedTemplate: 'exam_quiz',
  };
  const r = (p: Partial<P> = {}) => renderToStaticMarkup(<SolveProgress {...base} {...p} />);

  it('hidden_when_idle_error_not_loading_or_recording', () => {
    expect(r({ solvePhase: 'idle' })).toBe('');
    expect(r({ solvePhase: 'error' })).toBe('');
    expect(r({ isLoading: false })).toBe('');
    expect(r({ isRecordingAudio: true })).toBe('');
  });
  it('text_flow_steps', () => {
    const html = r();
    expect(html).toContain('Extract');
    expect(html).toContain('Asking AI');
    expect(html).toContain('stepper-step active ');
  });
  it('screenshot_flow_capture_marks_screenshot_active', () => {
    const html = r({ solveFlowType: 'screenshot', solvePhase: 'capture' });
    expect(html).toContain('Screenshot');
    expect(html).toMatch(/stepper-step active [^"]*"><span class="stepper-icon">📸/);
  });
  it('asking_shows_model_and_prompt', () => {
    const html = r({ solvePhase: 'asking' });
    expect(html).toContain('🧠 Pro One');
    expect(html).toContain('📋 label:exam_quiz');
    expect(r({ solvePhase: 'asking', isPaidUser: false })).toContain('🧠 Free M');
    expect(r({ solvePhase: 'asking', isPaidUser: false, usingByoKey: true })).toContain('🧠 BYO M');
  });
  it('audio_flow_steps', () => {
    expect(r({ solveFlowType: 'audio', solvePhase: 'asking' })).toContain('Listen');
  });
});

describe('StatusMessage', () => {
  type P = ComponentProps<typeof StatusMessage>;
  const base: P = { message: '❌ Free trial expired', isRecordingAudio: false, solvePhase: 'idle', messageActions: [], onMessageAction: noop };
  const r = (p: Partial<P> = {}) => renderToStaticMarkup(<StatusMessage {...base} {...p} />);

  it('shows_message', () => {
    expect(r()).toContain('❌ Free trial expired');
    expect(r({ solvePhase: 'error' })).toContain('❌ Free trial expired');
  });
  it('shows_action_buttons', () => {
    const html = r({ messageActions: ['upgrade'] });
    expect(html).toContain('message-action-btn');
  });
  it('hidden_when_empty_recording_or_solving', () => {
    expect(r({ message: '' })).toBe('');
    expect(r({ isRecordingAudio: true })).toBe('');
    expect(r({ solvePhase: 'asking' })).toBe('');
  });
});

describe('ResponseArea', () => {
  type P = ComponentProps<typeof ResponseArea>;
  const audio = { id: 'audio', name: 'Audio', source_type: 'audio' as const };
  const tab = { id: 't', url: 'u', title: 'T', tab_type: 'page' };
  const base: P = { conversationHistory: [], selectedTab: tab, displayTranscripts: [], codeLanguage: 'java', aiResponse: 'ANSWER' };
  const r = (p: Partial<P> = {}) => renderToStaticMarkup(<ResponseArea {...base} {...p} />);

  it('plain_answer', () => {
    expect(r()).toBe('<div data-stub="answer">ANSWER|java</div>');
  });
  it('audio_conversation_newest_first_without_system', () => {
    const html = r({
      selectedTab: audio,
      conversationHistory: [{ role: 'system', content: 'SYS' }, user('q1'), ai('a1'), user('q2'), ai('a2')],
      displayTranscripts: ['spoken1'],
    });
    expect(html).not.toContain('SYS');
    expect(html.indexOf('a2')).toBeLessThan(html.indexOf('a1'));
    expect(html).toContain('Latest');
    expect(html).toContain('spoken1');
    expect(html).toContain('q2'); // no transcript for the 2nd turn -> raw content
  });
  it('conversation_view_needs_audio_and_more_than_one_message', () => {
    expect(r({ conversationHistory: [user('q'), ai('a')] })).toBe('<div data-stub="answer">ANSWER|java</div>');
    expect(r({ selectedTab: audio, conversationHistory: [user('q')] })).toBe('<div data-stub="answer">ANSWER|java</div>');
  });
});
