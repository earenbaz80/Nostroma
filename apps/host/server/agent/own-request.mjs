/**
 * Request shaping for Nostroma's own agent loop.
 *
 * Local Nostroma models read the chat's Reasoning choice from `chat_template_kwargs`
 * (`enable_thinking` and `reasoning_effort`, the same shape the Harness route uses). API
 * connections keep their provider default and never receive that field.
 *
 * Pictures follow `src/lib/pictures.ts`: a local model reads pictures only when it was loaded
 * with picture reading; an OpenAI-compatible API model reads them unless the person or its
 * server said no. An image never reaches a model that cannot read pictures.
 */
import { effortOf, localEfforts } from './profile.mjs';

const IMAGE_DATA_URL = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const HISTORY_LIMIT = 12;
const HISTORY_TEXT_LIMIT = 8000;

/** Whether this resolved target accepts picture parts (same rule as `pictureStatus`). */
export function readsPictures(target) {
  if (!target || typeof target !== 'object') return false;
  if (target.kind === 'local') return target.vision === true;
  if (target.kind === 'api') return target.vision !== false && target.reads !== false;
  return false;
}

/** A validated PNG, JPEG or WebP data address, or null. */
export function pictureUrl(image) {
  const url = typeof image === 'string' ? image : image?.url;
  return typeof url === 'string' && IMAGE_DATA_URL.test(url) ? url : null;
}

/**
 * `chat_template_kwargs` for a local target, or null when nothing should be sent.
 * Off disables thinking; low/medium/high/max map through the route's effort table. An unknown
 * level, or one the route does not have, is dropped silently (never an error). API routes keep
 * the provider default.
 */
export function thinkingKwargs(target, thinking = null) {
  if (!target || target.kind !== 'local') return null;
  const level = effortOf(thinking ?? 'Medium');
  if (!level) return null;
  const efforts = target.reasoningEfforts && typeof target.reasoningEfforts === 'object'
    ? target.reasoningEfforts
    : localEfforts(target.supportsMedium);
  if (!Object.hasOwn(efforts, level)) return null;
  if (level === 'off' || efforts[level] === null) return { enable_thinking: false };
  const effort = efforts[level];
  if (typeof effort !== 'string' || !effort) return null;
  return { enable_thinking: true, reasoning_effort: effort };
}

/** A user message's content: plain text, or text plus pictures when the target reads them. */
export function userContent(text, images = [], target = null) {
  const urls = readsPictures(target)
    ? (Array.isArray(images) ? images : []).map(pictureUrl).filter(Boolean)
    : [];
  if (!urls.length) return text;
  return [
    { type: 'text', text },
    ...urls.map(url => ({ type: 'image_url', image_url: { url } })),
  ];
}

function historyContent(content, allowImages) {
  if (typeof content === 'string') return { text: content, images: [] };
  if (!Array.isArray(content)) return { text: '', images: [] };
  let text = '';
  const images = [];
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    if (part.type === 'text' && typeof part.text === 'string') text += part.text;
    else if (allowImages && part.type === 'image_url') {
      const url = pictureUrl(part.image_url?.url ?? part.image_url);
      if (url) images.push(url);
    }
  }
  return { text, images };
}

/** Clean host history: user and assistant text, bounded; pictures only for a model that reads them. */
export function cleanOwnHistory(history, target = null) {
  const allowImages = readsPictures(target);
  return (Array.isArray(history) ? history : [])
    .filter(m => m && (m.role === 'user' || m.role === 'assistant'))
    .map(m => ({ role: m.role, ...historyContent(m.content, allowImages && m.role === 'user') }))
    .filter(m => m.text.trim())
    .slice(-HISTORY_LIMIT)
    .map(m => {
      const text = m.text.length > HISTORY_TEXT_LIMIT ? `${m.text.slice(0, HISTORY_TEXT_LIMIT - 1)}…` : m.text;
      return {
        role: m.role,
        content: m.images.length
          ? [{ type: 'text', text }, ...m.images.map(url => ({ type: 'image_url', image_url: { url } }))]
          : text,
      };
    });
}

/** The JSON body sent to `<baseUrl>/chat/completions`. */
export function buildOwnRequest({ target, messages, tools = null, maxTokens = null, thinking = null, temperature = null, stop = null } = {}) {
  const kwargs = thinkingKwargs(target, thinking);
  return {
    model: target.modelId,
    stream: true,
    stream_options: { include_usage: true },
    messages,
    ...(Array.isArray(tools) && tools.length ? { tools } : {}),
    ...(Number.isFinite(maxTokens) && maxTokens > 0 ? { max_tokens: maxTokens } : {}),
    ...(Number.isFinite(temperature) && temperature >= 0 ? { temperature } : {}),
    ...(Array.isArray(stop) ? { stop } : {}),
    ...(kwargs ? { chat_template_kwargs: kwargs } : {}),
  };
}
