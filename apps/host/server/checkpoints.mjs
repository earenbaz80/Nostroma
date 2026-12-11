/**
 * Restore points for the files the assistant changes.
 *
 * The approval gate (server/agent/plugins/nostroma-gate.mjs) copies a file before a `write` or `edit` call, under the
 * Harness session that made the call. This module lists those copies for a Nostroma chat and puts them back. It never
 * creates a restore point itself: only the gate does, so this file cannot copy a whole project by accident.
 *
 * A copy set is one folder with `meta.json` and one `blob` per file. A file that did not exist before the call is
 * recorded as `existed: false`; restoring it removes the file the assistant created. The gate keeps a small number of
 * sets per session and skips a file larger than its own limit.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';

export const CHECKPOINT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;

export function sessionForChat(sessionsFile, chatId) {
  if (!sessionsFile || !existsSync(sessionsFile)) return null;
  try {
    const map = JSON.parse(readFileSync(sessionsFile, 'utf8'));
    const found = map?.[String(chatId ?? '')];
    return typeof found?.sessionId === 'string' ? found.sessionId : null;
  } catch { return null; }
}

function readMeta(root, id) {
  if (!CHECKPOINT_ID.test(String(id ?? ''))) return null;
  try {
    const meta = JSON.parse(readFileSync(join(root, id, 'meta.json'), 'utf8'));
    if (!meta || !Array.isArray(meta.files)) return null;
    return meta;
  } catch { return null; }
}

/**
 * @param {{dir:string, sessionsFile:string|null, chatId:string}} input
 * @returns {Array<{id:string, at:string|null, sessionId:string, files:{path:string,name:string,existed:boolean,size:number|null}[], bytes:number}>}
 */
export function listCheckpoints({ dir, sessionsFile, chatId }) {
  const sessionId = sessionForChat(sessionsFile, chatId);
  if (!sessionId) return [];
  const root = join(dir, sessionId);
  if (!existsSync(root)) return [];
  const out = [];
  for (const id of readdirSync(root)) {
    if (!CHECKPOINT_ID.test(id)) continue;
    const meta = readMeta(root, id);
    if (!meta) continue;
    let bytes = 0;
    const files = meta.files.filter(file => file && typeof file.path === 'string' && (file.existed === false || typeof file.stored === 'string')).map(file => {
      const stored = Number(file.bytes) || 0;
      bytes += stored;
      return {
        path: file.path,
        name: String(file.path).split(/[\\/]/).filter(Boolean).at(-1) ?? file.path,
        existed: file.existed !== false,
        size: Number.isFinite(Number(file.size)) ? Number(file.size) : (file.existed === false ? 0 : stored),
      };
    });
    if (!files.length) continue;
    out.push({ id, at: typeof meta.at === 'string' ? meta.at : null, sessionId, files, bytes });
  }
  out.sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')) || b.id.localeCompare(a.id));
  return out.slice(0, 20);
}

/**
 * Put the selected files back. With no `files`, every file in the set goes back.
 * @returns {{restored:number, removed:number, files:string[]}}
 */
export function restoreCheckpoint({ dir, sessionsFile, chatId, checkpointId, files = null }) {
  const sessionId = sessionForChat(sessionsFile, chatId);
  if (!sessionId) throw new Error('This chat has no restore points.');
  const root = join(dir, sessionId);
  const meta = readMeta(root, checkpointId);
  if (!meta) throw new Error('That restore point is no longer there.');
  const wanted = Array.isArray(files) && files.length ? new Set(files.map(String)) : null;
  let restored = 0, removed = 0;
  const touched = [];
  for (const file of meta.files) {
    if (!file || typeof file.path !== 'string' || !isAbsolute(file.path)) continue;
    if (wanted && !wanted.has(file.path)) continue;
    if (file.existed === false) {
      try { if (existsSync(file.path)) { rmSync(file.path, { force: true }); removed++; touched.push(file.path); } } catch { /* a file the person moved is already gone */ }
      continue;
    }
    const blob = join(root, String(checkpointId), String(file.stored ?? 'blob'));
    if (!existsSync(blob)) continue;
    try {
      mkdirSync(dirname(file.path), { recursive: true });
      copyFileSync(blob, file.path);
      restored++;
      touched.push(file.path);
    } catch (error) {
      throw new Error(`“${file.path.split(/[\\/]/).filter(Boolean).at(-1)}” could not be put back: ${error.message}`);
    }
  }
  if (!restored && !removed) throw new Error('Nothing in that restore point could be put back.');
  return { restored, removed, files: touched };
}

/** The bytes a set occupies, for the screen's one-line summary. */
export function checkpointBytes(dir, sessionId, id) {
  try { return statSync(join(dir, sessionId, id)).size; } catch { return 0; }
}
