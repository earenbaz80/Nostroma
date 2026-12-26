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

  throw matchError('edit_no_match',
    'The text to replace was not found. Read the file again and copy the exact text. Line numbers from read and CRLF/LF line endings are handled automatically.');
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
