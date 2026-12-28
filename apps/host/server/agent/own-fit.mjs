/**
 * Pre-send message fit for the own loop, using the engine's own token count (context-fit.mjs).
 *
 * Three decisions match the host today: send the message; summarize the earlier conversation
 * first when the message fits an otherwise empty chat; or refuse as too large with the
 * CONTEXT_MESSAGE_TOO_LARGE error the page already turns into "Attach as a file" and
 * "Send a shortened preview". Local routes use the engine's token count; API routes with a
 * known window use the supplied count or a conservative character estimate. A window that is
 * unknown, a short message, or a local engine that cannot count never blocks the message.
 */
import { COUNT_ABOVE_CHARS, countTokens, decideFit } from './context-fit.mjs';
import { withSummaryLanguage } from './context-budget.mjs';
import { compactionHeadroom, localOutputBudget } from './profile.mjs';
import { providerFor } from './own-providers.mjs';
import { composeSummaryWithConstraints } from './own-compaction.mjs';

/**
 * Turn one model usage report into the measured pressure of the request it just finished.
 * OpenAI chat-completions reports `prompt_tokens` / `completion_tokens` / `total_tokens` (the
 * engine also includes cached tokens inside `prompt_tokens`); Anthropic-style input/cache fields
 * are accepted too. `context` is the prompt plus the reply and never falls below the measured
 * prompt or a reported total. Returns null when the report has no usable figure.
 */
export function measureOwnUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const num = value => (Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null);
  let prompt = num(usage.prompt_tokens);
  if (prompt == null) {
    const input = num(usage.input_tokens) ?? num(usage.inputTokens);
    const read = num(usage.cacheReadTokens) ?? num(usage.cache_read_input_tokens);
    const write = num(usage.cacheWriteTokens) ?? num(usage.cache_creation_input_tokens);
    if (input != null || read != null || write != null) prompt = (input ?? 0) + (read ?? 0) + (write ?? 0);
  }
  const completion = num(usage.completion_tokens) ?? num(usage.output_tokens) ?? num(usage.outputTokens);
  const total = num(usage.total_tokens);
  if (prompt == null && completion == null && total == null) return null;
  const asked = Math.max(0, prompt ?? 0);
  const replied = Math.max(0, completion ?? 0);
  const context = Math.max(asked + replied, asked, total ?? 0);
  const cacheRead = num(usage.prompt_tokens_details?.cached_tokens) ?? num(usage.cached_tokens)
    ?? num(usage.cacheReadTokens) ?? num(usage.cache_read_input_tokens);
  const cacheWrite = num(usage.cacheWriteTokens) ?? num(usage.cache_creation_input_tokens);
  const cache = {};
  if (cacheRead != null || cacheWrite != null) {
    cache.cacheRead = cacheRead ?? 0;
    cache.cacheWrite = cacheWrite ?? 0;
    cache.cached = cache.cacheRead;
    cache.cacheHitRate = asked > 0 ? Number((cache.cacheRead / asked).toFixed(4)) : null;
  }
  return { prompt: prompt == null ? null : asked, completion: completion == null ? null : replied, total, context, ...cache };
}

/** Where the Harness starts summarising by itself on this local window (profile.mjs). */
export function fitThreshold(window) {
  if (!(Number(window) > 0)) return 0;
  const reply = localOutputBudget(window);
  return Math.floor(Math.min(window * 0.8, window - reply - compactionHeadroom(window, reply)));
}

/**
 * @param {{target:object, message:string, carried?:string, pressure?:number, fresh?:boolean, count?:Function}} input
 * @returns {Promise<null | {action:'send'|'summarize'|'too-large', tokens:number, window:number, pressure:number, needs:number, room:number, why?:string}>}
 */
export async function checkOwnFit({ target, message, carried = message, pressure = 0, fresh = false, count = countTokens } = {}) {
  const provider = providerFor(target);
  if (!(Number(target?.contextMax) > 0)) return null;
  const text = String(message ?? '');
  const carriedText = fresh && carried ? String(carried) : text;
  if (carriedText.length < COUNT_ABOVE_CHARS) return null;
  const window = Number(target.contextMax);
  const local = provider.local;
  // A supplied counter is always used. Otherwise only providers with a real count endpoint use it.
  const canCount = typeof count === 'function' && (provider.countsTokens || count !== countTokens);
  const ask = candidate => count({
    baseUrl: target.baseUrl, key: target.apiKey ?? '', model: target.modelId ?? '', text: candidate,
  });
  const estimate = candidate => Math.max(1, Math.ceil(String(candidate).length / 4));
  const measure = async candidate => {
    let measured = null;
    if (canCount) {
      try { measured = await ask(candidate); } catch { measured = null; }
    }
    if (measured != null) return measured;
    // Local routes keep the old rule: an engine that cannot count lets the message through.
    return local ? null : estimate(candidate);
  };
  let tokens = await measure(carriedText);
  if (tokens == null) return null;
  const threshold = fitThreshold(window);
  const now = Math.max(0, Number(pressure) || 0);
  let verdict = decideFit({ window, pressure: now, messageTokens: tokens, threshold });
  // The earlier conversation carried into a fresh session is what pushed it over: try the message alone.
  if (verdict.action === 'too-large' && carriedText !== text) {
    const alone = await measure(text);
    if (alone != null) {
      tokens = alone;
      verdict = decideFit({ window, pressure: now, messageTokens: alone, threshold });
    }
  }
  return { ...verdict, tokens, window, pressure: now };
}

/**
 * Condense the earlier user/assistant messages with one auxiliary model call. Returns null when
 * there is nothing to summarize or the summary is empty (the caller sends the turn as it was).
 */
export async function summarizeOwnHistory({ target, history = [], stream, signal, maxChars = 6000 } = {}) {
  if (typeof stream !== 'function') return null;
  const rows = (Array.isArray(history) ? history : [])
    .filter(message => (message?.role === 'user' || message?.role === 'assistant')
      && typeof message?.content === 'string' && message.content.trim());
  if (!rows.length) return null;
  const transcript = rows.map(message => {
    const content = message.content.length > 8000 ? `${message.content.slice(0, 7999)}…` : message.content;
    return `${message.role === 'user' ? 'Person' : 'Assistant'}: ${content}`;
  }).join('\n\n');
  const messages = withSummaryLanguage([
    {
      role: 'system',
      content: 'You summarize earlier conversation messages for the assistant. Reply with only a concise summary that keeps decisions, file paths, commands and open tasks. Always keep every critical constraint, prohibition, required value and exact name from the person verbatim, under the heading "Critical constraints (verbatim):". Write it in the language the person used.',
    },
    { role: 'user', content: `Summarize this earlier conversation:\n\n${transcript}` },
  ]);
  const streamed = await stream({ target, messages, signal, thinking: 'Off' });
  const summary = typeof streamed?.content === 'string' ? streamed.content.trim() : '';
  if (!summary) return null;
  return composeSummaryWithConstraints(summary, history, { limit: maxChars });
}
