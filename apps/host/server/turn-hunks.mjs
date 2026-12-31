/**
 * Line diff and change blocks (hunks) for one turn's files.
 *
 * This module is pure: it reads no file and writes no file. `diffFile` compares the text a file had before a turn
 * with the text it has after it, and returns hunks with 3 lines of context, split when at least 6 unchanged lines
 * separate two changes, so rejecting one hunk never touches another. `applyAccepted` rebuilds the final text from
 * the earlier text plus the accepted hunks: the result is exactly the sum of what the person kept.
 *
 * Text keeps its format: a Unicode BOM, CRLF or LF line endings and the presence or absence of a final newline are
 * taken from the file they came from. Lines are compared without their line ending. A file with a zero byte is
 * binary and is not split.
 *
 * Limits are the same as the restore points: 8 MB per file and 64 MB for the whole turn.
 */
export const HUNK_CONTEXT = 3;
/** Two changes with fewer unchanged lines between them than this stay in one hunk. */
export const HUNK_SEPARATION = 6;
export const HUNK_MAX_BYTES = 8 * 1024 * 1024;
export const HUNK_MAX_TOTAL_BYTES = 64 * 1024 * 1024;
/** The same cap `restoreTurn` uses for the points of one turn. */
export const HUNK_MAX_POINTS = 200;

const MAX_LCS_CELLS = 4_000_000;

/** True when the bytes look binary (a zero byte). */
export function isBinary(value) {
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(String(value ?? ''), 'utf8');
  return buffer.includes(0);
}

/** Split text into its format (BOM, line ending, final newline) and its lines without endings. */
export function parseText(value) {
  let text = Buffer.isBuffer(value) ? value.toString('utf8') : String(value ?? '');
  const bom = text.startsWith('\uFEFF');
  if (bom) text = text.slice(1);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  if (!text) return { bom, eol, lines: [], finalNewline: false };
  const finalNewline = text.endsWith('\n');
  const lines = text.split(/\r?\n/);
  if (finalNewline) lines.pop();
  return { bom, eol, lines, finalNewline };
}

/** Join lines back into text with the given format. An empty list is the empty text. */
export function formatText({ bom = false, eol = '\n', lines = [], finalNewline = false }) {
  if (!lines.length) return '';
  return `${bom ? '\uFEFF' : ''}${lines.join(eol)}${finalNewline ? eol : ''}`;
}

/** LCS diff of two line lists, returning `eq`, `del` and `ins` operations with indices into each list. */
function middleOps(a, b) {
  const n = a.length, m = b.length;
  if (!n && !m) return [];
  if (!n) return b.map((_, j) => ({ type: 'ins', newIndex: j }));
  if (!m) return a.map((_, i) => ({ type: 'del', oldIndex: i }));
  if (n * m > MAX_LCS_CELLS) {
    // Too large for a table: one block that replaces the middle. Still correct and deterministic.
    return [
      ...a.map((_, i) => ({ type: 'del', oldIndex: i })),
      ...b.map((_, j) => ({ type: 'ins', newIndex: j })),
    ];
  }
  const width = m + 1;
  const dp = new Int32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i * width + j] = a[i] === b[j]
        ? dp[(i + 1) * width + j + 1] + 1
        : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
  const ops = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push({ type: 'eq', oldIndex: i, newIndex: j }); i++; j++; }
    else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) { ops.push({ type: 'del', oldIndex: i }); i++; }
    else { ops.push({ type: 'ins', newIndex: j }); j++; }
  }
  while (i < n) ops.push({ type: 'del', oldIndex: i++ });
  while (j < m) ops.push({ type: 'ins', newIndex: j++ });
  return ops;
}

/** Line operations for two normalized line lists, trimming the common start and end first. */
export function diffLines(oldLines, newLines) {
  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start++;
  let oldEnd = oldLines.length, newEnd = newLines.length;
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) { oldEnd--; newEnd--; }
  const ops = [];
  for (let i = 0; i < start; i++) ops.push({ type: 'eq', oldIndex: i, newIndex: i });
  for (const op of middleOps(oldLines.slice(start, oldEnd), newLines.slice(start, newEnd))) {
    ops.push(op.type === 'del'
      ? { type: 'del', oldIndex: op.oldIndex + start }
      : op.type === 'ins'
        ? { type: 'ins', newIndex: op.newIndex + start }
        : { type: 'eq', oldIndex: op.oldIndex + start, newIndex: op.newIndex + start });
  }
  const suffix = oldLines.length - oldEnd;
  for (let k = 0; k < suffix; k++) ops.push({ type: 'eq', oldIndex: oldEnd + k, newIndex: newEnd + k });
  return ops;
}

/**
 * Build hunks from line operations. Each hunk has a stable id (`h1`, `h2`, ...), 0-based start offsets and counts
 * (`oldStart`, `oldCount`, `newStart`, `newCount`) and its lines with 1-based line numbers (`ctx`, `del` or `add`).
 */
export function hunksFromOps(ops, oldLines, newLines) {
  const changeIndexes = [];
  for (let index = 0; index < ops.length; index++)
    if (ops[index].type !== 'eq') changeIndexes.push(index);
  if (!changeIndexes.length) return [];

  // Group contiguous changes, then merge blocks whose gap of unchanged lines is smaller than HUNK_SEPARATION.
  const blocks = [];
  for (const index of changeIndexes) {
    const lastBlock = blocks.at(-1);
    if (lastBlock && lastBlock.last === index - 1) lastBlock.last = index;
    else blocks.push({ first: index, last: index });
  }
  const groups = [];
  for (const block of blocks) {
    const previous = groups.at(-1);
    if (previous && block.first - previous.last - 1 < HUNK_SEPARATION) previous.last = block.last;
    else groups.push({ ...block });
  }

  // Counts of old and new lines before each operation, for the hunk start offsets.
  const oldBefore = new Int32Array(ops.length + 1);
  const newBefore = new Int32Array(ops.length + 1);
  for (let index = 0; index < ops.length; index++) {
    const op = ops[index];
    oldBefore[index + 1] = oldBefore[index] + (op.type === 'eq' || op.type === 'del' ? 1 : 0);
    newBefore[index + 1] = newBefore[index] + (op.type === 'eq' || op.type === 'ins' ? 1 : 0);
  }

  const hunks = [];
  for (const group of groups) {
    const start = Math.max(0, group.first - HUNK_CONTEXT);
    const end = Math.min(ops.length - 1, group.last + HUNK_CONTEXT);
    const lines = [];
    let oldCount = 0, newCount = 0;
    for (let index = start; index <= end; index++) {
      const op = ops[index];
      if (op.type === 'eq') {
        lines.push({ kind: 'ctx', text: oldLines[op.oldIndex], oldLine: op.oldIndex + 1, newLine: op.newIndex + 1 });
        oldCount++;
        newCount++;
      }
      else if (op.type === 'del') {
        lines.push({ kind: 'del', text: oldLines[op.oldIndex], oldLine: op.oldIndex + 1, newLine: null });
        oldCount++;
      }
      else {
        lines.push({ kind: 'add', text: newLines[op.newIndex], oldLine: null, newLine: op.newIndex + 1 });
        newCount++;
      }
    }
    hunks.push({
      id: `h${hunks.length + 1}`,
      oldStart: oldBefore[start],
      oldCount,
      newStart: newBefore[start],
      newCount,
      lines,
    });
  }
  return hunks;
}

/**
 * Diff two texts. `before` and `after` are Buffers or strings. Returns `{ status, hunks, format }`, where status is
 * `changed`, `added` or `removed` (an empty text on one side means the file is absent there).
 */
export function diffFile({ before = '', after = '', beforeExisted = true, afterExisted = true } = {}) {
  const beforeDoc = parseText(before);
  const afterDoc = parseText(after);
  const oldLines = beforeExisted ? beforeDoc.lines : [];
  const newLines = afterExisted ? afterDoc.lines : [];
  const ops = diffLines(oldLines, newLines);
  const hunks = hunksFromOps(ops, oldLines, newLines);
  const status = !beforeExisted ? 'added' : !afterExisted ? 'removed' : 'changed';
  return { status, hunks, format: afterExisted ? afterDoc : beforeDoc };
}

/**
 * Rebuild the final text from the earlier text and the accepted hunks. Every hunk id in `acceptedIds` is kept;
 * all others keep the earlier lines. `format` is the text format of a new file (its BOM, line ending and final
 * newline); when it is absent the earlier text's format is used.
 */
export function applyAccepted(before, hunks, acceptedIds, format = null) {
  const baseDoc = parseText(before);
  const kept = new Set(Array.isArray(acceptedIds) ? acceptedIds.map(String) : []);
  const baseLines = baseDoc.lines;
  const out = [];
  let cursor = 0;
  const ordered = [...(hunks ?? [])].sort((a, b) => a.oldStart - b.oldStart);
  for (const hunk of ordered) {
    const start = Math.max(0, Math.min(baseLines.length, hunk.oldStart));
    for (; cursor < start; cursor++) out.push(baseLines[cursor]);
    if (kept.has(String(hunk.id))) {
      for (const line of hunk.lines ?? [])
        if (line.kind === 'ctx' || line.kind === 'add') out.push(line.text);
    }
    else {
      for (let index = 0; index < hunk.oldCount; index++) out.push(baseLines[start + index] ?? '');
    }
    cursor = start + hunk.oldCount;
  }
  for (; cursor < baseLines.length; cursor++) out.push(baseLines[cursor]);
  const shape = format ?? baseDoc;
  return formatText({ bom: shape.bom, eol: shape.eol, lines: out, finalNewline: shape.finalNewline });
}
