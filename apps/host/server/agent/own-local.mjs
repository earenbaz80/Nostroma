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
 * Nothing here invents missing argument text. A reply cut by the output limit is still never
 * executed; for a normal local reply with `complete: true`, missing closing brackets are added
 * only when no string is open, so half-written text is never closed.
 */
import { localOutputBudget } from './profile.mjs';

const LT = String.fromCharCode(60);
const OPEN_TAG = `${LT}think>`;
const CLOSE_TAG = '</think>';
const COMMENT_OR_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;
/** Qwen XML tool markup wrongly left inside a string argument. */
const LOCAL_MARKUP_OPEN_LEAD = /^(?:[ \t]*<parameter=[^>\r\n]*(?:>|$)[ \t]*\r?\n?)+/;
const LOCAL_MARKUP_CLOSE = /\r?\n\s*<\/(?:parameter|function|tool_call)>/;
const LOCAL_MARKUP_ONLY = /^(?:[ \t]*<\/(?:parameter|function|tool_call)>[ \t]*\r?\n?)+$/;
const LOCAL_MARKUP_ANY_TAG = /<\/?(?:parameter|function|tool_call|tool_calls)[^>]*>/g;

/** Remove leading parameter tags, trailing closing tags and a repeated wrapper from one string. */
function cleanLocalString(value) {
  if (LOCAL_MARKUP_ONLY.test(value)) return '';
  let next = value.replace(LOCAL_MARKUP_OPEN_LEAD, '');
  const close = LOCAL_MARKUP_CLOSE.exec(next);
  if (close) {
    const head = next.slice(0, close.index).trimEnd();
    const rest = next.slice(close.index + close[0].length);
    const restText = rest.replace(LOCAL_MARKUP_ANY_TAG, '').trim();
    if (head && (restText === '' || restText === head.trim() || rest.trim().length <= 32)) next = head;
  }
  return next;
}

/** Qwen parameter blocks left inside another string argument, e.g. `path\n</parameter>\n>\n<parameter=old_string>\ntext`. */
const LOCAL_MARKUP_SPLIT = /<\/parameter>[ \t]*(?:\r?\n[ \t]*>[ \t]*)?(?:\r?\n)?<parameter=([A-Za-z_][A-Za-z0-9_]*)>[ \t]*(?:\r?\n)?/g;

/** Move later `<parameter=name>` blocks embedded in one string value into their own argument keys. */
function splitLocalMarkupArguments(object) {
  let changed = false;
  const args = { ...object };
  for (const [key, item] of Object.entries(object)) {
    if (typeof item !== 'string' || !item.includes('</parameter>')) continue;
    LOCAL_MARKUP_SPLIT.lastIndex = 0;
    const blocks = [];
    let match;
    while ((match = LOCAL_MARKUP_SPLIT.exec(item))) {
      blocks.push({ name: match[1], start: match.index, end: LOCAL_MARKUP_SPLIT.lastIndex });
    }
    if (!blocks.length) continue;
    const head = item.slice(0, blocks[0].start).replace(/\s+$/, '');
    if (!head.trim()) continue;
    args[key] = head;
    changed = true;
    for (let i = 0; i < blocks.length; i += 1) {
      const name = blocks[i].name;
      if (name === key) continue;
      let body = item.slice(blocks[i].end, i + 1 < blocks.length ? blocks[i + 1].start : item.length);
      body = body.replace(/\s*<\/(?:parameter|function|tool_call)>\s*$/, '');
      if (Object.prototype.hasOwnProperty.call(args, name) && args[name] !== '' && args[name] != null) continue;
      args[name] = body;
    }
  }
  return { args: changed ? args : object, changed };
}

/** Strip local tool-template markup from string values, recursively, without touching other text. */
function sanitiseLocalArguments(value) {
  if (typeof value === 'string') {
    const next = cleanLocalString(value);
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
    const split = splitLocalMarkupArguments(value);
    if (split.changed) changed = true;
    const args = {};
    for (const [key, item] of Object.entries(split.args)) {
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
export function repairToolArguments(raw, { local = false, complete = false } = {}) {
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

  let parsed = plainObject(text);
  if (!parsed && complete) {
    const closed = closeUnclosedJson(text);
    if (closed) {
      parsed = plainObject(closed);
      if (parsed) changes.push('closing-brackets');
    }
  }
  if (!parsed) return { ok: false, args: null, text: original, repaired: false, changes: [] };
  const cleanedArgs = sanitiseLocalArguments(parsed);
  if (cleanedArgs.changed) changes.push('local-markup');
  return { ok: true, args: cleanedArgs.args, text: JSON.stringify(cleanedArgs.args), repaired: true, changes };
}

/** Add only missing closing brackets, and only when the tool arguments do not end inside a string. */
function closeUnclosedJson(text) {
  const stack = [];
  let inString = false;
  let escaped = false;
  for (const ch of text) {
    if (inString) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '{') stack.push('}');
    else if (ch === '[') stack.push(']');
    else if (ch === '}' || ch === ']') {
      if (stack.pop() !== ch) return null;
    }
  }
  if (inString || !stack.length) return null;
  return text + stack.reverse().join('');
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
        const closeAt = this.pending.indexOf(CLOSE_TAG);
        if (closeAt >= 0 && (at < 0 || closeAt < at)) {
          // A stray closing tag in the answer is reasoning markup, never visible text.
          if (closeAt > 0) out.push({ type: 'content', text: this.pending.slice(0, closeAt) });
          this.pending = this.pending.slice(closeAt + CLOSE_TAG.length);
          continue;
        }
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
        const keep = Math.max(suffixPrefixLength(this.pending, OPEN_TAG), suffixPrefixLength(this.pending, CLOSE_TAG));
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

/** Raw tool-template tags, including drifted forms with `=` such as `<=tool_calls>`. */
const LOCAL_MARKUP_NAMES = 'tool_calls?|function_calls?|function|invoke|parameter|readfile_path';
const LOCAL_MARKUP_OPEN_RE = new RegExp(`^<(?:[=/]*)(?:${LOCAL_MARKUP_NAMES})(?=[=>\\s]|$)|^<(?:[=/]*[=/])tool(?=[>\\s]|$)`);
const LOCAL_MARKUP_RE = new RegExp(`<(?:[=/]*)(?:${LOCAL_MARKUP_NAMES})(?=[=>\\s]|$)|<(?:[=/]*[=/])tool(?=[>\\s]|$)`, 'g');
/** How many raw tool-template tags in one reply mean the local model is looping. */
export const LOCAL_MARKUP_LIMIT = 4;
const REPEAT_CHAR_LIMIT = 32;
const REPEAT_BLOCK_REPEATS = 8;
const REPEAT_NGRAM_WORDS = 3;
const REPEAT_NGRAM_LIMIT = 6;
/** A single local reply with this many tool calls, or this many identical calls, is looping. */
const MAX_REPLY_TOOL_CALLS = 12;
const MAX_IDENTICAL_TOOL_CALLS = 3;
const REPEAT_MAX_UNIT = 128;
const GUARD_TAIL_MAX = 1024;
const REPEAT_NGRAM_WINDOW = 700;

/** A repeated group of words in the recent tail, such as "let me ... let me ...", or null. */
function repeatedNgram(text) {
  const words = (text.slice(-REPEAT_NGRAM_WINDOW).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  if (words.length < REPEAT_NGRAM_WORDS * REPEAT_NGRAM_LIMIT) return null;
  const counts = new Map();
  for (let i = 0; i <= words.length - REPEAT_NGRAM_WORDS; i += 1) {
    const key = words.slice(i, i + REPEAT_NGRAM_WORDS).join(' ');
    const count = (counts.get(key) ?? 0) + 1;
    if (count >= REPEAT_NGRAM_LIMIT) return { kind: 'ngram', sample: key, count };
    counts.set(key, count);
  }
  return null;
}

/** The repeating suffix of a streamed local reply, or null when the tail is normal text. */
export function findRepeatedTail(text) {
  const tail = String(text ?? '');
  if (!tail) return null;
  const chars = Array.from(tail);
  let run = 1;
  for (let i = chars.length - 1; i > 0; i -= 1) {
    if (chars[i] !== chars[i - 1] || /\s/.test(chars[i])) break;
    run += 1;
    if (run >= REPEAT_CHAR_LIMIT) return { kind: 'char', sample: chars[i] };
  }
  const maxUnit = Math.min(REPEAT_MAX_UNIT, Math.floor(tail.length / REPEAT_BLOCK_REPEATS));
  for (let unit = 2; unit <= maxUnit; unit += 1) {
    const block = tail.slice(-unit);
    if (!/\S/.test(block)) continue;
    let repeated = true;
    for (let i = 1; i < REPEAT_BLOCK_REPEATS; i += 1) {
      if (tail.slice(-(i + 1) * unit, -i * unit) !== block) { repeated = false; break; }
    }
    if (repeated) return { kind: 'block', unit, sample: block.slice(0, 80) };
  }
  return repeatedNgram(tail);
}

/**
 * Turn local XML tool-call markup written inside visible content back into tool calls.
 * Supports `<tool_call><function=name><parameter=key>value</parameter></function></tool_call>`
 * and a bare `<function=name>...</function>` block. Values keep all inner text; only one
 * leading and trailing newline added by the template is trimmed. Returns no calls when the
 * text has no complete function block.
 */
export function parseLocalXmlToolCalls(raw) {
  const text = String(raw ?? '');
  if (!text || !/<(?:tool_calls?|function=)/.test(text)) return { calls: [], content: text };
  const calls = [];
  let visible = '';
  let last = 0;
  const blockRe = /<tool_call>\s*([\s\S]*?)<\/tool_call>|<function=([A-Za-z0-9_.-]+)>([\s\S]*?)<\/function>/g;
  let match;
  while ((match = blockRe.exec(text))) {
    visible += text.slice(last, match.index);
    last = blockRe.lastIndex;
    let name = match[2] ?? '';
    let body = match[3] ?? match[1] ?? '';
    if (!name) {
      const fn = /<function=([A-Za-z0-9_.-]+)>/.exec(body);
      if (!fn) continue;
      name = fn[1];
      body = body.slice(fn.index + fn[0].length);
    }
    const args = {};
    const paramRe = /<parameter=([A-Za-z0-9_.-]+)>([\s\S]*?)<\/parameter>/g;
    let param;
    while ((param = paramRe.exec(body))) {
      const value = param[2].replace(/^\r?\n/, '').replace(/\r?\n$/, '');
      args[param[1]] = value;
    }
    calls.push({ id: `call_xml_${calls.length + 1}`, name, arguments: JSON.stringify(args) });
  }
  if (!calls.length) return { calls: [], content: text };
  visible += text.slice(last);
  visible = visible.replace(/<\/?(?:tool_call|tool_calls|function_calls?|function|parameter)[^>]*>/g, '').trim();
  return { calls, content: visible };
}

/** Count raw local tool-template tags in a piece of text. */
export function countLocalMarkup(text) {
  const matches = String(text ?? '').match(LOCAL_MARKUP_RE);
  return matches ? matches.length : 0;
}

/**
 * Streaming filter for local visible content: removes raw tool-template tags and holds a partial
 * tag split across chunks, so `</function>` never reaches the chat as answer text. Plain HTML
 * such as `<div>` passes through untouched. `markers` says how many tags were removed.
 */
export class LocalMarkupFilter {
  constructor() { this.pending = ''; }

  push(chunk) { this.pending += String(chunk ?? ''); return this.drain(false); }

  flush() { return this.drain(true); }

  drain(final) {
    let text = '';
    let markers = 0;
    for (;;) {
      const at = this.pending.indexOf('<');
      if (at < 0) { text += this.pending; this.pending = ''; break; }
      if (at > 0) { text += this.pending.slice(0, at); this.pending = this.pending.slice(at); }
      const open = LOCAL_MARKUP_OPEN_RE.exec(this.pending);
      if (open) {
        const close = this.pending.indexOf('>', open[0].length);
        if (close < 0) {
          if (!final && this.pending.length < 240) break;
          markers += 1;
          this.pending = this.pending.slice(open[0].length + 1);
          continue;
        }
        markers += 1;
        this.pending = this.pending.slice(close + 1);
        continue;
      }
      if (this.pending.length < 32 && /^<[=/\w]*$/.test(this.pending)) {
        if (!final) break;
        text += this.pending; this.pending = ''; break;
      }
      text += '<'; this.pending = this.pending.slice(1);
    }
    return { text, markers };
  }
}

/**
 * Cuts a local reply that keeps writing raw tool-template tags. The stream client checks every
 * content, reasoning and tool-argument piece and aborts the request as soon as the limit is hit.
 */
export class RunawayGuard {
  constructor({ limit = LOCAL_MARKUP_LIMIT } = {}) {
    const n = Number(limit);
    this.limit = Number.isFinite(n) && n > 0 ? Math.floor(n) : LOCAL_MARKUP_LIMIT;
    this.markers = 0;
    this.chars = 0;
    this.tail = '';
    this.tripped = null;
  }

  /** Feed one piece (raw text, or text with a known marker count). Returns the trip or null. */
  push(text, markers = null) {
    if (this.tripped) return this.tripped;
    const value = String(text ?? '');
    this.chars += value.length;
    this.markers += Number.isFinite(markers) ? Math.max(0, Math.trunc(markers)) : countLocalMarkup(value);
    if (this.markers >= this.limit) {
      this.tripped = { markers: this.markers, chars: this.chars, kind: 'markup' };
      return this.tripped;
    }
    this.tail = (this.tail + value).slice(-GUARD_TAIL_MAX);
    const repeat = findRepeatedTail(this.tail);
    if (repeat) this.tripped = { markers: this.markers, chars: this.chars, kind: 'repeat', repeat };
    return this.tripped;
  }

  /** Check the tool calls assembled so far in one reply for duplicate or excessive calls. */
  observeToolCalls(entries) {
    if (this.tripped) return this.tripped;
    const named = [];
    const signatures = new Map();
    for (const entry of entries ?? []) {
      const name = String(entry?.name ?? '').trim();
      if (!name) continue;
      named.push(entry);
      const args = String(entry?.arguments ?? '').trim();
      if (!args || !args.endsWith('}')) continue;
      const key = `${name}\u0000${args}`;
      const count = (signatures.get(key) ?? 0) + 1;
      if (count >= MAX_IDENTICAL_TOOL_CALLS) {
        this.tripped = { markers: this.markers, chars: this.chars, kind: 'calls', calls: named.length, sample: name, duplicate: count };
        return this.tripped;
      }
      signatures.set(key, count);
    }
    if (named.length >= MAX_REPLY_TOOL_CALLS) {
      this.tripped = { markers: this.markers, chars: this.chars, kind: 'calls', calls: named.length };
    }
    return this.tripped;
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
