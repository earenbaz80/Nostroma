/**
 * Result budgets, spill files and turn-budget pruning for Nostroma's own agent loop.
 *
 * One tool result over 100,000 characters is written in full to
 * `<dataDir>/agent/own/spill/<sessionId>/<callId>.txt` before the model or card sees it. The
 * result becomes a 4,000-character preview (roughly 40% head and 60% tail) with a note and the
 * spill path. When a turn's results exceed 200,000 characters, the oldest results are replaced by
 * a one-line pointer or a truncation note before the next model call.
 */
import { chmodSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const RESULT_LIMIT = 100_000;
export const TURN_LIMIT = 200_000;
export const PREVIEW_CHARS = 4_000;
export const PREVIEW_HEAD_RATIO = 0.4;
export const SPILL_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const RESULT_LIMIT_MIN = 8_000;
export const TURN_LIMIT_MIN = 20_000;
export const CHARS_PER_TOKEN = 4;
export const RESULT_BUDGET_RATIO = 0.10;
export const TURN_BUDGET_RATIO = 0.25;

/**
 * Scale result and turn limits to the model window in tokens, keeping the existing 100k/200k
 * caps and floors for small windows. A missing or non-positive window uses the defaults.
 */
export function budgetLimits(windowTokens) {
  const window = Number(windowTokens);
  if (!Number.isFinite(window) || window <= 0) {
    return { resultLimit: RESULT_LIMIT, turnLimit: TURN_LIMIT, previewChars: PREVIEW_CHARS };
  }
  const windowChars = window * CHARS_PER_TOKEN;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, Math.floor(value)));
  const resultLimit = clamp(windowChars * RESULT_BUDGET_RATIO, RESULT_LIMIT_MIN, RESULT_LIMIT);
  const turnLimit = clamp(windowChars * TURN_BUDGET_RATIO, TURN_LIMIT_MIN, TURN_LIMIT);
  return { resultLimit, turnLimit, previewChars: Math.min(PREVIEW_CHARS, resultLimit) };
}

/** Safe single path segment: no separators, no traversal, no device-name colon. */
export function safeSegment(value, fallback = '_') {
  const text = String(value ?? '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '_').slice(0, 120);
  return text || fallback;
}

export function spillRoot(dataDir) {
  return join(String(dataDir ?? ''), 'agent', 'own', 'spill');
}

export function spillDir(dataDir, sessionId) {
  return join(spillRoot(dataDir), safeSegment(sessionId));
}

export function spillPath(dataDir, sessionId, callId) {
  return join(spillDir(dataDir, sessionId), `${safeSegment(callId)}.txt`);
}

/** Write the full output with private permissions and return its path. */
export function writeSpill(dataDir, sessionId, callId, content) {
  const dir = spillDir(dataDir, sessionId);
  const path = join(dir, `${safeSegment(callId)}.txt`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(path, String(content ?? ''), { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(dir, 0o700);
    chmodSync(path, 0o600);
  } catch { /* Windows may not support POSIX modes */ }
  return path;
}

/**
 * Bounded preview for an oversized result: at most PREVIEW_CHARS characters in total, with the
 * first 40% and last 60% of the remaining room around a shortened note and the spill path.
 */
export function previewText(content, path = null, previewChars = PREVIEW_CHARS) {
  const raw = String(content ?? '');
  const limit = Number.isFinite(previewChars) && previewChars > 0 ? Math.floor(previewChars) : PREVIEW_CHARS;
  const note = path
    ? `\n\n[output was shortened; full output saved at ${path}]\n\n`
    : '\n\n[output was shortened; the full output could not be saved]\n\n';
  if (raw.length <= limit) return raw;
  const room = Math.max(0, limit - note.length);
  if (room === 0) return note.slice(0, limit);
  const head = Math.floor(room * PREVIEW_HEAD_RATIO);
  const tail = room - head;
  return `${raw.slice(0, head)}${note}${raw.slice(-tail)}`;
}

/**
 * Bound one tool result string. Returns the text for the model and card, the original character
 * count for turn accounting, and the spill path when the full output was saved.
 */
export function shapeToolResult(content, {
  dataDir, sessionId, callId, resultLimit = RESULT_LIMIT, previewChars = PREVIEW_CHARS,
} = {}) {
  const raw = String(content ?? '');
  const limit = Number.isFinite(resultLimit) && resultLimit > 0 ? Math.floor(resultLimit) : RESULT_LIMIT;
  const preview = Number.isFinite(previewChars) && previewChars > 0
    ? Math.min(Math.floor(previewChars), limit)
    : Math.min(PREVIEW_CHARS, limit);
  if (raw.length <= limit) {
    return { content: raw, chars: raw.length, spillPath: null, spilled: false };
  }
  let path = null;
  try {
    path = writeSpill(dataDir, sessionId, callId, raw);
  } catch {
    path = null;
  }
  return { content: previewText(raw, path, preview), chars: raw.length, spillPath: path, spilled: !!path };
}

/**
 * Replace the oldest full results in the conversation until the turn's tool-output total fits.
 * Only tool message content changes; assistant tool-call/result message pairs stay intact.
 */
export function pruneTurnResults(entries, limit = TURN_LIMIT) {
  const list = Array.isArray(entries) ? entries : [];
  let total = list.reduce((sum, entry) => sum + (entry.pruned ? 0 : (Number(entry.chars) || 0)), 0);
  const pruned = [];
  if (total <= limit) return { total, pruned };
  for (const entry of list) {
    if (total <= limit) break;
    if (entry.pruned || !entry.message) continue;
    const chars = Number(entry.chars) || 0;
    entry.pruned = true;
    total -= chars;
    entry.message.content = entry.spillPath
      ? `[output moved to spill file: ${entry.spillPath}]`
      : `[tool output omitted to keep this turn within its budget: ${chars} characters]`;
    pruned.push(entry);
  }
  return { total, pruned };
}

/** Remove one chat's spill folder. Never throws. */
export function removeSpill(dataDir, sessionId) {
  try {
    rmSync(spillDir(dataDir, sessionId), { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

/** Remove spill files older than the retention age. Never throws. */
export function pruneSpills(dataDir, { maxAgeMs = SPILL_MAX_AGE_MS, now = Date.now() } = {}) {
  const root = spillRoot(dataDir);
  let sessions = [];
  try { sessions = readdirSync(root, { withFileTypes: true }); } catch { return 0; }
  let removed = 0;
  for (const session of sessions) {
    if (!session.isDirectory()) continue;
    const dir = join(root, session.name);
    let files = [];
    try { files = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    let left = 0;
    for (const file of files) {
      if (!file.isFile()) { left += 1; continue; }
      const full = join(dir, file.name);
      try {
        const info = statSync(full);
        if (now - info.mtimeMs > maxAgeMs) {
          rmSync(full, { force: true });
          removed += 1;
        } else {
          left += 1;
        }
      } catch { /* vanished or unreadable: leave it */ }
    }
    if (left === 0) {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
    }
  }
  return removed;
}
