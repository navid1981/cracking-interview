// Keeps the live-interview conversation sent to the AI under the token budget.

export type ChatMessage = { role: string; content: string };

export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

export const MAX_HISTORY_TOKENS = 100_000;
export const KEEP_RECENT_MESSAGES = 20; // last 10 Q&A pairs kept in full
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
  if (history[trimStart]?.role === 'user') {
    preserved.push(history[trimStart]);
    trimStart++;
  }

  const rest = history.slice(trimStart);

  if (totalTokens <= MAX_HISTORY_TOKENS && rest.length <= KEEP_RECENT_MESSAGES) return history;
  if (rest.length <= KEEP_RECENT_MESSAGES) return history;

  const oldMessages = rest.slice(0, rest.length - KEEP_RECENT_MESSAGES);
  const recentMessages = rest.slice(rest.length - KEEP_RECENT_MESSAGES);

  const summaryText = oldMessages
    .map(m => {
      const prefix = m.role === 'user' ? 'Q' : 'A';
      const truncated = m.content.length > SUMMARY_CHAR_LIMIT
        ? m.content.substring(0, SUMMARY_CHAR_LIMIT) + '…'
        : m.content;
      return `${prefix}: ${truncated}`;
    })
    .join('\n');

  const summaryMsg = {
    role: 'system' as const,
    content: `Previous conversation summary (earlier exchanges):\n${summaryText}`,
  };

  let result = [...preserved, summaryMsg, ...recentMessages];

  // Safety: if still over token limit, progressively drop oldest summaries
  let resultTokens = result.reduce((sum, msg) => sum + estimateTokens(msg.content), 0);
  while (resultTokens > MAX_HISTORY_TOKENS && result.length > KEEP_RECENT_MESSAGES + preserved.length) {
    const dropIdx = preserved.length;
    result.splice(dropIdx, 1);
    resultTokens = result.reduce((sum, msg) => sum + estimateTokens(msg.content), 0);
  }

  return result;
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
