import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ComponentProps } from 'react';

vi.mock('../LiveTranscript', () => ({
  default: (p: { finalText: string; interimText: string; silenceCountdown: number | null }) =>
    <div data-stub="live">{p.finalText}|{p.interimText}|{String(p.silenceCountdown)}</div>,
}));
vi.mock('../AIResponseDisplay', () => ({
  default: (p: { response: string; language: string; streaming?: boolean }) =>
    <div data-stub="answer">{p.response}|{p.language}{p.streaming ? '|streaming' : ''}</div>,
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
    audioSelected: false, isLiveTranscribing: false, audioSeconds: 0,
    liveTranscriptInterim: '', liveTranscriptFinal: '', silenceCountdown: null,
    conversationHistory: [], onClearConversation: noop,
  };
  const r = (p: Partial<P> = {}) => renderToStaticMarkup(<ListeningStrip {...base} {...p} />);

  it('idle_renders_nothing', () => {
    expect(r()).toBe('');
  });
  it('live_shows_the_language_tip', () => {
    const html = r({ audioSelected: true, isLiveTranscribing: true, languageTip: 'Tip: add {INTERVIEW_LANGUAGE}' });
    expect(html).toContain('Tip: add {INTERVIEW_LANGUAGE}');
    expect(r({ audioSelected: true, isLiveTranscribing: true, languageTip: null })).not.toContain('Tip:');
  });
  it('shows session allowance and Auto-Solve before listening, and keeps stopped drafts visible', () => {
    const idle = r({ audioSelected: true, audioSeconds: 5400 });
    expect(idle).toContain('01:30:00 session remaining');
    expect(idle).toContain('Auto-Solve');
    expect(idle).not.toContain('data-stub="live"');
    expect(r({ audioSelected: true, liveTranscriptFinal: 'draft' })).toContain('draft');
  });
  it('live_shows_transcript', () => {
    const html = r({ audioSelected: true, isLiveTranscribing: true, liveTranscriptFinal: 'hello', liveTranscriptInterim: 'wor', silenceCountdown: 2 });
    expect(html).toContain('<div data-stub="live">hello|wor|2</div>');
    expect(html).not.toContain('Listening to system audio');
  });
  it('shows exchange counts only in the New Session tooltip beside Auto-Solve', () => {
    expect(r({ audioSelected: true })).not.toContain('New Session');
    const html = r({ audioSelected: true, conversationHistory: [user('q'), ai('a')] });
    expect(html).toContain('title="1 exchange in this session.');
    expect(html).toMatch(/New Session<\/button><label>Auto-Solve/);
    expect(html).not.toContain('>1 exchange');
    expect(r({ audioSelected: true, conversationHistory: [user('q'), ai('a'), user('q2'), ai('a2')] }))
      .toContain('title="2 exchanges in this session.');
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
    solvePhase: 'extract', isLoading: true, answerStarted: false, solveFlowType: 'text',
    modelConfig: models, isPaidUser: true, usingByoKey: false, selectedModel: 'p1', selectedTemplate: 'exam_quiz',
  };
  const r = (p: Partial<P> = {}) => renderToStaticMarkup(<SolveProgress {...base} {...p} />);

  it('hidden_when_idle_error_not_loading_or_streaming_text', () => {
    expect(r({ solvePhase: 'idle' })).toBe('');
    expect(r({ solvePhase: 'error' })).toBe('');
    expect(r({ isLoading: false })).toBe('');
    expect(r({ answerStarted: true })).toBe('');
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
    expect(html).toMatch(/stepper-step active [^"]*"><span class="stepper-icon"><svg[^>]*\bui-icon-camera\b/);
  });
  it('asking_shows_model_and_prompt', () => {
    const html = r({ solvePhase: 'asking' });
    expect(html).toContain('</svg> Pro One');
    expect(html).toContain('</svg> label:exam_quiz');
    expect(r({ solvePhase: 'asking', isPaidUser: false })).toContain('</svg> Free M');
    expect(r({ solvePhase: 'asking', isPaidUser: false, usingByoKey: true })).toContain('</svg> BYO M');
  });
  it('shows only Thinking for speech until the first token', () => {
    const audio = { solveFlowType: 'audio', solvePhase: 'asking' } as const;
    const html = r(audio);
    expect(html).toContain('Thinking…');
    expect(html).not.toMatch(/Transcript|Asking AI|Pro One|label:|stepper/);
    expect(r({ ...audio, answerStarted: true })).toBe('');
  });
  it('keeps capture progress in audio sessions', () => {
    expect(r({ solveFlowType: 'selection', solvePhase: 'asking' })).toContain('Selected Text');
    expect(r({ solveFlowType: 'chrome', solvePhase: 'asking' })).toContain('Extracting Chrome');
  });
});

describe('StatusMessage', () => {
  type P = ComponentProps<typeof StatusMessage>;
  const base: P = { message: '❌ Free trial expired', isRecordingAudio: false, solvePhase: 'idle', messageActions: [], onMessageAction: noop };
  const r = (p: Partial<P> = {}) => renderToStaticMarkup(<StatusMessage {...base} {...p} />);

  it('shows_message', () => {
    expect(r()).toContain('</svg> Free trial expired');
    expect(r({ solvePhase: 'error' })).toContain('</svg> Free trial expired');
  });
  it('shows_action_buttons', () => {
    const html = r({ messageActions: ['upgrade'] });
    expect(html).toContain('message-action-btn');
  });
  it('keeps errors visible while recording, but hides selection messages', () => {
    expect(r({ message: '' })).toBe('');
    expect(r({ isRecordingAudio: true })).toContain('Free trial expired');
    expect(r({ isRecordingAudio: true, message: 'Selected: Audio' })).toBe('');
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
      conversationHistory: [{ role: 'system', content: 'SYS' }, user('q1'), ai('a1'), user('raw capture prompt'), ai('a2')],
      displayTranscripts: ['spoken1'],
    });
    expect(html).not.toContain('SYS');
    expect(html.indexOf('a2')).toBeLessThan(html.indexOf('a1'));
    expect(html).toContain('</svg> AI<span class="conversation-latest-badge">Latest</span>');
    expect(html).toContain('spoken1');
    expect(html).not.toContain('raw capture prompt');
    expect(html.indexOf('a1')).toBeLessThan(html.indexOf('spoken1'));
  });
  it('shows only speech for mixed turns and no interviewer for capture-only turns', () => {
    const html = r({
      selectedTab: audio,
      conversationHistory: [user('spoken\n\n[Chrome content]\npage'), ai('first answer'),
        user('[Display screenshot]'), ai('second answer')],
      displayTranscripts: ['spoken', ''],
    });
    expect(html).not.toMatch(/Chrome content|Display screenshot|page/);
    expect(html.match(/Interviewer/g)).toHaveLength(1);
    expect(html).toContain('spoken');
    expect(html.indexOf('second answer')).toBeLessThan(html.indexOf('first answer'));
    expect(html.indexOf('first answer')).toBeLessThan(html.indexOf('spoken'));
  });
  it('streams a capture-only answer without an interviewer card', () => {
    const html = r({
      selectedTab: audio, conversationHistory: [user('capture'), ai('previous')],
      displayTranscripts: [''], isStreamingAnswer: true, streamingAnswer: 'partial',
    });
    expect(html).toContain('partial|java|streaming');
    expect(html).not.toContain('Interviewer');
  });
  it('conversation_view_needs_audio_and_more_than_one_message', () => {
    expect(r({ conversationHistory: [user('q'), ai('a')] })).toBe('<div data-stub="answer">ANSWER|java</div>');
    expect(r({ selectedTab: audio, conversationHistory: [user('q')] })).toBe('<div data-stub="answer">ANSWER|java</div>');
  });
  it('response_area_shows_in_progress_exchange_first', () => {
    const html = r({
      selectedTab: audio,
      conversationHistory: [{ role: 'system', content: 'SYS' }, user('q1'), ai('a1')],
      displayTranscripts: ['spoken1'],
      streamingQuestion: 'pending question',
      streamingAnswer: 'partial ans',
      isStreamingAnswer: true,
    });
    // The in-progress exchange is the top entry, above the completed pair.
    expect(html.indexOf('partial ans')).toBeLessThan(html.indexOf('pending question'));
    expect(html.indexOf('pending question')).toBeLessThan(html.indexOf('spoken1'));
    expect(html.indexOf('partial ans')).toBeLessThan(html.indexOf('a1'));
    expect(html).toContain('<div data-stub="answer">partial ans|java|streaming</div>');
    expect(html).toContain('<div data-stub="answer">a1|java</div>');
    // Only one "Latest" badge, on the in-progress entry.
    expect(html.match(/conversation-latest-badge/g)).toHaveLength(1);
    expect(html.indexOf('Latest')).toBeLessThan(html.indexOf('pending question'));
    expect(html.indexOf('Latest')).toBeGreaterThan(-1);
  });
  it('in_progress_before_first_delta_shows_question_only', () => {
    const html = r({
      selectedTab: audio,
      conversationHistory: [user('q1'), ai('a1')],
      streamingQuestion: 'pending question',
      streamingAnswer: '',
      isStreamingAnswer: true,
    });
    expect(html.indexOf('pending question')).toBeLessThan(html.indexOf('a1'));
    expect(html).not.toContain('|streaming');
  });
  it('single_answer_view_shows_growing_answer_while_streaming', () => {
    expect(r({ selectedTab: audio, streamingQuestion: 'q', streamingAnswer: 'grow', isStreamingAnswer: true, aiResponse: '' }))
      .toBe('<div data-stub="answer">grow|java|streaming</div>');
  });
  it('failed_stream_keeps_question_and_partial_on_top', () => {
    const html = r({
      selectedTab: audio,
      conversationHistory: [user('q1'), ai('a1')],
      displayTranscripts: ['spoken1'],
      streamingQuestion: 'pending question',
      streamingAnswer: 'partial ans',
      isStreamingAnswer: false,
      streamingFailed: true,
      aiResponse: 'partial ans',
    });
    expect(html.indexOf('pending question')).toBeLessThan(html.indexOf('spoken1'));
    expect(html).toContain('<div data-stub="answer">partial ans|java</div>'); // not the streaming look
    expect(html.match(/partial ans\|java/g)).toHaveLength(1);
    expect(html).toContain('Answer failed');
    expect(html.indexOf('Answer failed')).toBeLessThan(html.indexOf('a1'));
    // "Latest" stays on the newest completed answer.
    expect(html.match(/conversation-latest-badge/g)).toHaveLength(1);
    expect(html.indexOf('Latest')).toBeGreaterThan(html.indexOf('partial ans'));
  });
  it('failed_first_answer_single_view_shows_partial_once', () => {
    expect(r({ selectedTab: audio, streamingQuestion: 'q', streamingAnswer: 'part', streamingFailed: true, aiResponse: 'part' }))
      .toBe('<div data-stub="answer">part|java</div>');
  });
  it('finished_stream_is_not_shown_twice', () => {
    // At the end the question is cleared with the history update; even if isStreaming lags, no duplicate.
    const html = r({
      selectedTab: audio,
      conversationHistory: [user('q1'), ai('a1'), user('q2'), ai('FINAL')],
      streamingQuestion: '',
      streamingAnswer: '',
      isStreamingAnswer: true,
    });
    expect(html.match(/FINAL/g)).toHaveLength(1);
    expect(html.match(/conversation-latest-badge/g)).toHaveLength(1);
  });
});
