/**
 * Compaction for Nostroma's own agent loop.
 *
 * When a chat fills the model's window, the own loop first removes old tool output without a
 * model call (the tool-call/result pair stays in place, only its long text becomes a short
 * placeholder). Then it condenses the older user/assistant turns with one auxiliary model call,
 * keeping the newest messages and every tool-call/result pair together. If the summary request
 * would not fit the window, or the auxiliary call fails, stalls or returns nothing, a short
 * deterministic recap is used instead so the chat always gets room back. `/compact` uses the
 * same path and reports the measured before/after figures. Old tool results become short stubs
 * that keep the tool, path/range, search pattern or command/exit/error detail; identical results
 * keep only their newest copy; two failed or useless summary attempts pause the auxiliary call
 * for a cooldown and use the deterministic recap without sending another request.
 *
 * The module is pure apart from the optional token count, summary state and auxiliary stream.
 */
import { createHash } from 'node:crypto';
import { SUMMARY_LANGUAGE_RULE, withSummaryLanguage } from './context-budget.mjs';
import { countTokens } from './context-fit.mjs';
import { localOutputBudget } from './profile.mjs';

export const TOOL_PRUNE_PLACEHOLDER = '[older tool output removed to make room]';
export const SUMMARY_PREFIX = 'Summary of the earlier conversation:\n';
export const DEFAULT_SUMMARY_TIMEOUT_MS = 30_000;
export const SUMMARY_COOLDOWN_MS = 5 * 60 * 1000;
export const SUMMARY_FAILURE_PAUSE_AT = 2;
const SUMMARY_TEXT_LIMIT = 6000;
/** Room kept for critical constraints (verbatim) and for the deterministic recap. */
export const CRITICAL_CONSTRAINTS_LIMIT = 3000;
export const CRITICAL_CONSTRAINTS_HEADING = 'Critical constraints (verbatim):';
const CRITICAL_CONSTRAINTS_NONE = '(none stated in the earlier messages)';
const FALLBACK_RECAP_LIMIT = 1600;
const SUMMARY_SYSTEM_PROMPT = 'You summarize earlier conversation messages for the assistant. Reply with only a concise summary that keeps decisions, file paths, commands and open tasks. Always keep every critical constraint, prohibition, required value and exact name from the person verbatim, under the heading "Critical constraints (verbatim):". Write it in the language the person used.';
const CRITICAL_CONSTRAINT_PATTERN = /(?<![\p{L}\p{N}_])(?:must(?:\s+not)?|mustn['’]t|never|always|only|do\s+not|don['’]t|should\s+not|shouldn['’]t|cannot|can['’]t|without\s+(?:changing|modifying|touching)|keep|preserve|at\s+least|at\s+most|exactly|nunca|jamás|siempre|solo|sólo|únicamente|no\s+(?:cambies|modifiques|borres|toques|uses|agregues|añadas|elimines|alteres|cambies|modifiquemos|eliminemos|borremos)|sin\s+(?:cambiar|modificar|tocar|romper)|conserva|mantén|mantener|preserva|prohibido|evita|debes|debe(?:n)?|tiene\s+que|no\s+debes|ne\s+pas|ne\s+jamais|jamais|toujours|seulement|uniquement|sans\s+(?:changer|modifier|toucher)|conserve|garde|préserve|ne\s+modifie|ne\s+supprime|niemals|nie|immer|nur|ausschließlich|ohne\s+zu\s+ändern|bewahre|behalte|ändere\s+nicht|muss|darf\s+nicht|não\s+(?:altere|mude|remova|toque|use)|nunca|sempre|apenas|somente|sem\s+alterar|mantenha|preserve|non\s+cambiare|mai|senza\s+cambiare|mantieni|nooit|altijd|alleen|niet\s+wijzigen|behoud|bewaar|никогда|всегда|только|не\s+(?:меняй|трогай|удаляй)|сохрани|никогда\s+не)(?![\p{L}\p{N}_])/iu;

const textOf = content => (typeof content === 'string'
  ? content
  : Array.isArray(content)
    ? content.map(part => (part?.type === 'text' ? String(part.text ?? '') : part?.text ? String(part.text) : '')).join(' ')
    : '');
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function constraintCandidates(text) {
  const pieces = [];
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^(?:[-*•]|\d+[.)])\s+/, '');
    if (!line) continue;
    for (const sentence of line.split(/(?<=[.!?;])\s+/u)) {
      const item = sentence.trim();
      if (item) pieces.push(item);
    }
  }
  return pieces;
}

/**
 * Critical constraints and prohibitions stated by the person earlier, kept verbatim. Only user
 * messages are scanned, in any language, and the newest copy of each exact sentence is kept once.
 * Older constraints win over newer duplicates; the total is bounded by maxChars.
 */
export function criticalConstraints(messages, { maxChars = CRITICAL_CONSTRAINTS_LIMIT } = {}) {
  const limit = Number.isFinite(maxChars) && maxChars > 0 ? Math.trunc(maxChars) : CRITICAL_CONSTRAINTS_LIMIT;
  const found = [];
  const seen = new Set();
  let used = 0;
  for (const message of Array.isArray(messages) ? messages : []) {
    if (message?.role !== 'user') continue;
    for (const piece of constraintCandidates(messageText(message))) {
      if (!CRITICAL_CONSTRAINT_PATTERN.test(piece)) continue;
      const key = piece.toLowerCase().replace(/\s+/g, ' ');
      if (seen.has(key)) continue;
      if (piece.length > limit - used) continue;
      seen.add(key);
      found.push(piece);
      used += piece.length + 1;
      if (used >= limit) return found;
    }
  }
  return found;
}

/** The deterministic verbatim constraints block; always present, with an explicit none line. */
export function criticalConstraintBlock(messages, { maxChars = CRITICAL_CONSTRAINTS_LIMIT } = {}) {
  const items = criticalConstraints(messages, { maxChars });
  const body = items.length
    ? items.map(item => `- ${item}`).join('\n')
    : `- ${CRITICAL_CONSTRAINTS_NONE}`;
  return `${CRITICAL_CONSTRAINTS_HEADING}\n${body}`;
}

/** Put the verbatim constraints block in front of a model summary, bounded to limit characters. */
export function composeSummaryWithConstraints(summary, messages, { limit = SUMMARY_TEXT_LIMIT, maxConstraintChars = CRITICAL_CONSTRAINTS_LIMIT } = {}) {
  const totalLimit = Number.isFinite(limit) && limit > 0 ? Math.trunc(limit) : SUMMARY_TEXT_LIMIT;
  const block = criticalConstraintBlock(messages, { maxChars: maxConstraintChars });
  const raw = String(summary ?? '').trim();
  const room = Math.max(0, totalLimit - block.length - (raw ? 2 : 0));
  const recap = room > 0 ? clip(raw, room) : '';
  return recap ? `${block}\n\n${recap}` : clip(block, totalLimit);
}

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

const SHELL_TOOL_NAMES = new Set(['pwsh', 'bash', 'sh', 'shell', 'powershell', 'terminal']);
const OLD_STUB_PREFIX = '[older ';
const DUPLICATE_STUB_PREFIX = '[duplicate ';
const oneLine = text => String(text ?? '').replace(/\s+/g, ' ').trim();

function parseToolResult(content) {
  const text = String(content ?? '');
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch { return null; }
}

function failureDetail(parsed, rawContent) {
  const lines = Array.isArray(parsed?.failureLines) ? parsed.failureLines : [];
  if (lines.length) return clip(oneLine(lines[0]), 160);
  const source = typeof parsed?.output === 'string' ? parsed.output : String(rawContent ?? '');
  const rows = source.split(/\r?\n/).map(row => row.trim()).filter(Boolean);
  const pick = rows.find(row => /(?:error|fail|assert|expected|actual|cannot|denied|not found|invalid|exception|timed out|unable)/i.test(row)) ?? rows[0] ?? '';
  return clip(oneLine(pick), 160);
}

/** A compact stub that keeps the useful identity of an old tool result. */
export function toolResultStub({ toolName = '', args = {}, rawContent = '' } = {}) {
  const raw = String(rawContent ?? '');
  const chars = raw.length;
  const parsed = parseToolResult(raw);
  const ok = parsed?.ok !== false;
  const exitCode = Number.isInteger(parsed?.exitCode) ? parsed.exitCode : null;
  const path = String(args?.file_path ?? args?.path ?? args?.file ?? '');
  const name = String(toolName ?? '');
  if (name === 'read') {
    const lineRange = Number.isInteger(parsed?.startLine)
      ? ` lines ${parsed.startLine}-${Number.isInteger(parsed.endLine) ? parsed.endLine : parsed.startLine}`
      : '';
    const offset = args?.offset != null || args?.limit != null
      ? ` (offset ${args?.offset ?? 1}${args?.limit != null ? `, limit ${args.limit}` : ''})`
      : '';
    return `[older read output removed: ${path || 'file'}${lineRange || offset}; ${chars} characters]`;
  }
  if (name === 'write' || name === 'edit') {
    const replacements = Number.isInteger(parsed?.replacements)
      ? ` (${parsed.replacements} replacement${parsed.replacements === 1 ? '' : 's'})` : '';
    const failed = ok ? '' : ` failed: ${clip(oneLine(parsed?.error?.message ?? parsed?.message ?? failureDetail(parsed, raw)), 160)}`;
    return `[older ${name} output removed: ${path || 'file'}${replacements}${failed}; ${chars} characters]`;
  }
  if (name === 'glob') {
    const count = Array.isArray(parsed?.matches) ? parsed.matches.length
      : Array.isArray(parsed?.files) ? parsed.files.length
        : Array.isArray(parsed?.entries) ? parsed.entries.length : null;
    return `[older glob output removed: pattern ${args?.pattern ?? '*'}${count != null ? ` (${count} entries)` : ''}; ${chars} characters]`;
  }
  if (name === 'grep') {
    const count = Array.isArray(parsed?.matches) ? parsed.matches.length
      : Array.isArray(parsed?.lines) ? parsed.lines.length : null;
    const where = args?.path ? ` in ${args.path}` : '';
    return `[older grep output removed: /${args?.pattern ?? ''}/${where}${count != null ? ` (${count} matches)` : ''}; ${chars} characters]`;
  }
  if (name === 'web_search' || name === 'web_fetch') {
    const target = clip(oneLine(args?.query ?? args?.url ?? ''), 100);
    return `[older ${name} output removed: ${target}; ${chars} characters]`;
  }
  if (SHELL_TOOL_NAMES.has(name) || typeof args?.command === 'string') {
    const command = clip(oneLine(args?.command ?? name), 140);
    const failed = !ok || (exitCode != null && exitCode !== 0) || parsed?.timedOut === true || parsed?.error != null;
    if (failed) {
      const code = exitCode != null ? `exit ${exitCode}`
        : parsed?.timedOut ? 'timeout'
          : parsed?.error?.code ?? parsed?.error ?? 'error';
      const detail = parsed?.timedOut ? 'timed out'
        : parsed?.error?.message ?? failureDetail(parsed, raw);
      return `[older shell output removed: \`${command}\` ${code}${detail ? ` — ${failureDetail(parsed, detail)}` : ''}; ${chars} characters]`;
    }
    return `[older shell output removed: \`${command}\` exit ${exitCode ?? 0}; ${chars} characters]`;
  }
  if (!ok) {
    const detail = parsed?.error?.message ?? parsed?.message ?? failureDetail(parsed, raw);
    return `[older ${name || 'tool'} error output removed: ${clip(oneLine(detail), 180)}; ${chars} characters]`;
  }
  const target = clip(oneLine(path || args?.pattern || args?.query || ''), 100);
  return `[older ${name || 'tool'} output removed${target ? `: ${target}` : ''}; ${chars} characters]`;
}

function toolCallsById(body) {
  const map = new Map();
  for (const message of body) {
    if (message?.role !== 'assistant' || !Array.isArray(message.tool_calls)) continue;
    for (const call of message.tool_calls) {
      if (!call?.id) continue;
      let args = {};
      try { args = JSON.parse(String(call.function?.arguments ?? '{}')) || {}; } catch { args = {}; }
      map.set(call.id, { name: String(call.function?.name ?? ''), args });
    }
  }
  return map;
}

/** A short, deterministic recap when no auxiliary summary can be had, with constraints verbatim first. */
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
    } else if (message.role === 'tool') {
      const isStub = text === TOOL_PRUNE_PLACEHOLDER || text.startsWith(OLD_STUB_PREFIX) || text.startsWith(DUPLICATE_STUB_PREFIX);
      line = isStub ? `Tool result: ${text}` : `Tool result omitted: ${messageText(message).length} characters`;
    } else continue;
    if (used + line.length > FALLBACK_RECAP_LIMIT) { lines.push('… older messages omitted'); break; }
    lines.push(line);
    used += line.length + 1;
  }
  const block = criticalConstraintBlock(messages);
  return `${block}\n\nEarlier conversation summary (automatic fallback):\n${lines.join('\n') || '(no text)'}`;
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
  summaryState = null, cooldownMs = SUMMARY_COOLDOWN_MS, now = Date.now(),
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
  const callsById = toolCallsById(body);
  // Identical tool outputs keep their newest copy; earlier copies become a short duplicate stub.
  const contentIndexes = new Map();
  body.forEach((message, index) => {
    if (message?.role !== 'tool') return;
    const text = messageText(message);
    if (!text || text === TOOL_PRUNE_PLACEHOLDER || text.startsWith(OLD_STUB_PREFIX) || text.startsWith(DUPLICATE_STUB_PREFIX)) return;
    if (!contentIndexes.has(text)) contentIndexes.set(text, []);
    contentIndexes.get(text).push(index);
  });
  const duplicateContent = new Map();
  const keepIndexes = new Set();
  for (const [text, indexes] of contentIndexes) {
    if (indexes.length < 2) continue;
    keepIndexes.add(indexes[indexes.length - 1]);
    for (let i = 0; i < indexes.length - 1; i++) {
      const index = indexes[i];
      if (index >= protectFrom) continue;
      duplicateContent.set(index, `[duplicate of a newer identical tool result; ${text.length} characters removed]`);
    }
  }
  let pruned = 0;
  const prunedBody = body.map((message, index) => {
    if (message?.role !== 'tool') return message;
    const raw = messageText(message);
    if (duplicateContent.has(index)) {
      pruned += 1;
      return { ...message, content: duplicateContent.get(index) };
    }
    if (index >= protectFrom || keepIndexes.has(index)) return message;
    if (raw === TOOL_PRUNE_PLACEHOLDER || raw.startsWith(OLD_STUB_PREFIX)) return message;
    const info = callsById.get(message.tool_call_id) ?? {};
    pruned += 1;
    return { ...message, content: toolResultStub({ toolName: info.name, args: info.args, rawContent: raw }) };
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
    const health = summaryState && typeof summaryState === 'object'
      ? summaryState : { failures: 0, pauseUntil: 0 };
    const currentNow = Number.isFinite(now) ? now : Date.now();
    const cooldown = Number.isFinite(cooldownMs) && cooldownMs > 0 ? cooldownMs : SUMMARY_COOLDOWN_MS;
    if (Number(health.pauseUntil) > 0 && currentNow >= Number(health.pauseUntil)) {
      health.pauseUntil = 0;
      health.failures = 0;
    }
    let summary = null;
    let fallback = false;
    if (estimated <= budget && !(Number(health.pauseUntil) > currentNow) && health.inFlight !== true) {
      health.inFlight = true;
      let rawSummary = null;
      try {
        rawSummary = await callSummary({ target, messages: request, stream, signal, timeoutMs: summaryTimeoutMs });
      } finally {
        health.inFlight = false;
      }
      let failedAttempt = false;
      if (!rawSummary) failedAttempt = true;
      else {
        const draft = clip(rawSummary, SUMMARY_TEXT_LIMIT);
        const prefixChars = prefix.reduce((sum, message) => sum + messageText(message).length, 0);
        // A summary that is almost as long as the old prefix on a real transcript is useless.
        if (prefixChars >= 2_000 && draft.length >= prefixChars * 0.8) failedAttempt = true;
        else summary = draft;
      }
      if (failedAttempt) {
        summary = null;
        health.failures = (Number(health.failures) || 0) + 1;
        if (health.failures >= SUMMARY_FAILURE_PAUSE_AT) health.pauseUntil = currentNow + cooldown;
      } else {
        health.failures = 0;
        health.pauseUntil = 0;
      }
    }
    if (!summary) {
      summary = deterministicSummary(prefix);
      fallback = true;
    } else {
      summary = composeSummaryWithConstraints(summary, prefix);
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
