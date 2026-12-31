/**
 * Restore points for the files the assistant changes.
 *
 * The approval gate (server/agent/plugins/nostroma-gate.mjs) copies a file before a `write`, an `edit` or a shell
 * command that removes or overwrites files, under the Harness session that made the call. This module lists those
 * copies for a Nostroma chat and puts them back. It never creates a restore point itself: only the gate does, so this
 * file cannot copy a whole project by accident.
 *
 * A copy set is one folder with `meta.json` and one `blob` per file. A file that did not exist before the call is
 * recorded as `existed: false`; restoring it removes the file the assistant created. The gate keeps a small number of
 * sets per session and skips a file larger than the shared limit.
 *
 * A restore copies the selected files as they are first. That undo copy is kept beside the points, so the page can offer
 * Undo after the notice is gone. If a restore stops after changing some files, its error carries the copy's id, so those
 * files can still be put back. One turn can make several points; restoring a turn uses the oldest record of every file,
 * so a file made and then edited in the same turn is removed as one.
 */
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { shellDeleteTargets } from './shell-deletes.mjs';
import { HUNK_MAX_POINTS, applyAccepted, diffFile, isBinary, parseText } from './turn-hunks.mjs';

export const CHECKPOINT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
/** The gate's target. It may keep more when it cannot mark a cut safely. */
export const CHECKPOINT_KEEP = 12;
/** The largest single file a restore point or its undo copy saves. */
export const CHECKPOINT_MAX_BYTES = 8 * 1024 * 1024;
/** All files in one restore point or undo copy must fit in this total. */
export const CHECKPOINT_MAX_TOTAL_BYTES = 64 * 1024 * 1024;
/** The undo copy uses the same limits; these names are kept for existing callers. */
export const UNDO_MAX_BYTES = CHECKPOINT_MAX_BYTES;
export const UNDO_TOTAL_MAX_BYTES = CHECKPOINT_MAX_TOTAL_BYTES;

/** A restore leaves one undo copy. Its name starts with this prefix, which also keeps it out of the point list. */
const UNDO_PREFIX = 'backup-';
/** Where the gate records the newest point it deleted, so a cut turn can be marked incomplete. */
const PRUNED_DIR = '.pruned';

/** The last part of a Windows or POSIX path, for a message or a file row. */
const baseName = path => String(path).split(/[\\/]/).filter(Boolean).at(-1) ?? String(path);

export function sessionForChat(sessionsFile, chatId) {
  const files = (Array.isArray(sessionsFile) ? sessionsFile : [sessionsFile]).filter(file => typeof file === 'string' && file);
  for (const file of files) {
    if (!existsSync(file)) continue;
    try {
      const map = JSON.parse(readFileSync(file, 'utf8'));
      const found = map?.[String(chatId ?? '')];
      if (typeof found?.sessionId === 'string') return found.sessionId;
    } catch { /* try the next session file */ }
  }
  return null;
}

const CHECKPOINT_SHELL_TOOLS = new Set(['bash', 'pwsh']);
const CHECKPOINT_MAX_FILES = 2000;

/**
 * Copy the files a write, edit or shell command is about to change, before it runs, under the
 * chat's session id. Used by the own loop (the Harness gate has its own copy of this logic).
 * A new file is recorded as absent, so a restore removes it. A file too large to copy is recorded
 * without a copy in the best-effort mode. `prepareCheckpoint` is the fail-closed form: any skipped,
 * truncated, unreadable, uncopyable or unwritable file means no restore point exists and the caller
 * must not make the change.
 * @returns {string|null} the new restore point's id, or null when nothing was copied
 */
export function snapshotBeforeCall(options = {}) {
  const result = snapshotInternal({ ...options, strict: false });
  return result.ok ? result.id : null;
}

/**
 * Fail-closed restore point for an edit: returns { ok: true, id } only when every target was
 * recorded and copied (or was absent before the change). Never throws.
 * @returns {{ok:true, id:string} | {ok:false, reason:string}}
 */
export function prepareCheckpoint(options = {}) {
  return snapshotInternal({ ...options, strict: true });
}

function snapshotInternal({ dir, sessionId, workspace = null, name, args, strict = false } = {}) {
  const fail = reason => ({ ok: false, reason });
  if (!dir || !sessionId) {
    return strict
      ? fail('No session is recorded for this chat, so no restore point can be made.')
      : { ok: true, id: null };
  }
  let folder = null;
  try {
    const callArgs = args && typeof args === 'object' ? args : {};
    const workdir = workspace ?? process.cwd();
    const targets = [];
    let allowMissing = false;
    if (name === 'write' || name === 'edit') {
      const raw = callArgs.file_path ?? callArgs.path;
      if (!raw) return strict
        ? fail('The file path is missing, so no restore point can be made.')
        : { ok: true, id: null };
      targets.push(resolve(workdir, String(raw)));
      allowMissing = true;
    } else if (CHECKPOINT_SHELL_TOOLS.has(String(name))) {
      const command = String(callArgs.command ?? '');
      if (!command.trim()) return strict
        ? fail('The shell command is empty, so no restore point can be made.')
        : { ok: true, id: null };
      allowMissing = true;
      const shellCwd = typeof callArgs.workdir === 'string' ? resolve(workdir, callArgs.workdir)
        : typeof callArgs.cwd === 'string' ? resolve(workdir, callArgs.cwd) : workdir;
      targets.push(...shellDeleteTargets(command, shellCwd));
      if (!targets.length) return strict
        ? fail('The shell command did not name a file that can be checkpointed.')
        : { ok: true, id: null };
    } else return strict ? fail('This tool does not change files, so it has no restore point.') : { ok: true, id: null };

    const files = [];
    const problems = [];
    const seen = new Set();
    const budget = { bytes: 0 };
    const pathKey = value => (process.platform === 'win32' ? resolve(value).toLowerCase() : resolve(value));
    const skip = (absolute, reason) => {
      if (strict) { problems.push(reason); return; }
      files.push({ path: absolute, existed: true, size: 0, bytes: 0, skipped: reason });
    };
    const add = path => {
      const absolute = resolve(path);
      if (absolute === resolve(dirname(absolute))) return;
      const key = pathKey(absolute);
      if (seen.has(key)) return;
      seen.add(key);
      let stat = null;
      try { stat = lstatSync(absolute); } catch { stat = null; }
      if (!stat) {
        if (allowMissing) files.push({ path: absolute, existed: false, size: 0, bytes: 0 });
        return;
      }
      if (stat.isSymbolicLink()) {
        if (strict) problems.push(`${baseName(absolute)} is a symbolic link, so it cannot be checkpointed.`);
        return;
      }
      if (stat.isFile()) {
        if (stat.size > CHECKPOINT_MAX_BYTES) {
          if (strict) problems.push(`${baseName(absolute)} is larger than the ${CHECKPOINT_MAX_BYTES / (1024 * 1024)} MB checkpoint limit, so it cannot be saved before the change.`);
          else files.push({ path: absolute, existed: true, size: stat.size, bytes: 0, skipped: 'too large' });
          return;
        }
        if (budget.bytes + stat.size > CHECKPOINT_MAX_TOTAL_BYTES) {
          skip(absolute, `The files in this change are larger than the ${CHECKPOINT_MAX_TOTAL_BYTES / (1024 * 1024)} MB checkpoint limit.`);
          return;
        }
        if (files.length >= CHECKPOINT_MAX_FILES) {
          if (strict) problems.push(`The change touches more than ${CHECKPOINT_MAX_FILES} files, so it cannot be checkpointed.`);
          else files.push({ path: absolute, existed: true, size: stat.size, bytes: 0, skipped: 'too large' });
          return;
        }
        files.push({ path: absolute, existed: true, size: stat.size, bytes: stat.size });
        budget.bytes += stat.size;
        return;
      }
      if (!stat.isDirectory()) return;
      if (files.length >= CHECKPOINT_MAX_FILES) {
        if (strict) problems.push(`The change touches more than ${CHECKPOINT_MAX_FILES} files, so it cannot be checkpointed.`);
        return;
      }
      let entries = [];
      try { entries = readdirSync(absolute, { withFileTypes: true }); }
      catch (error) {
        if (strict) problems.push(`${baseName(absolute)} could not be read for the restore point: ${error?.message ?? error}`);
        return;
      }
      for (const entry of entries) {
        add(join(absolute, entry.name));
        if (strict && problems.length) return;
      }
    };
    for (const target of targets) {
      add(target);
      if (strict && problems.length) break;
    }
    if (problems.length) return fail(problems[0]);
    if (!files.length) return strict
      ? fail('Nothing could be recorded in a restore point, so the change was not made.')
      : { ok: true, id: null };

    const at = new Date().toISOString();
    const id = `${at.replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 6)}`;
    folder = join(dir, sessionId, id);
    mkdirSync(folder, { recursive: true });
    let copyProblem = null;
    files.forEach((file, index) => {
      if (!file.bytes) return;
      const stored = files.length === 1 ? 'blob' : `blob-${index}`;
      try { copyFileSync(file.path, join(folder, stored)); file.stored = stored; }
      catch (error) {
        if (strict) {
          copyProblem ??= `${baseName(file.path)} could not be copied for the restore point: ${error?.message ?? error}`;
          file.bytes = 0;
          file.skipped = 'could not copy';
        } else { file.bytes = 0; file.skipped = 'could not copy'; }
      }
    });
    if (copyProblem) {
      try { rmSync(folder, { recursive: true, force: true }); } catch { /* keep the reason */ }
      return fail(copyProblem);
    }
    if (strict && files.some(file => file.skipped)) {
      try { rmSync(folder, { recursive: true, force: true }); } catch { /* keep the reason */ }
      return fail(files.find(file => file.skipped)?.skipped === 'could not copy'
        ? 'A file could not be copied for the restore point.'
        : 'A file could not be saved in the restore point.');
    }
    writeFileSync(join(folder, 'meta.json'), JSON.stringify({ at, sessionId, files }, null, 2));
    pruneCheckpoints({ dir, sessionId });
    return { ok: true, id };
  } catch (error) {
    if (folder && strict) { try { rmSync(folder, { recursive: true, force: true }); } catch { /* best effort */ } }
    return strict ? fail(`No restore point could be made: ${error?.message ?? error}`) : { ok: true, id: null };
  }
}

/** The time of a point, from its meta or from the timestamp in its folder name. */
function pointTime(dir, sessionId, id) {
  const meta = readMeta(join(dir, sessionId), id);
  if (typeof meta?.at === 'string' && Number.isFinite(Date.parse(meta.at))) return meta.at;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/.exec(id);
  return match ? `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}.${match[7]}Z` : null;
}

/**
 * Keep the newest `keep` points. The newest deleted point goes into a marker first: the page uses it to mark a turn
 * whose older points are gone. If the marker cannot be written, or no deleted point has a time, nothing is deleted.
 * @returns {{pruned:string[], at:string|null}}
 */
export function pruneCheckpoints({ dir, sessionId, keep = CHECKPOINT_KEEP }) {
  const root = join(dir, sessionId);
  if (!existsSync(root)) return { pruned: [], at: null };
  const limit = Number.isFinite(keep) ? Math.max(0, Math.floor(keep)) : CHECKPOINT_KEEP;
  const all = readdirSync(root).filter(name => !name.startsWith(UNDO_PREFIX)).sort();
  const pruned = all.slice(0, Math.max(0, all.length - limit));
  if (!pruned.length) return { pruned: [], at: null };
  const times = pruned.map(id => pointTime(dir, sessionId, id)).filter(Boolean).sort();
  if (!times.length) return { pruned: [], at: null };
  const at = times.at(-1);
  const marker = join(dir, PRUNED_DIR, `${sessionId}.json`);
  let oldAt = null;
  try {
    const old = JSON.parse(readFileSync(marker, 'utf8'));
    if (typeof old?.at === 'string' && Number.isFinite(Date.parse(old.at))) oldAt = old.at;
  } catch { /* no earlier cut */ }
  const newest = oldAt && Date.parse(oldAt) > Date.parse(at) ? oldAt : at;
  try {
    mkdirSync(dirname(marker), { recursive: true });
    writeFileSync(marker, JSON.stringify({ at: newest }, null, 2));
    JSON.parse(readFileSync(marker, 'utf8')); // prove it is readable before a point is deleted
  } catch { return { pruned: [], at: null }; }
  for (const id of pruned) {
    try { rmSync(join(root, id), { recursive: true, force: true }); } catch { /* the marker stays; the point is safer */ }
  }
  return { pruned, at: newest };
}

/**
 * The newest point the gate deleted for this chat, or null. The gate writes this before it deletes, so a turn whose
 * older points are gone can be marked incomplete instead of offered as a whole turn.
 * @returns {{at:string}|null}
 */
export function retentionForChat({ dir, sessionsFile, chatId }) {
  const sessionId = sessionForChat(sessionsFile, chatId);
  if (!sessionId) return null;
  try {
    const meta = JSON.parse(readFileSync(join(dir, PRUNED_DIR, `${sessionId}.json`), 'utf8'));
    if (typeof meta?.at !== 'string' || !Number.isFinite(Date.parse(meta.at))) return null;
    return { at: meta.at };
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
 * A stored copy that is there and has the size the point recorded. A skipped file has no copy; a missing or truncated
 * copy is not safe to put back, so both return null.
 * @returns {{blob:string, size:number}|null}
 */
function storedCopy(root, id, file) {
  if (!file || file.existed === false || typeof file.stored !== 'string') return null;
  let expected = null;
  for (const value of [file.size, file.bytes]) {
    if (value === null || value === undefined || value === '') continue;
    const size = Number(value);
    if (Number.isFinite(size) && size >= 0) { expected = size; break; }
  }
  if (expected === null) return null;
  const blob = join(root, String(id), file.stored);
  try {
    const stat = lstatSync(blob);
    return stat.isFile() && stat.size === expected ? { blob, size: stat.size } : null;
  } catch { return null; }
}

/** The first words of a message, for the line that names a turn. */
function turnTitle(content) {
  const line = String(content ?? '').split(/\r?\n/).find(text => text.trim()) ?? '';
  return line.replace(/\s+/g, ' ').trim().slice(0, 100);
}

/**
 * The person's messages as turn starts. A reply belongs to the last message the person sent before its restore points
 * were made, so points need no extra field in their copy set and old points still group correctly.
 * @param {Array<{id?:string, role?:string, content?:string, at?:string}>} messages
 * @returns {Array<{id:string, at:string, title:string}>}
 */
export function turnsFromMessages(messages) {
  const turns = [];
  for (const message of Array.isArray(messages) ? messages : []) {
    if (message?.role !== 'user') continue;
    const time = Date.parse(String(message.at ?? ''));
    if (!Number.isFinite(time)) continue;
    turns.push({
      id: String(message.id ?? `turn-${turns.length}`),
      at: new Date(time).toISOString(),
      title: turnTitle(message.content),
    });
  }
  return turns;
}

/** The turn a point belongs to: the last person's message before it. */
export function turnForPoint(at, turns) {
  const time = Date.parse(String(at ?? ''));
  if (!Number.isFinite(time) || !Array.isArray(turns)) return null;
  let found = null;
  for (const turn of turns) {
    const start = Date.parse(String(turn?.at ?? ''));
    if (!Number.isFinite(start)) continue;
    if (start > time) break;
    found = turn;
  }
  return found;
}

/**
 * Copy the files as they are now, before a restore changes them. A file that is absent is recorded as absent, so undoing
 * the restore removes the file the restore put there. There is only one undo copy: a new restore replaces the old one.
 * @param {{dir:string, sessionId:string, paths:string[], at:string, maxTotalBytes?:number}} input
 * @returns {string} the copy's id
 */
function createUndoCopy({ dir, sessionId, paths, at, maxTotalBytes = CHECKPOINT_MAX_TOTAL_BYTES }) {
  const id = `${UNDO_PREFIX}${at.replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 6)}`;
  const folder = join(dir, sessionId, id);
  const files = [];
  let copiedBytes = 0;
  for (const path of paths) {
    if (!isAbsolute(path)) continue;
    let stat = null;
    try { stat = lstatSync(path); } catch { stat = null; }
    if (!stat) {
      files.push({ path, existed: false, size: 0, bytes: 0 });
      continue;
    }
    if (!stat.isFile()) {
      try { rmSync(folder, { recursive: true, force: true }); } catch { /* a folder that was never made is already gone */ }
      throw new Error(`“${baseName(path)}” is not a regular file, so nothing was restored.`);
    }
    if (stat.size > CHECKPOINT_MAX_BYTES) {
      files.push({ path, existed: true, size: stat.size, bytes: 0, skipped: 'too large' });
      continue;
    }
    if (copiedBytes + stat.size > maxTotalBytes) {
      files.push({ path, existed: true, size: stat.size, bytes: 0, skipped: 'space limit' });
      continue;
    }
    const stored = `blob-${files.length}`;
    try {
      mkdirSync(folder, { recursive: true });
      copyFileSync(path, join(folder, stored));
    } catch {
      try { rmSync(folder, { recursive: true, force: true }); } catch { /* a folder that was never made is already gone */ }
      throw new Error(`“${baseName(path)}” could not be copied, so nothing was restored.`);
    }
    files.push({ path, existed: true, size: stat.size, bytes: stat.size, stored });
    copiedBytes += stat.size;
  }
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'meta.json'), JSON.stringify({ at, sessionId, files }, null, 2));
  // One undo copy is enough. Remove the older ones only after the new copy is complete.
  try {
    for (const old of readdirSync(join(dir, sessionId))) {
      if (old.startsWith(UNDO_PREFIX) && old !== id) rmSync(join(dir, sessionId, old), { recursive: true, force: true });
    }
  } catch { /* a copy that cannot be pruned is still usable */ }
  return id;
}

/** Every copy set in the chat's session, with the undo copies marked. */
function readSets({ dir, sessionsFile, chatId }) {
  const sessionId = sessionForChat(sessionsFile, chatId);
  if (!sessionId) return [];
  const root = join(dir, sessionId);
  if (!existsSync(root)) return [];
  const out = [];
  for (const id of readdirSync(root)) {
    if (!CHECKPOINT_ID.test(id)) continue;
    const meta = readMeta(root, id);
    if (!meta) continue;
    const undo = id.startsWith(UNDO_PREFIX);
    const files = meta.files.filter(file => file && typeof file.path === 'string'
      && (file.existed === false || typeof file.stored === 'string' || typeof file.skipped === 'string')).map(file => {
      const bytes = Number(file.bytes) || 0;
      const saved = file.existed === false || !!storedCopy(root, id, file);
      return {
        path: file.path,
        name: baseName(file.path),
        existed: file.existed !== false,
        size: Number.isFinite(Number(file.size)) ? Number(file.size) : (file.existed === false ? 0 : bytes),
        undoable: saved,
      };
    });
    if (!files.length) continue;
    const incomplete = files.some(file => file.undoable === false);
    out.push({ id, at: typeof meta.at === 'string' ? meta.at : null, sessionId, files, undo, incomplete });
  }
  out.sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')) || b.id.localeCompare(a.id));
    return out;
}

const publicSet = ({ undo, sessionId, ...set }) => set;

/**
 * @param {{dir:string, sessionsFile:string|null, chatId:string}} input
 * @returns {Array<{id:string, at:string|null, files:{path:string,name:string,existed:boolean,size:number|null}[]}>}
 */
export function listCheckpoints(input) {
  // The gate keeps the target count. This lists every point it kept: cutting here could cut a turn with no marker.
  return readSets(input).filter(set => !set.undo).map(publicSet);
}

/** The undo copy of the last restore, or null when there is none. */
export function latestUndoCopy(input) {
  const found = readSets(input).find(set => set.undo);
  return found ? publicSet(found) : null;
}

/**
 * Put the chosen files back and make one undo copy first.
 * @param {{dir:string, sessionId:string, entries:{path:string, existed:boolean, blob:string|null}[], backup:boolean, undoLimitBytes?:number}} input
 * @returns {{restored:number, removed:number, files:string[], backupId:string|null}}
 */
function applyEntries({ dir, sessionId, entries, backup, undoLimitBytes = CHECKPOINT_MAX_TOTAL_BYTES }) {
  if (!entries.length) throw new Error('Nothing in that restore point could be put back.');
  const backupId = backup
    ? createUndoCopy({ dir, sessionId, paths: entries.map(entry => entry.path), at: new Date().toISOString(), maxTotalBytes: undoLimitBytes })
    : null;
  let restored = 0, removed = 0;
  const touched = [];
  for (const entry of entries) {
    if (!entry.existed) {
      try { rmSync(entry.path, { force: true }); removed++; touched.push(entry.path); } catch { /* a file the person moved is already gone */ }
      continue;
    }
    try {
      mkdirSync(dirname(entry.path), { recursive: true });
      copyFileSync(entry.blob, entry.path);
      restored++;
      touched.push(entry.path);
    } catch (error) {
      const failure = new Error(`“${baseName(entry.path)}” could not be put back: ${error.message}`);
      // Keep the undo copy, so the files changed before the failure can still be put back,
      // and name those files for the dialog's partial-restore notice.
      failure.backupId = backupId;
      failure.files = touched;
      throw failure;
    }
  }
  if (!restored && !removed) throw new Error('Nothing in that restore point could be put back.');
  return { restored, removed, files: touched, backupId };
}

/**
 * Put the selected files back. With no `files`, every file in the set goes back. Before anything changes, the selected
 * files are copied as they are now, and that copy's id is returned so the person can undo the restore. Undoing a copy
 * removes it, so the same restore cannot be applied twice. The fixed undo-copy space limit is used; tests can pass
 * `undoLimitBytes` to exercise it with small files.
 * @returns {{restored:number, removed:number, files:string[], backupId:string|null}}
 */
export function restoreCheckpoint({ dir, sessionsFile, chatId, checkpointId, files = null, undoLimitBytes = CHECKPOINT_MAX_TOTAL_BYTES }) {
  const sessionId = sessionForChat(sessionsFile, chatId);
  if (!sessionId) throw new Error('This chat has no restore points.');
  const root = join(dir, sessionId);
  const meta = readMeta(root, checkpointId);
  if (!meta) throw new Error('That restore point is no longer there.');
  // No list means every file. An empty list means the person chose none, which must not quietly restore everything.
  const wanted = Array.isArray(files) ? new Set(files.map(String)) : null;
  if (wanted && !wanted.size) throw new Error('Choose at least one file.');
  const entries = [];
  for (const file of meta.files) {
    if (!file || typeof file.path !== 'string' || !isAbsolute(file.path)) continue;
    if (wanted && !wanted.has(file.path)) continue;
    if (file.existed === false) {
      if (existsSync(file.path)) entries.push({ path: file.path, existed: false, blob: null });
      continue;
    }
    // A skipped, missing or truncated copy is not safe to put back.
    const copy = storedCopy(root, checkpointId, file);
    if (copy) entries.push({ path: file.path, existed: true, blob: copy.blob });
  }
  if (!entries.length) throw new Error('Nothing in that restore point could be put back.');
  const isUndo = checkpointId.startsWith(UNDO_PREFIX);
  const result = applyEntries({ dir, sessionId, entries, backup: !isUndo, undoLimitBytes });
  if (isUndo) {
    try { rmSync(join(root, checkpointId), { recursive: true, force: true }); } catch { /* it is gone or cannot be removed */ }
  }
  return result;
}

/**
 * Undo every restore point of one turn as a single change. Files that appear in more than one point use the oldest
 * record, so a file the turn made and then edited is removed, and one it only edited is put back as it was before the turn.
 * The same fixed undo-copy space limit applies.
 * @returns {{restored:number, removed:number, files:string[], backupId:string|null}}
 */
export function restoreTurn({ dir, sessionsFile = null, sessionId: explicitSessionId = null, chatId = null, checkpointIds, files = null }) {
  const sessionId = explicitSessionId || sessionForChat(sessionsFile, chatId);
  if (!sessionId) throw new Error('This chat has no restore points.');
  const ids = [...new Set((Array.isArray(checkpointIds) ? checkpointIds : []).map(String))];
  if (!ids.length) throw new Error('Choose at least one restore point.');
  if (ids.length > 200) throw new Error('That turn has too many restore points.');
  const wanted = Array.isArray(files) ? new Set(files.map(String)) : null;
  if (wanted && !wanted.size) throw new Error('Choose at least one file.');
  const { root, oldest } = readTurnPoints({ dir, sessionId, checkpointIds: ids });
  const entries = [];
  for (const { file, sourceId } of oldest.values()) {
    if (wanted && !wanted.has(file.path)) continue;
    if (file.existed === false) {
      if (existsSync(file.path)) entries.push({ path: file.path, existed: false, blob: null });
      continue;
    }
    const copy = storedCopy(root, sourceId, file);
    if (copy) entries.push({ path: file.path, existed: true, blob: copy.blob });
  }
  if (!entries.length) throw new Error('Nothing in that turn could be put back.');
  return applyEntries({ dir, sessionId, entries, backup: true });
}

/** The points of one turn, oldest first, with the oldest record of each file: the state the turn started from. */
function readTurnPoints({ dir, sessionId, checkpointIds }) {
  const ids = [...new Set((Array.isArray(checkpointIds) ? checkpointIds : []).map(String))];
  if (!ids.length) throw new Error('Choose at least one restore point.');
  if (ids.length > HUNK_MAX_POINTS) throw new Error('That turn has too many restore points.');
  const root = join(dir, sessionId);
  const points = [];
  for (const id of ids) {
    if (!CHECKPOINT_ID.test(id)) throw new Error('That restore point is no longer there.');
    const meta = readMeta(root, id);
    if (!meta || id.startsWith(UNDO_PREFIX)) throw new Error('That restore point is no longer there.');
    points.push({ id, meta });
  }
  points.sort((a, b) => String(a.meta.at ?? '').localeCompare(String(b.meta.at ?? '')) || a.id.localeCompare(b.id));
  const oldest = new Map();
  for (const { id, meta } of points) {
    for (const file of meta.files) {
      if (!file || typeof file.path !== 'string' || !isAbsolute(file.path)) continue;
      // A skipped file is still the oldest record: a later copy is not the state before the turn.
      if (!oldest.has(file.path)) oldest.set(file.path, { file, sourceId: id });
    }
  }
  return { root, points, oldest };
}

const sha256 = value => createHash('sha256').update(value).digest('hex');
const FILE_CHANGED = 'The file changed after the changes were shown. Load the changes again.';
const fileChanged = () => Object.assign(new Error(FILE_CHANGED), { status: 409, code: 'file-changed' });

/** One file of a turn: the bytes before the turn (from its oldest point) and the bytes on disk now. */
function readTurnFiles({ root, points, oldest }) {
  let incomplete = false;
  for (const { id, meta } of points) {
    for (const file of meta.files) {
      if (file && typeof file.path === 'string' && file.existed !== false && !storedCopy(root, id, file)) {
        incomplete = true;
        break;
      }
    }
    if (incomplete) break;
  }

  const files = [];
  const states = new Map();
  let total = 0;
  for (const [path, { file, sourceId }] of oldest) {
    const name = baseName(path);
    const beforeExisted = file.existed !== false;
    let before = null;
    if (beforeExisted) {
      const copy = storedCopy(root, sourceId, file);
      if (copy) { try { before = readFileSync(copy.blob); } catch { before = null; } }
    }
    let after = null, afterExisted = false, notRegular = false;
    try {
      const stat = lstatSync(path);
      if (stat.isFile()) { afterExisted = true; after = readFileSync(path); }
      else notRegular = true;
    } catch { afterExisted = false; }
    if (!beforeExisted && !afterExisted && !notRegular) continue;
    if (beforeExisted && afterExisted && before && before.equals(after)) continue;
    const status = !beforeExisted ? 'added' : !afterExisted ? 'removed' : 'changed';
    let reason = null;
    if (beforeExisted && !before) reason = 'The copy from before the turn is missing.';
    else if (notRegular) reason = 'It is not a regular file.';
    else if ((before?.length ?? 0) > CHECKPOINT_MAX_BYTES || (after?.length ?? 0) > CHECKPOINT_MAX_BYTES)
      reason = `It is larger than the ${CHECKPOINT_MAX_BYTES / (1024 * 1024)} MB file limit.`;
    else if (total + (before?.length ?? 0) + (after?.length ?? 0) > CHECKPOINT_MAX_TOTAL_BYTES)
      reason = `The files in this turn are larger than the ${CHECKPOINT_MAX_TOTAL_BYTES / (1024 * 1024)} MB limit.`;
    else if ((before && isBinary(before)) || (after && isBinary(after)))
      reason = 'It is a binary file.';
    if (reason) {
      files.push({ path, name, status, baseHash: null, currentHash: null, hunks: [], reason });
      continue;
    }
    total += (before?.length ?? 0) + (after?.length ?? 0);
    const beforeBuffer = before ?? Buffer.alloc(0);
    const afterBuffer = afterExisted ? after : Buffer.alloc(0);
    const { hunks } = diffFile({ before: beforeBuffer, after: afterBuffer, beforeExisted, afterExisted });
    if (!hunks.length) continue;
    files.push({
      path, name, status,
      baseHash: sha256(beforeBuffer),
      currentHash: afterExisted ? sha256(afterBuffer) : null,
      hunks,
    });
    states.set(path, { before: beforeBuffer, after: afterBuffer, beforeExisted, afterExisted });
  }
  return { incomplete, files, states };
}

/**
 * The change blocks of one turn, per file: the state before the turn comes from the oldest point of the file and the
 * state after it from the file on disk. Files that cannot be split (binary, too large, missing copy) keep their
 * reason and no hunks. `incomplete` means a point lost a copy, so nothing can be applied.
 */
export function listTurnHunks({ dir, sessionsFile = null, sessionId: explicitSessionId = null, chatId = null, checkpointIds }) {
  const sessionId = explicitSessionId || sessionForChat(sessionsFile, chatId);
  if (!sessionId) throw new Error('This chat has no restore points.');
  const { root, points, oldest } = readTurnPoints({ dir, sessionId, checkpointIds });
  const { incomplete, files } = readTurnFiles({ root, points, oldest });
  return { incomplete, files };
}

/**
 * Write or remove a set of files as one change, with one undo copy made first. Used by the helper worktree diff
 * (step 5): the chosen helper's files are copied into the main tree and an Undo copy keeps what was there.
 * @param {{dir:string, sessionsFile?:string|null, sessionId?:string|null, chatId?:string|null,
 *   entries:{path:string, content?:string|Buffer, remove?:boolean}[], undoLimitBytes?:number}} input
 * @returns {{restored:number, removed:number, files:string[], backupId:string|null}}
 */
export function applyFileChanges({
  dir, sessionsFile = null, sessionId: explicitSessionId = null, chatId = null, entries = [],
  undoLimitBytes = CHECKPOINT_MAX_TOTAL_BYTES,
}) {
  const sessionId = explicitSessionId || sessionForChat(sessionsFile, chatId);
  if (!sessionId) throw new Error('This chat has no restore points.');
  const list = (Array.isArray(entries) ? entries : []).filter(entry => entry && typeof entry.path === 'string' && isAbsolute(entry.path));
  if (!list.length) throw new Error('Nothing to apply.');
  const backupId = createUndoCopy({
    dir, sessionId, paths: list.map(entry => entry.path), at: new Date().toISOString(), maxTotalBytes: undoLimitBytes,
  });
  let restored = 0, removed = 0;
  const touched = [];
  for (const entry of list) {
    try {
      if (entry.remove) {
        rmSync(entry.path, { force: true });
        removed++;
        touched.push(entry.path);
        continue;
      }
      const folder = dirname(entry.path);
      mkdirSync(folder, { recursive: true });
      const temp = join(folder, `.${baseName(entry.path)}.${randomUUID()}.tmp`);
      try {
        writeFileSync(temp, entry.content ?? '');
        renameSync(temp, entry.path);
      } catch (error) {
        try { rmSync(temp, { force: true }); } catch { /* already gone */ }
        throw error;
      }
      restored++;
      touched.push(entry.path);
    } catch (error) {
      const failure = new Error(`“${baseName(entry.path)}” could not be written: ${error?.message ?? error}`);
      failure.backupId = backupId;
      failure.files = touched;
      throw failure;
    }
  }
  return { restored, removed, files: touched, backupId };
}

/**
 * Keep the accepted hunks of a turn and reject the rest. The server recomputes the diff and the earlier bytes from the
 * points; the client only sends paths, hashes and accepted hunk ids. The final file is the earlier text plus the
 * accepted hunks; a rejected hunk of a new file removes the file. One undo copy is made first, like a restore.
 * @returns {{restored:number, removed:number, files:string[], backupId:string|null}}
 */
export function applyTurnHunks({
  dir, sessionsFile = null, sessionId: explicitSessionId = null, chatId = null, checkpointIds, selection,
  undoLimitBytes = CHECKPOINT_MAX_TOTAL_BYTES,
}) {
  const sessionId = explicitSessionId || sessionForChat(sessionsFile, chatId);
  if (!sessionId) throw new Error('This chat has no restore points.');
  const { root, points, oldest } = readTurnPoints({ dir, sessionId, checkpointIds });
  const { incomplete, files, states } = readTurnFiles({ root, points, oldest });
  if (incomplete) throw new Error('That turn is incomplete, so its changes cannot be split.');
  const picks = Array.isArray(selection) ? selection : [];
  if (!picks.length) throw new Error('Choose at least one file.');
  const seen = new Set();
  const changes = [];
  for (const pick of picks) {
    const path = String(pick?.path ?? '');
    if (seen.has(path)) throw new Error('That file is listed more than once.');
    seen.add(path);
    const file = files.find(entry => entry.path === path);
    if (!file) throw new Error('That file is not part of this turn.');
    if (file.reason) throw new Error(`“${file.name}” cannot be split: ${file.reason}`);
    if (String(pick.baseHash ?? '') !== file.baseHash) throw fileChanged();
    if ((pick.currentHash ?? null) !== file.currentHash) throw fileChanged();
    const state = states.get(path);
    const known = new Set(file.hunks.map(hunk => hunk.id));
    const accepted = Array.isArray(pick.accepted) ? [...new Set(pick.accepted.map(String))] : [];
    if (accepted.some(id => !known.has(id))) throw new Error('That change block is not part of this file.');
    const format = state.afterExisted ? parseText(state.after) : parseText(state.before);
    const finalBuffer = Buffer.from(applyAccepted(state.before, file.hunks, accepted, format), 'utf8');
    if (state.afterExisted && finalBuffer.equals(state.after)) continue;
    if (!state.afterExisted && !finalBuffer.length) continue;
    const remove = !state.beforeExisted && !finalBuffer.length;
    changes.push({ path, file, remove, buffer: finalBuffer });
  }
  if (!changes.length) return { restored: 0, removed: 0, files: [], backupId: null };
  const backupId = createUndoCopy({
    dir, sessionId, paths: changes.map(change => change.path), at: new Date().toISOString(), maxTotalBytes: undoLimitBytes,
  });
  let restored = 0, removed = 0;
  const touched = [];
  for (const change of changes) {
    try {
      if (change.remove) {
        rmSync(change.path, { force: true });
        removed++;
        touched.push(change.path);
        continue;
      }
      const folder = dirname(change.path);
      mkdirSync(folder, { recursive: true });
      const temp = join(folder, `.${baseName(change.path)}.${randomUUID()}.tmp`);
      try {
        writeFileSync(temp, change.buffer);
        renameSync(temp, change.path);
      } catch (error) {
        try { rmSync(temp, { force: true }); } catch { /* already gone */ }
        throw error;
      }
      restored++;
      touched.push(change.path);
    } catch (error) {
      const failure = new Error(`“${baseName(change.path)}” could not be written: ${error?.message ?? error}`);
      failure.backupId = backupId;
      failure.files = touched;
      throw failure;
    }
  }
  return { restored, removed, files: touched, backupId };
}
