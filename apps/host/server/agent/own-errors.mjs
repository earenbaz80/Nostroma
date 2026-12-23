/**
 * Plain failure mapping and retry policy for Nostroma's own agent model calls.
 *
 * Transient model failures (timeouts, rate limits, 5xx, unreachable servers and dropped streams)
 * may be retried with a short exponential backoff; permanent failures are not. Every failure keeps
 * the original technical text in `details` while the person reads one plain sentence.
 */
import { isContextOverflow } from './context-budget.mjs';
import { FIT_TEXT } from './context-fit.mjs';

/** Retries after the first failed model request. */
export const MAX_MODEL_RETRIES = 2;
/** First backoff delay; each later retry doubles it. */
export const RETRY_BASE_MS = 100;
export const MAX_RETRY_DELAY_MS = 5_000;

const textOf = value => (typeof value === 'string' ? value : value == null ? '' : String(value));

/** Technical text kept in the error frame's Details disclosure, never in the plain message. */
export function modelErrorDetails(error) {
  if (!error) return '';
  if (typeof error === 'string') return error;
  const parts = [error.details, error.cause?.message, error.failure?.message, error.message]
    .map(textOf).filter(part => part.trim());
  return [...new Set(parts)].join('\n');
}

function statusOf(error) {
  for (const key of ['status', 'statusCode', 'httpStatus']) {
    const value = Number(error?.[key]);
    if (Number.isInteger(value) && value >= 100 && value <= 599) return value;
  }
  const text = [textOf(error?.message), textOf(error?.details)].join(' ');
  const match = /\bHTTP\s+(\d{3})\b/i.exec(text) ?? /(?:^|\s)(\d{3}):\s/.exec(text);
  return match ? Number(match[1]) : 0;
}

function retryAfterOf(error) {
  if (!error || typeof error !== 'object') return 0;
  for (const key of ['retryAfterMs', 'retryAfter']) {
    const value = Number(error[key]);
    if (Number.isFinite(value) && value > 0) return value;
  }
  const header = error.headers?.['retry-after'] ?? error.headers?.get?.('retry-after');
  if (typeof header === 'string' && header.trim()) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
    const at = Date.parse(header);
    if (Number.isFinite(at) && at > Date.now()) return at - Date.now();
  }
  return 0;
}

/**
 * Classify one model failure. Returns `{ message, code, details, retryable, status, retryAfterMs }`.
 * `message` is safe to show; `details` keeps the technical failure under the Details disclosure.
 */
export function classifyModelError(error) {
  const details = modelErrorDetails(error);
  const status = statusOf(error);
  const originalCode = typeof error?.code === 'string' && error.code ? error.code : '';
  const code = originalCode || 'own-error';
  const all = [textOf(error?.message), textOf(error?.details), textOf(error?.cause?.message), textOf(error?.failure?.message), originalCode].join(' ');
  const retryAfterMs = retryAfterOf(error);

  if (isContextOverflow(error) || isContextOverflow({ message: all }) || /request exceeds the context window|leaves no room to answer|context[_ ]length|context window|too many tokens|maximum context/i.test(all)) {
    return { message: FIT_TEXT.full, code: 'CONTEXT_WINDOW_EXCEEDED', details, retryable: false, status, retryAfterMs: 0 };
  }
  if (status === 401 || status === 403 || /No API key|invalid api key|api key|credential|unauthori[sz]ed|authentication/i.test(all)) {
    return {
      message: 'The model rejected the credentials. Check the connection in Settings.',
      code: originalCode === 'own-model-http' ? 'MODEL_CREDENTIALS' : code,
      details, retryable: false, status, retryAfterMs: 0,
    };
  }

  const isAbort = error?.name === 'AbortError';
  let retryable = false;
  if (!isAbort) {
    if (status === 429) retryable = true;
    else if ([408, 425, 500, 502, 503, 504].includes(status)) retryable = true;
    else if (status >= 400 && status < 500) retryable = false;
    else if (status === 0) {
      retryable = originalCode === 'own-model-unreachable' || originalCode === 'own-model-stream'
        || /ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|UND_ERR|fetch failed|socket hang up|connection reset|connection refused/i.test(all);
    }
  }

  let message;
  if (status === 429) message = 'The model is busy right now, so this message could not finish. Try again in a moment.';
  else if (status >= 500 && status <= 599) message = 'The model server had a problem, so this message could not finish. Try again in a moment.';
  else if (status === 404) message = 'The selected model is not available. Pick another model and try again.';
  else if (status >= 400 && status < 500) message = 'The model rejected this request. Check the model and its settings, then try again.';
  else if (originalCode === 'own-model-unreachable') message = 'The model server could not be reached. Check that the model is loaded and try again.';
  else if (originalCode === 'own-model-stream') message = 'The model response stopped unexpectedly. Try again.';
  else if (['own-route-unsupported', 'model-unavailable'].includes(originalCode) && textOf(error?.message)) message = error.message;
  else message = 'The coding assistant could not finish this message. Try again.';

  return { message, code, details, retryable, status, retryAfterMs };
}

/** Delay before retry `attempt` (1-based): exponential backoff, honouring Retry-After when larger. */
export function retryDelayMs(attempt, info = null, baseMs = RETRY_BASE_MS) {
  const base = Number.isFinite(baseMs) && baseMs >= 0 ? baseMs : RETRY_BASE_MS;
  const backoff = base * 2 ** Math.max(0, (Number(attempt) || 1) - 1);
  const header = Number(info?.retryAfterMs);
  return Math.min(MAX_RETRY_DELAY_MS, Math.max(backoff, Number.isFinite(header) && header > 0 ? header : 0));
}
