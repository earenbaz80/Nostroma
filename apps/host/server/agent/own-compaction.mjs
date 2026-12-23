/**
 * Compaction for Nostroma's own agent loop.
 *
 * When a chat fills the model's window, the own loop first removes old tool output without a
 * model call (the tool-call/result pair stays in place, only its long text becomes a short
 * placeholder). Then it condenses the older user/assistant turns with one auxiliary model call,
 * keeping the newest messages and every tool-call/result pair together. If the summary request
 * would not fit the window, or the auxiliary call fails, stalls or returns nothing, a short
 * deterministic recap is used instead so the chat always gets room back. `/compact` uses the
 * same path and reports the measured before/after figures.
 *
 * The module is pure apart from the optional token count and the auxiliary stream call.
 */
import { createHash } from 'node:crypto';
import { SUMMARY_LANGUAGE_RULE, withSummaryLanguage } from './context-budget.mjs';
import { countTokens } from './context-fit.mjs';
import { localOutputBudget } from './profile.mjs';

export const TOOL_PRUNE_PLACEHOLDER = '[older tool output removed to make room]';
export const SUMMARY_PREFIX = 'Summary of the earlier conversation:\n';
export const DEFAULT_SUMMARY_TIMEOUT_MS = 30_000;
const SUMMARY_TEXT_LIMIT = 6000;
const SUMMARY_SYSTEM_PROMPT = 'You summarize earlier conversation messages for the assistant. Reply with only a concise summary that keeps decisions, file paths, commands and open tasks. Write it in the language the person used.';

const textOf = content => (typeof content === 'string'
  ? content
  : Array.isArray(content)
    ? content.map(part => (part?.type === 'text' ? String(part.text ?? '') : part?.text ? String(part.text) : '')).join(' ')
    : '');
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Plain text of one message content (strings or text parts). */
export function messageText(message) {
  return textOf(message?.content);
}

/** A stable marker for the last summarized history message, used to find it again next turn. */
export function markerOf(message) {
  if (!message || typeof message !== 'object') return null;
  const content = typeof message.content === 'string' ? message.content : JSON.stringify(message.content ?? '');
  return createHash('sha256').update(`${message.role ?? ''}\0${content}`).digest('hex');
}

/** The one assistant message that stands in for the summarized older messages. */
export function summaryMessage(summary) {
  return { role: 'assistant', content: `${SUMMARY_PREFIX}${summary}` };
}

/** Rough own-message token estimate (about 4 characters per token plus framing). */
export function estimateOwnTokens(messages) {
  let total = 4;
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || typeof message !== 'object') continue;
    total += 4 + Math.ceil(messageText(message).length / 4);
    if (Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        total += 4 + Math.ceil(String(call?.function?.name ?? '').length / 4)
          + Math.ceil(String(call?.function?.arguments ?? '').length / 4);
      }
    }
  }
  return Math.max(1, Math.ceil(total));
}

/** Text sent to the summarizer for the older messages, with long blocks clipped. */
export function transcriptForSummary(messages) {
  return (Array.isArray(messages) ? messages : [])
    .filter(message => message && message.role !== 'system')
    .map(message => {
      const text = clip(messageText(message).trim(), 8000);
      if (message.role === 'user') return `Person: ${text}`;
      if (message.role === 'assistant') {
        const called = Array.isArray(message.tool_calls) && message.tool_calls.length
          ? ` [called ${message.tool_calls.map(call => call?.function?.name).filter(Boolean).join(', ')}]`
          : '';
        return `Assistant: ${text}${called}`;
      }
      if (message.role === 'tool') return `Tool result: ${text}`;
      return '';
    })
    .filter(Boolean)
    .join('\n\n');
}

/** A short, deterministic recap when no auxiliary summary can be had. */
export function deterministicSummary(messages) {
  const lines = [];
  let used = 0;
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || message.role === 'system') continue;
    const text = clip(messageText(message).replace(/\s+/g, ' ').trim(), 240);
    let line;
    if (message.role === 'user') line = `Person: ${text || '(no text)'}`;
    else if (message.role === 'assistant') {
      const called = Array.isArray(message.tool_calls) && message.tool_calls.length
        ? `called ${message.tool_calls.map(call => call?.function?.name).filter(Boolean).join(', ')}`
        : '';
      line = `Assistant: ${text}${text && called ? ' · ' : ''}${called}`;
    } else if (message.role === 'tool') line = `Tool result omitted: ${messageText(message).length} characters`;
    else continue;
    if (used + line.length > 1600) { lines.push('… older messages omitted'); break; }
    lines.push(line);
    used += line.length + 1;
  }
  return `Earlier conversation summary (automatic fallback):\n${lines.join('\n') || '(no text)'}`;
}

/** Replace the auxiliary call with a bounded wait; returns null on error, empty reply, timeout or Stop. */
async function callSummary({ target, messages, stream, signal, timeoutMs }) {
  if (typeof stream !== 'function') return null;
  const controller = new AbortController();
  let timer = null;
  let onAbort = null;
  const timed = new Promise(resolve => {
    timer = setTimeout(() => { controller.abort(); resolve('timeout'); }, Math.max(1, Number(timeoutMs) || DEFAULT_SUMMARY_TIMEOUT_MS));
    timer.unref?.();
  });
  const stopped = signal ? new Promise(resolve => {
    if (signal.aborted) { controller.abort(); resolve('aborted'); return; }
    onAbort = () => { controller.abort(); resolve('aborted'); };
    signal.addEventListener('abort', onAbort, { once: true });
  }) : null;
  const call = Promise.resolve()
    .then(() => stream({ target, messages, signal: controller.signal, thinking: 'Off' }))
    .then(reply => ({ reply }), () => ({ reply: null }));
  try {
    const won = await Promise.race(stopped ? [call, timed, stopped] : [call, timed]);
    if (won === 'timeout' || won === 'aborted') return null;
    const content = typeof won?.reply?.content === 'string' ? won.reply.content.trim() : '';
    return content || null;
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}

/** The fit budget for a summary request on this window (keeps the reply's room and framing space). */
export function summaryFitBudget(window) {
  if (!(Number(window) > 0)) return Infinity;
  return Math.max(512, window - localOutputBudget(window) - 1024);
}

/**
 * Compact an own OpenAI-format conversation.
 *
 * @returns {Promise<{changed:boolean, messages:object[], summary:string|null, fallback:boolean, pruned:number, summarized:boolean, marker:string|null, covered:number, before:number, after:number}>}
 */
export async function compactOwnMessages({
  messages = [], target = null, window = 0, stream = null, signal = null,
  summaryTimeoutMs = DEFAULT_SUMMARY_TIMEOUT_MS, count = null,
} = {}) {
  const list = Array.isArray(messages) ? messages : [];
  if (!list.length) {
    return { changed: false, messages: list, summary: null, fallback: false, pruned: 0, summarized: false, marker: null, covered: 0, before: 0, after: 0 };
  }
  const hasSystem = list[0]?.role === 'system';
  const system = hasSystem ? list[0] : null;
  const body = hasSystem ? list.slice(1) : list;
  let lastUser = -1;
  for (let i = body.length - 1; i >= 0; i--) {
    if (body[i]?.role === 'user') { lastUser = i; break; }
  }
  // Older turns are everything before the newest user message. Within the tail (or a single
  // user turn) the newest assistant tool-call/result group is protected whole; older tool
  // results lose their long text first, without a model call.
  const tailStart = lastUser > 0 ? lastUser : 0;
  let newestCall = -1;
  for (let i = body.length - 1; i >= 0; i--) {
    if (body[i]?.role === 'assistant' && Array.isArray(body[i].tool_calls) && body[i].tool_calls.length) {
      newestCall = i;
      break;
    }
  }
  const protectFrom = Math.max(tailStart, newestCall >= 0 ? newestCall : 0);
  let pruned = 0;
  const prunedBody = body.map((message, index) => {
    if (message?.role === 'tool' && index < protectFrom && messageText(message) !== TOOL_PRUNE_PLACEHOLDER) {
      pruned += 1;
      return { ...message, content: TOOL_PRUNE_PLACEHOLDER };
    }
    return message;
  });
  const before = estimateOwnTokens(list);

  if (tailStart > 0) {
    const originalPrefix = body.slice(0, tailStart);
    const prefix = prunedBody.slice(0, tailStart);
    const tail = prunedBody.slice(tailStart);
    const hasOlder = prefix.some(message => !(message?.role === 'assistant' && messageText(message).startsWith(SUMMARY_PREFIX)));
    if (!hasOlder) {
      if (pruned > 0) {
        const next = [...(system ? [system] : []), ...prunedBody];
        return {
          changed: true, messages: next, summary: null, fallback: false, pruned, summarized: false,
          marker: null, covered: 0, before, after: estimateOwnTokens(next),
        };
      }
      return { changed: false, messages: list, summary: null, fallback: false, pruned: 0, summarized: false, marker: null, covered: 0, before, after: before };
    }
    const transcript = transcriptForSummary(prefix);
    const request = withSummaryLanguage([
      { role: 'system', content: SUMMARY_SYSTEM_PROMPT },
      { role: 'user', content: `Summarize this earlier conversation:\n\n${transcript}` },
    ]);
    let estimated = estimateOwnTokens(request);
    if (typeof count === 'function') {
      const exact = await Promise.resolve()
        .then(() => count({ text: transcript }))
        .catch(() => null);
      if (Number.isFinite(exact) && exact >= 0) estimated = exact + 256;
    }
    const budget = summaryFitBudget(window);
    let summary = null;
    let fallback = false;
    if (estimated <= budget) {
      summary = await callSummary({ target, messages: request, stream, signal, timeoutMs: summaryTimeoutMs });
    }
    if (!summary) {
      summary = deterministicSummary(prefix);
      fallback = true;
    }
    summary = clip(summary, SUMMARY_TEXT_LIMIT);
    const next = [...(system ? [system] : []), summaryMessage(summary), ...tail];
    return {
      changed: true, messages: next, summary, fallback, pruned, summarized: true,
      marker: markerOf(originalPrefix[originalPrefix.length - 1]), covered: tailStart,
      before, after: estimateOwnTokens(next),
    };
  }

  if (pruned > 0) {
    const next = [...(system ? [system] : []), ...prunedBody];
    return {
      changed: true, messages: next, summary: null, fallback: false, pruned, summarized: false,
      marker: null, covered: 0, before, after: estimateOwnTokens(next),
    };
  }
  return { changed: false, messages: list, summary: null, fallback: false, pruned: 0, summarized: false, marker: null, covered: 0, before, after: before };
}

/** Replace the summarized prefix in a new host history with its summary, keeping later messages. */
export function applyCompactionState(history, state) {
  const list = Array.isArray(history) ? history : [];
  if (!state?.summary || !state.marker) return list;
  let at = -1;
  for (let i = list.length - 1; i >= 0; i--) {
    if (markerOf(list[i]) === state.marker) { at = i; break; }
  }
  if (at < 0) return list;
  return [summaryMessage(state.summary), ...list.slice(at + 1)];
}

/** Measured size of a history (engine count for a local route, estimate otherwise or on count failure). */
export async function measureOwnTranscript({ target = null, messages = [], count = countTokens } = {}) {
  const list = Array.isArray(messages) ? messages : [];
  if (!list.length) return 0;
  const text = list.map(message => messageText(message)).filter(Boolean).join('\n');
  if (target?.kind === 'local' && Number(target.contextMax) > 0 && typeof count === 'function') {
    const exact = await Promise.resolve()
      .then(() => count({ baseUrl: target.baseUrl, key: target.apiKey ?? '', model: target.modelId ?? '', text }))
      .catch(() => null);
    if (Number.isFinite(exact) && exact >= 0) return Math.max(1, Math.round(exact));
  }
  return estimateOwnTokens(list);
}

/** The summary request carries the shared language rule (kept here for callers that inspect it). */
export { SUMMARY_LANGUAGE_RULE };
