/**
 * Pre-send message fit for the own loop, using the engine's own token count (context-fit.mjs).
 *
 * Three decisions match the host today: send the message; summarize the earlier conversation
 * first when the message fits an otherwise empty chat; or refuse as too large with the
 * CONTEXT_MESSAGE_TOO_LARGE error the page already turns into "Attach as a file" and
 * "Send a shortened preview". A route that is not local, a window that is unknown, a short
 * message, or an engine that cannot count never blocks the message.
 */
import { COUNT_ABOVE_CHARS, countTokens, decideFit } from './context-fit.mjs';
import { compactionHeadroom, localOutputBudget } from './profile.mjs';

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
  if (!target || target.kind !== 'local' || !(Number(target.contextMax) > 0)) return null;
  const text = String(message ?? '');
  const carriedText = fresh && carried ? String(carried) : text;
  if (carriedText.length < COUNT_ABOVE_CHARS) return null;
  const window = Number(target.contextMax);
  const ask = candidate => count({
    baseUrl: target.baseUrl, key: target.apiKey ?? '', model: target.modelId ?? '', text: candidate,
  });
  let tokens = await ask(carriedText);
  if (tokens == null) return null;
  const threshold = fitThreshold(window);
  const now = Math.max(0, Number(pressure) || 0);
  let verdict = decideFit({ window, pressure: now, messageTokens: tokens, threshold });
  // The earlier conversation carried into a fresh session is what pushed it over: try the message alone.
  if (verdict.action === 'too-large' && carriedText !== text) {
    const alone = await ask(text);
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
  const messages = [
    {
      role: 'system',
      content: 'You summarize earlier conversation messages for the assistant. Reply with only a concise summary that keeps decisions, file paths, commands and open tasks. Write it in the language the person used.',
    },
    { role: 'user', content: `Summarize this earlier conversation:\n\n${transcript}` },
  ];
  const streamed = await stream({ target, messages, signal, thinking: 'Off' });
  const summary = typeof streamed?.content === 'string' ? streamed.content.trim() : '';
  if (!summary) return null;
  return summary.length > maxChars ? `${summary.slice(0, maxChars - 1)}…` : summary;
}
