/**
 * Small, independent helpers for the own agent loop: promises, text and card shaping,
 * gate errors, group reporting, usage accounting, bounded parallel pools and the done frame.
 * Nothing here depends on runtime state or the model client, so it can be tested and read alone.
 */
import { TOOL_GROUPS } from './tools-catalog.mjs';
import { redact } from './redact.mjs';
import { walkRepoFiles } from './own-repo.mjs';
import { measureOwnUsage } from './own-fit.mjs';
import { costUsdFor } from './own-observability.mjs';
import { PLAN_REFUSAL, WEB_REFUSAL } from './gate-policy.mjs';

/** Names of enabled Settings -> Tools groups the own loop does not run yet. */
const SUPPORTED_GROUPS = new Set(['files', 'find', 'shell', 'fetch', 'search', 'todo', 'questions', 'present', 'skills', 'helpers', 'goals', 'jobs']);
export const NO_ANSWER_TEXT = 'No one could answer this request, so nothing ran.';

/** Marks a loop-injected user note; JSON.stringify ignores symbol keys, so APIs never see it. */
const SYNTHETIC_USER = Symbol.for('nostroma.own.syntheticUser');
export const syntheticUser = content => ({ role: 'user', content, [SYNTHETIC_USER]: true });
export const isSyntheticUser = message => message?.[SYNTHETIC_USER] === true;

// Explicit read-only wording, including a list such as "edit, write, or delete any file".
const READ_ONLY_REQUEST = /\bread[- ]only\b|\breview only\b|\bonly\s+(?:read|inspect|review|analy[sz]e|explain|report)\b|\b(?:do not|don't|never)\s+(?:edit|modify|change|write|delete|touch|create)\s+(?:anything|any\s+file|any\s+files|a\s+file|the\s+files?|any\s+code)\b|\b(?:do not|don't|never)\s+(?:edit|modify|change|write|delete|touch|create)\b[^.!?\n]{0,60}\b(?:or|nor)\b[^.!?\n]{0,40}\b(?:edit|modify|change|write|delete|touch|create)\b|\bwithout\s+(?:editing|modifying|changing|writing|deleting|touching|creating)\s+(?:anything|any\s+file|a\s+file)\b|\bsolo\s+(?:lectura|leer|mirar|revisar|inspeccionar|analizar|explicar)\b|\bsin\s+(?:editar|modificar|cambiar|escribir|borrar|tocar|crear)\s+(?:nada|ning[uú]n\s+archivo)\b|\bno\s+(?:edites|modifiques|cambies|escribas|borres|toques|crees)\s+(?:nada|ning[uú]n\s+archivo)\b/i;
const EDIT_REQUEST = /\b(?:fix|repair|solve|resolve|patch|edit|change|modify|implement|add|remove|delete|update|refactor|write|create)\b|\bmake\b[^.!?\n]{0,40}\b(?:pass|work|green)\b|\b(?:arregl[aá]|correg[ií]|solucion[aá]|resolv[eé]|parche[aá]|edit[aá]|cambi[aá]|modific[aá]|implement[aá]|agreg[aá]|a[nñ]ad[ií]|quit[aá]|elimin[aá]|actualiz[aá]|refactoriz[aá]|escrib[ií]|cre[aá]|hac[eé]\s+que\b)/i;
const messageText = message => (typeof message?.content === 'string'
  ? message.content
  : Array.isArray(message?.content)
    ? message.content.map(part => (typeof part?.text === 'string' ? part.text : '')).join(' ')
    : '');

/** True when the newest real user message asks for an edit and does not ask to stay read-only. */
export function shouldSteerLocalEdits(messages = []) {
  const list = Array.isArray(messages) ? messages : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const message = list[i];
    if (message?.role !== 'user' || isSyntheticUser(message)) continue;
    const text = messageText(message);
    if (text.startsWith('Pinned user constraints')) continue;
    return EDIT_REQUEST.test(text) && !READ_ONLY_REQUEST.test(text);
  }
  return false;
}

const CARD_RESULT_LIMIT = 4000;

export const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

export const clipText = (value, max) => {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

export const parseObject = text => {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
};

/** Short list of workspace files for a local model, or empty when the folder cannot be read. */
export function workspaceFileList(workspace) {
  if (!workspace) return '';
  try {
    const found = walkRepoFiles(workspace, workspace, { maxEntries: 400 });
    const files = found.files.slice(0, 20).map(file => file.rel);
    if (!files.length) return '';
    const more = found.files.length > files.length || found.truncated ? ', and more' : '';
    return `${files.join(', ')}${more}`;
  } catch { return ''; }
}

/** Short list of workspace files for a local call that left out its file_path. */
export function workspaceFileHint(workspace, message) {
  const text = String(message ?? '');
  if (!workspace || !/file_path/.test(text)) return '';
  const list = workspaceFileList(workspace);
  return list ? `Files in this folder: ${list}. Call the tool again with one of these paths.` : '';
}

/** Text for one tool card: a tool error's own sentence, or a command's output, else the JSON result. */
export function toolCardText(raw) {
  const parsed = parseObject(raw);
  const failed = parsed?.ok === false;
  const text = failed
    ? (typeof parsed?.error?.message === 'string' && parsed.error.message ? parsed.error.message : raw)
    : parsed?.steered && typeof parsed.message === 'string' && parsed.message
      ? parsed.message
      : typeof parsed?.output === 'string' && parsed.output.length ? parsed.output : raw;
  return { failed, text: clipText(text, CARD_RESULT_LIMIT) };
}

/** Redact every string in a display value; execution arguments stay untouched. */
function redactValue(value, secrets) {
  if (typeof value === 'string') return redact(value, secrets);
  if (Array.isArray(value)) return value.map(item => redactValue(item, secrets));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactValue(item, secrets)]));
  }
  return value;
}

/** A card only shows redacted arguments and redacted words; secrets never reach the page. */
export function redactCard(card, secrets) {
  const out = { ...card };
  if (out.args && typeof out.args === 'object') out.args = redactValue(out.args, secrets);
  for (const key of ['preview', 'effect', 'target', 'ask', 'result']) {
    if (typeof out[key] === 'string') out[key] = redact(out[key], secrets);
  }
  if (out.proposal && typeof out.proposal === 'object') out.proposal = redactValue(out.proposal, secrets);
  return out;
}

export const gateErrorJson = (message, code) => JSON.stringify({ ok: false, error: { code, message } });
export const gateErrorCode = (reason, secret = false) => (secret ? 'secret_blocked' : reason === PLAN_REFUSAL ? 'plan-refused' : reason === NO_ANSWER_TEXT ? 'no-answerer' : reason === WEB_REFUSAL ? 'web-refused' : 'tool-denied');

/** Names of enabled Settings -> Tools groups the own loop does not run yet. */
export function unportedGroupNames(view) {
  if (!view || typeof view !== 'object') return [];
  const off = view.off instanceof Set ? view.off : new Set(Array.isArray(view.off) ? view.off : []);
  return TOOL_GROUPS.filter(group => !SUPPORTED_GROUPS.has(group.id) && !off.has(group.id)).map(group => group.name);
}

/** Add one measured usage report to the turn and return it (null when there is no usable figure). */
export function addUsage(turn, usage) {
  const measured = measureOwnUsage(usage);
  if (!measured) return null;
  turn.usageSeen = true;
  if (measured.prompt != null) turn.tokensIn = (turn.tokensIn ?? 0) + measured.prompt;
  if (measured.completion != null) turn.tokensOut = (turn.tokensOut ?? 0) + measured.completion;
  if (measured.prompt != null && measured.cacheRead != null) {
    turn.cachedTokens = (turn.cachedTokens ?? 0) + (measured.cached ?? 0);
    turn.cacheReadTokens = (turn.cacheReadTokens ?? 0) + measured.cacheRead;
    turn.cacheWriteTokens = (turn.cacheWriteTokens ?? 0) + (measured.cacheWrite ?? 0);
    turn.cachePromptTokens = (turn.cachePromptTokens ?? 0) + measured.prompt;
    turn.cacheHitRate = turn.cachePromptTokens > 0
      ? Number((turn.cachedTokens / turn.cachePromptTokens).toFixed(4))
      : null;
  }
  turn.contextTokens = measured.context;
  return measured;
}

export async function runPool(items, limit, worker) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = cursor++;
      if (index >= items.length) return;
      await worker(items[index]);
    }
  });
  await Promise.all(runners);
}

/** Clean host history: user and assistant text only, bounded. */
export function cleanHistory(history) {
  return (Array.isArray(history) ? history : [])
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-12)
    .map(m => ({ role: m.role, content: m.content.length > 8000 ? `${m.content.slice(0, 7999)}…` : m.content }));
}

/** Build the terminal `done` frame from measured turn usage. */
export function buildDoneFrame(turn, target, prices, { cancelled = false, finishReason = 'stop', durationMs = 0, cut = null } = {}) {
  const promptTokens = turn.usageSeen ? turn.tokensIn : null;
  const completionTokens = turn.usageSeen ? turn.tokensOut : null;
  const total = turn.usageSeen ? turn.contextTokens : null;
  const elapsed = Math.max(0, durationMs);
  const genMs = Math.max(1, elapsed - (turn.ttftMs ?? 0));
  const tps = completionTokens != null && elapsed > 0 ? Number((completionTokens / (genMs / 1000)).toFixed(1)) : null;
  return {
    type: 'done',
    finishReason: cancelled ? 'aborted' : finishReason === 'length' ? 'length' : finishReason === 'verification-blocked' ? 'verification-blocked' : 'stop',
    ...(cancelled ? { cancelled: true } : {}),
    ...(finishReason === 'length' && cut ? { cut } : {}),
    tokensIn: promptTokens,
    tokensOut: completionTokens,
    usageSource: turn.usageSeen ? 'reported' : 'unavailable',
    durationMs: elapsed,
    model: target?.name ?? '',
    contextMax: target?.contextMax ?? 0,
    contextTokens: total,
    tps,
    ttftMs: turn.ttftMs ?? 0,
    retries: turn.retries ?? 0,
    costUsd: costUsdFor({ target, tokensIn: promptTokens, tokensOut: completionTokens, prices }),
    ...(turn.cacheReadTokens != null ? { cachedTokens: turn.cacheReadTokens, cacheHitRate: turn.cacheHitRate } : {}),
  };
}
