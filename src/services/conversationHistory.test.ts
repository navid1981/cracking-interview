import { describe, expect, it } from 'vitest';
import { estimateTokens, trimConversationHistory, withCurrentSystemPrompt, type ChatMessage } from './conversationHistory';

const sys: ChatMessage = { role: 'system', content: 'SYS' };
const first: ChatMessage = { role: 'user', content: 'FIRST' };
const turns = (n: number, len = 10): ChatMessage[] =>
  Array.from({ length: n }, (_, i) => ({ role: i % 2 === 0 ? 'user' : 'assistant', content: `${i}`.padEnd(len, 'x') }));

describe('conversationHistory', () => {
  it('estimate_tokens', () => {
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
  });

  it('short_history_unchanged', () => {
    const h = [sys, first, ...turns(20)];
    expect(trimConversationHistory(h)).toBe(h);
  });

  it('long_history_summarized', () => {
    const rest = turns(30);
    const out = trimConversationHistory([sys, first, ...rest]);
    expect(out).toHaveLength(2 + 1 + 20);
    expect(out[0]).toBe(sys);
    expect(out[1]).toBe(first);
    expect(out[2].role).toBe('system');
    expect(out[2].content.startsWith('Previous conversation summary (earlier exchanges):\n')).toBe(true);
    expect(out[2].content).toContain(`Q: ${rest[0].content}`);
    expect(out[2].content).toContain(`A: ${rest[1].content}`);
    expect(out.slice(3)).toEqual(rest.slice(10));
  });

  it('old_messages_cut_at_500_chars', () => {
    const rest = turns(30);
    rest[0] = { role: 'user', content: 'y'.repeat(600) };
    const out = trimConversationHistory([sys, first, ...rest]);
    expect(out[2].content).toContain(`Q: ${'y'.repeat(500)}…`);
    expect(out[2].content).not.toContain('y'.repeat(501));
  });

  it('over_token_limit_drops_summary', () => {
    const rest = turns(30, 25_000); // last 20 alone = 500,000 chars = 125,000 tokens
    const out = trimConversationHistory([sys, first, ...rest]);
    expect(out).toEqual([sys, first, ...rest.slice(10)]);
  });
});


describe('withCurrentSystemPrompt', () => {
  const history = [
    { role: 'system', content: 'OLD SYSTEM' },
    { role: 'user', content: 'first question (old template)' },
    { role: 'assistant', content: 'answer 1' },
  ];

  it('replaces_the_system_prompt_and_keeps_the_conversation', () => {
    const out = withCurrentSystemPrompt(history, 'NEW SYSTEM');
    expect(out).toEqual([
      { role: 'system', content: 'NEW SYSTEM' },
      { role: 'user', content: 'first question (old template)' },
      { role: 'assistant', content: 'answer 1' },
    ]);
    expect(history[0].content).toBe('OLD SYSTEM'); // input not mutated
  });

  it('same_prompt_returns_the_same_array', () => {
    expect(withCurrentSystemPrompt(history, 'OLD SYSTEM')).toBe(history);
  });

  it('history_without_a_leading_system_message_gets_one', () => {
    const noSystem = [{ role: 'user', content: 'q' }];
    expect(withCurrentSystemPrompt(noSystem, 'SYS')).toEqual([{ role: 'system', content: 'SYS' }, { role: 'user', content: 'q' }]);
  });

  it('empty_history_stays_empty', () => {
    expect(withCurrentSystemPrompt([], 'SYS')).toEqual([]);
  });
});
