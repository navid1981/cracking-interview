// Keeps the live-interview conversation sent to the AI under the token budget.

export type ChatMessage = { role: string; content: string };

export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

export const MAX_HISTORY_TOKENS = 100_000;
export const KEEP_RECENT_MESSAGES = 40; // 20 complete Q&A pairs
export const SUMMARY_CHAR_LIMIT = 500;  // chars kept per old message in summary

export const trimConversationHistory = (history: Array<{role: string; content: string}>): Array<{role: string; content: string}> => {
  const totalTokens = history.reduce((sum, msg) => sum + estimateTokens(msg.content), 0);

  // Preserve: system prompt (index 0) + first user template message (index 1)
  const preserved: Array<{role: string; content: string}> = [];
  let trimStart = 0;
  if (history[0]?.role === 'system') {
    preserved.push(history[0]);
    trimStart = 1;
  }
  // A first user message followed by an answer is a real turn, not a separate template.
  if (history[trimStart]?.role === 'user' && history[trimStart + 1]?.role !== 'assistant') {
    preserved.push(history[trimStart]);
    trimStart++;
  }

  const rest = history.slice(trimStart);

  if (totalTokens <= MAX_HISTORY_TOKENS && rest.length <= KEEP_RECENT_MESSAGES) return history;
  let keep = Math.min(KEEP_RECENT_MESSAGES, rest.length);
  let budget = preserved.reduce((sum, m) => sum + estimateTokens(m.content), 0);
  const recent = rest.slice(-keep);
  budget += recent.reduce((sum, m) => sum + estimateTokens(m.content), 0);
  while (budget > MAX_HISTORY_TOKENS && keep > 2) {
    const removed = recent.splice(0, recent[0].role === 'system' ? 1 : 2);
    for (const m of removed) budget -= estimateTokens(m.content);
    keep -= removed.length;
  }

  const oldMessages = rest.slice(0, rest.length - keep);
  const recentMessages = recent;
  if (!oldMessages.length) return history;

  const summaryText = oldMessages
    .map(m => {
      if (m.role === 'system') return m.content.split('\n').slice(1).join('\n');
      const prefix = m.role === 'user' ? 'Q' : 'A';
      const truncated = m.content.length > SUMMARY_CHAR_LIMIT
        ? m.content.substring(0, SUMMARY_CHAR_LIMIT) + '…'
        : m.content;
      return `${prefix}: ${truncated}`;
    })
    .join('\n').slice(-20_000);

  const summaryMsg = {
    role: 'system' as const,
    content: `Previous conversation summary (earlier exchanges):\n${summaryText}`,
  };

  return budget + estimateTokens(summaryMsg.content) <= MAX_HISTORY_TOKENS
    ? [...preserved, summaryMsg, ...recentMessages] : [...preserved, ...recentMessages];
};

/**
 * Live Audio follow-ups resend the whole conversation, which starts with the prompt's system message
 * from the first question. Replace it with the currently selected prompt's system message so a prompt
 * change applies to the next answer while the earlier questions and answers are kept.
 */
export function withCurrentSystemPrompt(history: ChatMessage[], systemPrompt: string): ChatMessage[] {
  if (history.length === 0) return history;
  if (history[0].role === 'system') {
    if (history[0].content === systemPrompt) return history;
    return [{ role: 'system', content: systemPrompt }, ...history.slice(1)];
  }
  return [{ role: 'system', content: systemPrompt }, ...history];
}
