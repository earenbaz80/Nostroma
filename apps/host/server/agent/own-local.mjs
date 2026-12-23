/**
 * Local-model tuning for the own agent loop (P6.3): pure helpers, no I/O.
 *
 * Local engines and their templates vary in small ways that break a strict client:
 *   - tool arguments arrive wrapped in prose or a code fence, with JavaScript comments,
 *     literal newlines in strings or trailing commas (argument repair);
 *   - thinking arrives inside `content` between think tags instead of `reasoning_content`,
 *     or as reasoning_details (reasoning format);
 *   - a reply that ends without a length cut can still carry an empty or malformed argument
 *     text, which should go back to the model as a tool error rather than end the turn;
 *   - the request must clamp max_tokens to the room the reported window has left.
 *
 * Nothing here invents missing argument text or closes a truncated object: a reply cut by the
 * output limit is still never executed.
 */
import { localOutputBudget } from './profile.mjs';

const LT = String.fromCharCode(60);
const OPEN_TAG = `${LT}think>`;
const CLOSE_TAG = '</think>';
const COMMENT_OR_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;
/** A closing tool-template tag (Qwen XML) wrongly left at the end of a string argument, with at most a short tail. */
const LOCAL_MARKUP_TAIL = /[\r\n]+\s*<\/(?:parameter|function|tool_call)>[\s\S]{0,32}$/;

/** Strip trailing local tool-template markup from string values, recursively, without touching other text. */
function sanitiseLocalArguments(value) {
  if (typeof value === 'string') {
    const next = value.replace(LOCAL_MARKUP_TAIL, '');
    return next === value ? { args: value, changed: false } : { args: next, changed: true };
  }
  if (Array.isArray(value)) {
    let changed = false;
    const args = value.map(item => {
      const result = sanitiseLocalArguments(item);
      if (result.changed) changed = true;
      return result.args;
    });
    return { args: changed ? args : value, changed };
  }
  if (value && typeof value === 'object') {
    let changed = false;
    const args = {};
    for (const [key, item] of Object.entries(value)) {
      const result = sanitiseLocalArguments(item);
      if (result.changed) changed = true;
      args[key] = result.args;
    }
    return { args: changed ? args : value, changed };
  }
  return { args: value, changed: false };
}

/** Parse one strict JSON object, or null. */
function plainObject(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
}

function suffixPrefixLength(text, tag) {
  for (let n = Math.min(text.length, tag.length - 1); n > 0; n -= 1) {
    if (text.endsWith(tag.slice(0, n))) return n;
  }
  return 0;
}

/** Text between the first `{` and its balanced `}`, ignoring braces inside strings; null when unclosed. */
function objectSpan(text) {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/** Remove comments and trailing commas, and escape raw control characters inside strings. */
function cleanJsonLike(text) {
  let out = '';
  let inString = false;
  let escaped = false;
  let changed = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        // Keep a valid escape pair; a broken one becomes a literal backslash.
        if ('"\\/bfnrtu'.includes(ch)) { out += ch; }
        else { out = `${out.slice(0, -1)}\\\\${ch}`; changed = true; }
        escaped = false;
        continue;
      }
      if (ch === '\\') { escaped = true; out += ch; continue; }
      if (ch === '"') { inString = false; out += ch; continue; }
      if (ch === '\n') { out += '\\n'; changed = true; continue; }
      if (ch === '\r') {
        if (text[i + 1] === '\n') i += 1;
        out += '\\n'; changed = true; continue;
      }
      if (ch === '\t') { out += '\\t'; changed = true; continue; }
      if (COMMENT_OR_CONTROL.test(ch)) {
        out += `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`; changed = true; continue;
      }
      out += ch;
      continue;
    }
    if (ch === '"') { inString = true; out += ch; continue; }
    if (ch === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i + 2);
      i = end < 0 ? text.length : end;
      changed = true;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 1;
      changed = true;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j += 1;
      if (text[j] === '}' || text[j] === ']') { changed = true; continue; }
    }
    out += ch;
  }
  return { text: out.trim(), changed };
}

/**
 * Parse tool-call argument text. A strict JSON object is accepted untouched.
 * With `local: true`, common local-model wrapping/syntax problems are repaired first:
 * a code fence, surrounding prose, a double-encoded JSON string, comments, raw newlines or
 * tabs inside strings, and trailing commas. Missing content is never invented.
 * @returns {{ok:boolean, args:object|null, text:string, repaired:boolean, changes:string[]}}
 */
export function repairToolArguments(raw, { local = false } = {}) {
  const original = typeof raw === 'string' ? raw : '';
  const strict = plainObject(original);
  if (strict) {
    if (!local) return { ok: true, args: strict, text: original, repaired: false, changes: [] };
    const cleaned = sanitiseLocalArguments(strict);
    if (!cleaned.changed) return { ok: true, args: strict, text: original, repaired: false, changes: [] };
    return { ok: true, args: cleaned.args, text: JSON.stringify(cleaned.args), repaired: true, changes: ['local-markup'] };
  }
  if (!local) return { ok: false, args: null, text: original, repaired: false, changes: [] };
  let text = original.trim();
  if (!text) return { ok: false, args: null, text: original, repaired: false, changes: [] };
  const changes = [];

  const fence = /```(?:json|JSON)?\s*\n?([\s\S]*?)\n?```/.exec(text);
  if (fence) { text = fence[1].trim(); changes.push('code-fence'); }

  for (let pass = 0; pass < 2 && text.startsWith('"') && text.endsWith('"'); pass += 1) {
    try {
      const decoded = JSON.parse(text);
      if (typeof decoded === 'string' && decoded.trim()) {
        text = decoded.trim();
        changes.push('json-string');
      } else break;
    } catch { break; }
  }

  const span = objectSpan(text);
  if (span && span !== text) {
    text = span;
    changes.push('extracted-object');
  }
  let syntaxChanged = false;
  for (let pass = 0; pass < 3; pass += 1) {
    const cleaned = cleanJsonLike(text);
    if (!cleaned.changed) break;
    text = cleaned.text;
    syntaxChanged = true;
  }
  if (syntaxChanged) changes.push('json-syntax');

  const parsed = plainObject(text);
  if (!parsed) return { ok: false, args: null, text: original, repaired: false, changes: [] };
  const cleanedArgs = sanitiseLocalArguments(parsed);
  if (cleanedArgs.changed) changes.push('local-markup');
  return { ok: true, args: cleanedArgs.args, text: JSON.stringify(cleanedArgs.args), repaired: true, changes };
}

/**
 * Splits streamed `content` into answer text and inline ` thinking...</think>` reasoning.
 * Tags may arrive split across chunks. `flush()` releases any held partial tag at stream end.
 */
export class ThinkTagFilter {
  constructor() { this.mode = 'content'; this.pending = ''; }

  push(chunk) {
    this.pending += String(chunk ?? '');
    return this.drain(false);
  }

  flush() { return this.drain(true); }

  drain(final) {
    const out = [];
    for (;;) {
      if (this.mode === 'content') {
        const at = this.pending.indexOf(OPEN_TAG);
        if (at >= 0) {
          if (at > 0) out.push({ type: 'content', text: this.pending.slice(0, at) });
          this.pending = this.pending.slice(at + OPEN_TAG.length);
          this.mode = 'reasoning';
          continue;
        }
        if (final) {
          if (this.pending) out.push({ type: 'content', text: this.pending });
          this.pending = '';
          break;
        }
        const keep = suffixPrefixLength(this.pending, OPEN_TAG);
        const emit = keep ? this.pending.slice(0, -keep) : this.pending;
        if (emit) out.push({ type: 'content', text: emit });
        this.pending = keep ? this.pending.slice(-keep) : '';
        break;
      }
      const at = this.pending.indexOf(CLOSE_TAG);
      if (at >= 0) {
        if (at > 0) out.push({ type: 'reasoning', text: this.pending.slice(0, at) });
        this.pending = this.pending.slice(at + CLOSE_TAG.length);
        this.mode = 'content';
        continue;
      }
      if (final) {
        if (this.pending) out.push({ type: 'reasoning', text: this.pending });
        this.pending = '';
        break;
      }
      const keep = suffixPrefixLength(this.pending, CLOSE_TAG);
      const emit = keep ? this.pending.slice(0, -keep) : this.pending;
      if (emit) out.push({ type: 'reasoning', text: emit });
      this.pending = keep ? this.pending.slice(-keep) : '';
      break;
    }
    return out;
  }
}

/** Rough request prompt size for clamping: messages and tool schemas at about four characters per token. */
export function estimateRequestTokens(messages, tools = null) {
  let chars = 0;
  try { chars += JSON.stringify(messages ?? []).length; } catch { chars += 0; }
  if (Array.isArray(tools) && tools.length) {
    try { chars += JSON.stringify(tools).length; } catch { /* ignore unprintable tools */ }
  }
  return Math.max(1, Math.ceil(chars / 4));
}

/**
 * Clamp max_tokens to the room a context window has left after the prompt and a safety reserve.
 * Returns a positive whole number; requested defaults to the local output budget for the window.
 */
export function clampOutputTokens({ window, promptTokens = 0, requested = null, reserve = 512 } = {}) {
  const w = Number(window);
  if (!Number.isFinite(w) || w <= 0) return null;
  const asked = Number.isFinite(Number(requested)) && Number(requested) > 0
    ? Math.floor(Number(requested))
    : localOutputBudget(w);
  const prompt = Math.max(0, Number(promptTokens) || 0);
  const pad = Math.max(0, Math.min(Math.floor(Number(reserve) || 0), Math.floor(w / 10)));
  const room = Math.max(1, Math.floor(w - prompt - pad));
  return Math.max(1, Math.min(asked, room));
}
