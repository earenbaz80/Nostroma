import { api } from './client';
import { readAsk, type AgentAnswer, type AgentAsk } from './agent-ask';
import { addToQuotes, type Quote } from './quotes';
import { questionAsked } from './attention';

/** The parts of the store these actions read and write. */
export interface ConversationHost {
  parked: Record<string, string[]>;
  quotes: Record<string, Quote[]>;
  agentAsks: Record<string, AgentAsk[]>;
  approvalNotify: boolean;
}

export type ConversationSet = (update: Partial<ConversationHost> | ((s: ConversationHost) => Partial<ConversationHost>)) => void;

export interface ConversationDeps {
  get: () => ConversationHost;
  set: ConversationSet;
  loopRunning: (sessionId: string) => boolean;
}

export function createConversationAids({ get, set, loopRunning }: ConversationDeps) {
  /** A message sent while an answer is being written waits here; the chat sends it when the answer is done (it is also where Interrupt leaves it). */
  function parkMessage(sessionId: string, text: string) {
    const clean = text.trim();
    if (!clean) return;
    set({ parked: { ...get().parked, [sessionId]: [...(get().parked[sessionId] ?? []), clean] } });
  }

  function setAsks(sessionId: string, list: AgentAsk[]) {
    const next = { ...get().agentAsks };
    if (list.length) next[sessionId] = list; else delete next[sessionId];
    set({ agentAsks: next });
  }

  /** The agent asked the person something (a frame of the host), or the question ended without an answer. */
  function addAgentAsk(sessionId: string, frame: { callId?: unknown; questions?: unknown }) {
    const ask = readAsk(frame);
    // A /loop runs without anyone there: the question is skipped at once, so the loop never waits for an answer.
    if (ask && loopRunning(sessionId)) { void answerAgentAsk(sessionId, ask.callId, null).catch((e) => console.warn('loop · cannot skip the agent question:', e instanceof Error ? e.message : e)); return; }
    if (!ask) return;
    const known = (get().agentAsks[sessionId] ?? []).some(a => a.callId === ask.callId);
    setAsks(sessionId, [...(get().agentAsks[sessionId] ?? []).filter(a => a.callId !== ask.callId), ask]);
    // #5617: a question waits for the person like an approval does: the same opt-in notification, once per question
    if (!known) void questionAsked(get().approvalNotify);
  }

  function removeAgentAsk(sessionId: string, callId?: string) {
    const rest = callId === undefined ? [] : (get().agentAsks[sessionId] ?? []).filter(a => a.callId !== callId);
    if ((get().agentAsks[sessionId]?.length ?? 0) !== rest.length) setAsks(sessionId, rest);
  }

  /** Sends the person's answer to the agent, or a skip (answers null). A refusal comes back as an error for the card to say in words. */
  async function answerAgentAsk(sessionId: string, callId: string, answers: AgentAnswer[] | null) {
    await api.post('/api/chat/answer', { sessionId, callId, ...(answers ? { answers } : { skip: true }) });
    removeAgentAsk(sessionId, callId);
  }

  /** Puts a turn or a selected passage above the message box. */
  function addQuote(sessionId: string, text: string, messageId: string, role: 'user' | 'assistant') {
    const list = get().quotes[sessionId] ?? [];
    const next = addToQuotes(list, { text, messageId, role });
    if (next.length !== list.length) set({ quotes: { ...get().quotes, [sessionId]: next } });
  }

  function removeQuote(sessionId: string, id: string) {
    const rest = (get().quotes[sessionId] ?? []).filter(q => q.id !== id);
    const next = { ...get().quotes };
    if (rest.length) next[sessionId] = rest; else delete next[sessionId];
    set({ quotes: next });
  }

  function clearQuotes(sessionId: string) {
    if (!get().quotes[sessionId]) return;
    const next = { ...get().quotes };
    delete next[sessionId];
    set({ quotes: next });
  }

  /** The first parked message of a chat, taken out of the list (to send it, or to give it back to the box). */
  function takeParked(sessionId: string, index = 0): string | undefined {
    const list = get().parked[sessionId] ?? [];
    if (index < 0 || index >= list.length) return undefined;
    const rest = list.filter((_, i) => i !== index);
    const next = { ...get().parked };
    if (rest.length) next[sessionId] = rest; else delete next[sessionId];
    set({ parked: next });
    return list[index];
  }

  return { parkMessage, addAgentAsk, removeAgentAsk, answerAgentAsk, addQuote, removeQuote, clearQuotes, takeParked };
}
