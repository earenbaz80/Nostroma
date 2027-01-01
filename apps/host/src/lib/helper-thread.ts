import type { ChatMessage, SessionAgent } from './types';

/**
 * Where each helper's row belongs in the thread: after the assistant reply it
 * worked under. A helper starts while its parent reply is open, so the row goes
 * after the last assistant message whose time is not later than the helper's
 * start. A helper with no start time (an older saved row) goes under the last
 * reply. Returns one list per message, in the same order as `messages`.
 */
export function helpersByMessage(agents: SessionAgent[] | undefined, messages: ChatMessage[]): SessionAgent[][] {
  const rows: SessionAgent[][] = messages.map(() => []);
  if (!messages.length || !agents?.length) return rows;
  let lastReply = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'assistant') { lastReply = i; break; }
  }
  for (const agent of agents) {
    const started = agent.startedAt ?? agent.updatedAt ?? 0;
    let at = -1;
    if (started > 0) {
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        if (messages[i].role !== 'assistant') continue;
        if (Date.parse(messages[i].at) <= started) { at = i; break; }
      }
    }
    if (at < 0) at = lastReply >= 0 ? lastReply : messages.length - 1;
    rows[at].push(agent);
  }
  return rows;
}
