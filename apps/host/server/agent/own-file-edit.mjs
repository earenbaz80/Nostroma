/**
 * Pure file-edit helpers for the own file tools.
 *
 * The exact match runs first and keeps its current behaviour. Only when it finds nothing do the
 * precise fallbacks run: line endings, line numbers copied from `read`, literal escape drift,
 * trimmed lines and whitespace-normalised lines. Every fallback still needs one unique match.
 * Line endings and a UTF-8 BOM stay as the file had them, and strict JSON files are checked
 * before a write can touch the disk.
 */

export const BOM = '\uFEFF';

export function stripBom(text) {
  const value = String(text ?? '');
  return value.startsWith(BOM) ? value.slice(1) : value;
}

export function detectEol(text) {
  return /\r\n/.test(String(text ?? '')) ? '\r\n' : '\n';
}

export function normalizeEol(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n');
}

export function toEol(text, eol) {
  const normalized = normalizeEol(text);
  return eol === '\n' ? normalized : normalized.replace(/\n/g, eol);
}

/** Keep the existing file's BOM and line endings when a full write replaces it. */
export function prepareWriteContent(content, existingText = null) {
  const raw = String(content ?? '');
  const incomingBom = raw.startsWith(BOM);
  const incomingBody = incomingBom ? raw.slice(1) : raw;
  if (existingText == null) {
    return { text: raw, bom: incomingBom, eol: detectEol(incomingBody) };
  }
  const old = String(existingText);
  const oldBom = old.startsWith(BOM);
  const oldBody = oldBom ? old.slice(1) : old;
  const eol = detectEol(oldBody);
  const body = toEol(incomingBody, eol);
  const bom = oldBom || incomingBom;
  return { text: `${bom ? BOM : ''}${body}`, bom, eol };
}

/**
 * Remove the `LINE<TAB>` prefix and the pagination footer that `read` adds, but only when every
 * non-empty line has that prefix. Ordinary text that happens to contain a number and a tab is
 * left alone.
 */
export function stripReadGutter(text) {
  const raw = String(text ?? '');
  if (!raw) return raw;
  const lines = raw.split(/\r?\n/);
  while (lines.length && /^\[Showing lines \d+-\d+ of \d+\..*\]$/.test(lines[lines.length - 1])) lines.pop();
  const nonEmpty = [];
  for (let i = 0; i < lines.length; i++) if (lines[i].length > 0) nonEmpty.push(i);
  if (!nonEmpty.length || nonEmpty.some(index => !/^\s*\d+\t/.test(lines[index]))) return raw;
  return lines.map(line => line.replace(/^\s*\d+\t/, '')).join('\n');
}

function normalizeWithMap(raw) {
  const starts = [];
  const ends = [];
  const chars = [];
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === '\r') {
      starts.push(i);
      chars.push('\n');
      if (raw[i + 1] === '\n') { ends.push(i + 2); i += 1; }
      else ends.push(i + 1);
    } else {
      starts.push(i);
      chars.push(c);
      ends.push(i + 1);
    }
  }
  return {
    text: chars.join(''),
    startAt: pos => (pos >= starts.length ? raw.length : starts[pos]),
    endAt: pos => (pos <= 0 ? 0 : (ends[pos - 1] ?? raw.length)),
  };
}

function occurrences(haystack, needle) {
  const spans = [];
  if (!needle) return spans;
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) break;
    spans.push({ start: at, end: at + needle.length });
    from = at + needle.length;
  }
  return spans;
}

function eolOccurrences(raw, needle) {
  const withMap = normalizeWithMap(raw);
  const normalizedNeedle = normalizeEol(needle);
  return occurrences(withMap.text, normalizedNeedle).map(span => ({
    start: withMap.startAt(span.start),
    end: withMap.endAt(span.end),
  }));
}

function lineOccurrences(raw, needle, transform) {
  const withMap = normalizeWithMap(raw);
  const lines = [];
  let at = 0;
  for (;;) {
    const next = withMap.text.indexOf('\n', at);
    const end = next < 0 ? withMap.text.length : next;
    lines.push({ text: withMap.text.slice(at, end), start: at, end });
    if (next < 0) break;
    at = next + 1;
  }
  const pattern = normalizeEol(needle).split('\n');
  while (pattern.length && pattern[pattern.length - 1] === '') pattern.pop();
  const wanted = pattern.map(transform);
  if (!wanted.length) return [];
  const spans = [];
  for (let i = 0; i + wanted.length <= lines.length; i++) {
    let matched = true;
    for (let j = 0; j < wanted.length; j++) {
      if (transform(lines[i + j].text) !== wanted[j]) { matched = false; break; }
    }
    if (!matched) continue;
    const first = lines[i];
    const last = lines[i + wanted.length - 1];
    spans.push({
      start: withMap.startAt(first.start),
      end: last.end > last.start ? withMap.endAt(last.end) : withMap.startAt(last.start),
    });
    i += wanted.length - 1;
  }
  return spans;
}

function unescapeLiteral(text) {
  return String(text ?? '').replace(/\\([nrt])/g, (_, char) => ({ n: '\n', r: '\r', t: '\t' }[char]));
}

function matchError(code, message, extra = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, extra);
  return error;
}

/** Dice similarity of two trimmed lines over neighbouring character pairs, 0 to 1. */
function lineSimilarity(a, b) {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (!left || !right) return 0;
  if (left === right) return 1;
  if (left.length < 2 || right.length < 2) return 0;
  const pairs = text => {
    const map = new Map();
    for (let i = 0; i < text.length - 1; i += 1) {
      const pair = text.slice(i, i + 2);
      map.set(pair, (map.get(pair) ?? 0) + 1);
    }
    return map;
  };
  const one = pairs(left);
  const two = pairs(right);
  let overlap = 0;
  let total = 0;
  for (const [pair, count] of one) { overlap += Math.min(count, two.get(pair) ?? 0); total += count; }
  for (const count of two.values()) total += count;
  return total ? (2 * overlap) / total : 0;
}

/** A short exact snippet from the file nearest to the missing text, or empty when nothing is close. */
function closestTextHint(body, needle) {
  const lines = normalizeEol(body).split('\n');
  const wanted = normalizeEol(stripReadGutter(needle)).split('\n').map(line => line.trim()).filter(line => line.length >= 4);
  if (!lines.length || !wanted.length) return '';
  const target = [...wanted].sort((a, b) => b.length - a.length)[0];
  let best = -1;
  let bestScore = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const score = lineSimilarity(lines[i], target);
    if (score > bestScore) { bestScore = score; best = i; }
  }
  if (best < 0 || bestScore < 0.5) return '';
  const snippet = lines.slice(Math.max(0, best - 1), Math.min(lines.length, best + 2)).join('\n');
  return `Closest text in the file at line ${best + 1}:\n${clipText(snippet, 400)}`;
}

function clipText(text, max) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Apply the precise fallback strategies in order and return the new body (without BOM) and
 * strategy name. Throws edit_no_match or edit_multiple_matches when no single unique match exists.
 */
export function applyPreciseEdit(rawBody, oldString, newString, { replaceAll = false } = {}) {
  const body = String(rawBody ?? '');
  const old = String(oldString ?? '');
  const next = String(newString ?? '');
  if (!old) throw matchError('invalid_arguments', 'The text to replace must not be empty.');
  const cleanOld = stripReadGutter(old);
  const cleanNew = stripReadGutter(next);
  const variants = [];
  const addVariant = (needle, replacement, label) => {
    if (!needle || variants.some(item => item.needle === needle && item.label === label)) return;
    variants.push({ needle, replacement, label });
  };
  addVariant(old, next, 'exact');
  addVariant(cleanOld, cleanNew, 'gutter');
  const escapedOld = unescapeLiteral(cleanOld);
  if (escapedOld !== cleanOld) addVariant(escapedOld, cleanNew, 'escape');

  const rawEol = detectEol(body);
  const replaceSpans = (spans, replacement, strategy) => {
    const text = toEol(replacement, rawEol).replace(/\r?\n$/, strategy === 'line' || strategy === 'whitespace' ? '' : '$&');
    const sorted = [...spans].sort((a, b) => a.start - b.start);
    let out = body;
    for (let i = sorted.length - 1; i >= 0; i--) {
      const span = sorted[i];
      out = `${out.slice(0, span.start)}${text}${out.slice(span.end)}`;
    }
    return { text: out, replacements: sorted.length, strategy };
  };

  const choose = (spans, replacement, strategy) => {
    if (!spans.length) return null;
    if (spans.length > 1 && !replaceAll) {
      throw matchError('edit_multiple_matches',
        `The text to replace appears ${spans.length} times. Make it unique or set replace_all.`,
        { count: spans.length });
    }
    return replaceSpans(spans, replacement, strategy);
  };

  // 1-2: exact bytes, then the same text with CRLF/LF differences ignored.
  for (const variant of variants) {
    const exact = occurrences(body, variant.needle);
    const result = choose(exact, variant.replacement, variant.label === 'exact' ? 'exact' : variant.label);
    if (result) return result;
    const eol = eolOccurrences(body, variant.needle);
    const eolResult = choose(eol, variant.replacement, variant.label === 'exact' ? 'eol' : `${variant.label}-eol`);
    if (eolResult) return eolResult;
  }

  // 3-4: whole lines with leading/trailing whitespace ignored, then runs of spaces/tabs collapsed.
  for (const variant of variants) {
    const trimmed = choose(lineOccurrences(body, variant.needle, line => line.trim()), variant.replacement, 'line');
    if (trimmed) return trimmed;
    const spaced = choose(lineOccurrences(body, variant.needle, line => line.trim().replace(/[ \t]+/g, ' ')), variant.replacement, 'whitespace');
    if (spaced) return spaced;
  }

  const hint = closestTextHint(body, old);
  throw matchError('edit_no_match',
    `The text to replace was not found.${hint ? ` ${hint}\n` : ' '}Read the file again and copy the exact text. Use a shorter old_string (one line or the buggy expression) if the whole block does not copy exactly. Line numbers from read and CRLF/LF line endings are handled automatically.`);
}

/** Stack of unclosed brackets in a snippet without template literals; null when it cannot be read safely. */
function plainBracketStack(source) {
  if (source.includes('`')) return null;
  const stack = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      const end = source.indexOf('\n', i + 2);
      i = end < 0 ? source.length : end;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      if (end < 0) return null;
      i = end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      i += 1;
      let closed = false;
      while (i < source.length) {
        if (source[i] === '\\') { i += 2; continue; }
        if (source[i] === ch) { i += 1; closed = true; break; }
        if (source[i] === '\n' || source[i] === '\r') return null;
        i += 1;
      }
      if (!closed) return null;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') { stack.push(ch); i += 1; continue; }
    if (ch === ')' || ch === ']' || ch === '}') {
      const open = { ')': '(', ']': '[', '}': '{' }[ch];
      if (stack[stack.length - 1] !== open) return null;
      stack.pop();
      i += 1;
      continue;
    }
    i += 1;
  }
  return stack;
}

/**
 * Candidate ways to close missing delimiters in a JavaScript snippet written by a local model
 * (a dropped trailing `)`, `}` or `]`, or a template literal closed before its `${` brace).
 * Only 1 to 3 closing characters are added; each candidate is a separate string and the caller
 * must check the whole file before accepting one.
 */
export function closerRepairCandidates(text) {
  const source = String(text ?? '');
  const candidates = [];
  const add = (next, added) => {
    if (next === source || !added || added.length > 3) return;
    if (!candidates.some(item => item.text === next)) candidates.push({ text: next, added });
  };
  const stack = plainBracketStack(source);
  if (stack && stack.length) {
    const closers = stack.map(open => ({ '(': ')', '[': ']', '{': '}' }[open])).reverse().join('');
    const positions = new Set();
    const term = /[;,]\s*$/.exec(source);
    if (term) {
      positions.add(term.index);
    } else {
      positions.add(source.length);
      positions.add(source.replace(/\s+$/, '').length);
    }
    for (const pos of positions) add(`${source.slice(0, pos)}${closers}${source.slice(pos)}`, closers);
  }
  const literal = /`[^`\r\n]*`/g;
  let match;
  while ((match = literal.exec(source))) {
    const chunk = match[0];
    const inner = chunk.slice(1, -1);
    let depth = 0;
    for (let i = 0; i < inner.length; i += 1) {
      if (inner[i] === '\\') { i += 1; continue; }
      if (inner[i] === '$' && inner[i + 1] === '{') { depth += 1; i += 1; continue; }
      if (inner[i] === '{') depth += 1;
      else if (inner[i] === '}') depth -= 1;
    }
    if (depth > 0) {
      const added = '}'.repeat(Math.min(depth, 3));
      const at = match.index + chunk.length - 1;
      add(`${source.slice(0, at)}${added}${source.slice(at)}`, added);
    }
  }
  return candidates;
}

/**
 * Return a short error when writing `nextText` would break a strict JSON file, else null.
 * JSON-with-comments files (tsconfig, jsconfig, VS Code settings) are left alone.
 */
export function strictJsonError(rel, existingText, nextText) {
  const path = String(rel ?? '').replace(/\\/g, '/');
  const lower = path.toLowerCase();
  if (!lower.endsWith('.json')) return null;
  const base = lower.split('/').pop();
  if (['tsconfig.json', 'jsconfig.json', 'devcontainer.json'].includes(base)
    || /(^|\/)(?:\.vscode|\.devcontainer)\//.test(lower)) return null;
  const oldText = existingText == null ? null : stripBom(String(existingText));
  if (base !== 'package.json' && oldText != null) {
    try { JSON.parse(oldText); } catch { return null; }
  }
  try {
    JSON.parse(stripBom(String(nextText ?? '')));
    return null;
  } catch (error) {
    return `the content is not valid JSON (${error?.message ?? 'parse error'})`;
  }
}
