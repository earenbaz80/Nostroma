/**
 * Helper worktrees (step 5 of the roadmap): each helper works in its own git worktree on its own branch, so two
 * helpers never collide and the main tree stays untouched. Diffs are read against the base commit with the same
 * line diff as the hunk dialog (`server/turn-hunks.mjs`). The chosen diff is applied to the main tree through
 * `applyFileChanges` (`server/checkpoints.mjs`), which makes one undo copy first.
 *
 * Worktrees live under `<dataDir>/agent/own/worktrees/<chat>/`, never in the project. A worktree with changes
 * relative to the base commit is never removed without `force`; a branch with commits of its own is kept even
 * when its worktree is forced away, so unmerged work is never deleted silently.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { writeFileAtomicSync } from '../atomic-write.mjs';
import { applyFileChanges, sessionForChat } from '../checkpoints.mjs';
import { HUNK_MAX_BYTES, HUNK_MAX_TOTAL_BYTES, diffFile, isBinary } from '../turn-hunks.mjs';

const MAX_GIT_OUTPUT = 16 * 1024 * 1024;

const segment = (value, fallback) => String(value ?? '').replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^[._]+/, '').slice(0, 80) || fallback;

/** The folder of one chat's helper worktrees, inside the app's data folder. */
export function worktreeRoot(dataDir, chatId) {
  return join(resolve(String(dataDir ?? '.')), 'agent', 'own', 'worktrees', segment(chatId, 'chat'));
}

const metaFile = (dataDir, chatId) => join(worktreeRoot(dataDir, chatId), 'meta.json');

function gitText(cwd, args, run = spawnSync) {
  const result = run('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: MAX_GIT_OUTPUT });
  return { ok: result?.status === 0, out: String(result?.stdout ?? ''), err: String(result?.stderr ?? result?.error?.message ?? '') };
}

function gitBytes(cwd, args, run = spawnSync) {
  const result = run('git', ['-C', cwd, ...args], { windowsHide: true, maxBuffer: MAX_GIT_OUTPUT });
  return { ok: result?.status === 0, out: Buffer.isBuffer(result?.stdout) ? result.stdout : Buffer.from(result?.stdout ?? ''), err: String(result?.stderr ?? '') };
}

/** True when the folder is inside a git working tree. */
export function isGitRepo(workspace, run = spawnSync) {
  if (!workspace || !existsSync(workspace)) return false;
  const result = gitText(workspace, ['rev-parse', '--is-inside-work-tree'], run);
  return result.ok && result.out.trim() === 'true';
}

function readRecords(dataDir, chatId) {
  try {
    const parsed = JSON.parse(readFileSync(metaFile(dataDir, chatId), 'utf8'));
    return Array.isArray(parsed) ? parsed.filter(record => record && typeof record.helperId === 'string' && typeof record.path === 'string') : [];
  } catch { return []; }
}

function writeRecords(dataDir, chatId, records) {
  const file = metaFile(dataDir, chatId);
  mkdirSync(dirname(file), { recursive: true });
  writeFileAtomicSync(file, JSON.stringify(records, null, 2));
}

const publicWorktree = record => ({
  helperId: record.helperId, name: record.name, branch: record.branch, path: record.path,
  baseCommit: record.baseCommit, workspace: record.workspace, createdAt: record.createdAt,
});

/**
 * Make a worktree and a branch for one helper. Refuses outside a git repository, with uncommitted changes in the
 * main tree, without a commit to start from, or when the folder or branch already exists.
 * @returns {{ok:true, worktree:object} | {ok:false, reason:string}}
 */
export function createHelperWorktree({
  dataDir, chatId, helperId, name = 'Helper', workspace, run = spawnSync, now = () => new Date().toISOString(),
} = {}) {
  const fail = reason => ({ ok: false, reason });
  if (!dataDir || !chatId || !helperId) return fail('The chat or helper is missing, so no worktree was made.');
  if (!workspace || !isGitRepo(workspace, run)) return fail('This folder is not a git repository, so the helper works in the project folder.');
  const status = gitText(workspace, ['status', '--porcelain'], run);
  if (!status.ok) return fail(`git could not read this folder: ${status.err.trim() || 'git failed'}`);
  if (status.out.trim()) return fail('The project has uncommitted changes, so a separate worktree cannot start. Commit or undo them first.');
  const head = gitText(workspace, ['rev-parse', 'HEAD'], run);
  if (!head.ok || !head.out.trim()) return fail('This folder has no commit yet, so a worktree cannot start.');
  const baseCommit = head.out.trim();
  const top = gitText(workspace, ['rev-parse', '--show-toplevel'], run);
  const repoRoot = top.ok && top.out.trim() ? resolve(top.out.trim()) : resolve(workspace);
  const records = readRecords(dataDir, chatId);
  const existing = records.find(record => record.helperId === helperId);
  if (existing && existsSync(existing.path)) return { ok: true, worktree: publicWorktree(existing) };
  const short = String(helperId).replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || 'helper';
  const folder = join(worktreeRoot(dataDir, chatId), `helper-${short}`);
  const branch = `nostroma/helper-${short}`;
  if (existsSync(folder)) return fail(`The worktree folder for this helper already exists: ${folder}`);
  if (gitText(workspace, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], run).ok)
    return fail(`The branch ${branch} already exists.`);
  mkdirSync(dirname(folder), { recursive: true });
  const added = gitText(workspace, ['worktree', 'add', '-b', branch, folder, baseCommit], run);
  if (!added.ok) {
    try { rmSync(folder, { recursive: true, force: true }); } catch { /* nothing to clean */ }
    return fail(`The worktree could not be created: ${added.err.trim() || added.out.trim() || 'git failed'}`);
  }
  const record = {
    helperId: String(helperId), name: String(name || 'Helper'), branch, path: folder,
    baseCommit, workspace: repoRoot, createdAt: now(),
  };
  writeRecords(dataDir, chatId, [...records.filter(item => item.helperId !== record.helperId), record]);
  return { ok: true, worktree: publicWorktree(record) };
}

/** The worktrees recorded for this chat, newest last. */
export function listHelperWorktrees({ dataDir, chatId }) {
  return readRecords(dataDir, chatId).map(publicWorktree);
}

/** Whether a worktree has changes of its own: uncommitted files or commits after the base commit. */
function stateOf(record, run = spawnSync) {
  const exists = existsSync(record.path);
  if (!exists) return { exists: false, dirty: false, commits: 0, hasChanges: false };
  const status = gitText(record.path, ['status', '--porcelain'], run);
  const dirty = status.ok && status.out.trim() !== '';
  const count = gitText(record.path, ['rev-list', '--count', `${record.baseCommit}..HEAD`], run);
  const commits = count.ok ? Math.max(0, Number(count.out.trim()) || 0) : 0;
  return { exists: true, dirty, commits, hasChanges: dirty || commits > 0 };
}

/**
 * Remove one worktree. A worktree with unmerged changes needs `force: true`; without it nothing is removed.
 * A branch with commits of its own is kept unless `deleteBranch` is true: Keep uses it after the diff is applied
 * to the main tree with its undo copy, so no branch is left behind.
 */
export function removeHelperWorktree({ dataDir, chatId, helperId, force = false, deleteBranch = false, run = spawnSync } = {}) {
  const records = readRecords(dataDir, chatId);
  const record = records.find(item => item.helperId === String(helperId));
  if (!record) throw new Error('That helper worktree is no longer there.');
  const state = stateOf(record, run);
  if (state.hasChanges && !force) {
    return { ok: false, needsConfirm: true, reason: 'This helper still has unmerged changes.' };
  }
  let removed = false;
  if (state.exists) {
    const gone = gitText(record.workspace, ['worktree', 'remove', '--force', record.path], run);
    if (!gone.ok) {
      gitText(record.workspace, ['worktree', 'prune'], run);
      try { rmSync(record.path, { recursive: true, force: true }); } catch { /* leave it for the next cleanup */ }
    }
    removed = !existsSync(record.path);
  }
  let branchKept = state.commits > 0;
  if (state.commits === 0 || deleteBranch) {
    gitText(record.workspace, ['branch', '-D', record.branch], run);
    branchKept = gitText(record.workspace, ['rev-parse', '--verify', '--quiet', `refs/heads/${record.branch}`], run).ok;
  }
  writeRecords(dataDir, chatId, records.filter(item => item.helperId !== record.helperId));
  return { ok: true, removed, helperId: record.helperId, branchKept };
}

/**
 * Commit the changes of one helper worktree on its own branch, made by the host when the helper finishes. Hooks are
 * off, the identity is fixed and nothing is pushed. A clean worktree makes no commit; a failure leaves the files
 * uncommitted and returns the reason so the helper report still arrives.
 * @returns {{ok:true, committed:false, commit:null} | {ok:true, committed:true, commit:string|null} | {ok:false, committed:false, reason:string}}
 */
export function commitHelperWorktree({ dataDir, chatId, helperId, message = null, run = spawnSync } = {}) {
  const records = readRecords(dataDir, chatId);
  const record = records.find(item => item.helperId === String(helperId));
  if (!record || !existsSync(record.path)) return { ok: false, committed: false, reason: 'That helper worktree is no longer there.' };
  const status = gitText(record.path, ['status', '--porcelain'], run);
  if (!status.ok) return { ok: false, committed: false, reason: `git could not read the helper worktree: ${status.err.trim() || 'git failed'}` };
  if (!status.out.trim()) return { ok: true, committed: false, commit: null };
  const added = gitText(record.path, ['add', '-A'], run);
  if (!added.ok) return { ok: false, committed: false, reason: `git could not stage the helper changes: ${added.err.trim() || 'git failed'}` };
  const line = String(message ?? `Helper: ${record.name}`).replace(/\s+/g, ' ').trim().slice(0, 72) || 'Helper changes';
  const made = gitText(record.path, [
    '-c', 'user.name=Nostroma', '-c', 'user.email=nostroma@local', '-c', 'core.hooksPath=',
    'commit', '-q', '-m', line,
  ], run);
  if (!made.ok) return { ok: false, committed: false, reason: `git could not commit the helper changes: ${made.err.trim() || made.out.trim() || 'git failed'}` };
  const head = gitText(record.path, ['rev-parse', 'HEAD'], run);
  return { ok: true, committed: true, commit: head.ok ? head.out.trim() : null };
}

/**
 * Remove the clean worktrees of a chat (the ones with no changes relative to their base commit). A worktree with
 * changes is kept unless `force` is true; it is never deleted without asking.
 * @returns {{removed:string[], kept:string[]}}
 */
export function cleanupChatWorktrees({ dataDir, chatId, force = false, run = spawnSync } = {}) {
  const records = readRecords(dataDir, chatId);
  const removed = [];
  const kept = [];
  for (const record of records) {
    const state = stateOf(record, run);
    if (state.hasChanges && !force) { kept.push(record.helperId); continue; }
    const result = removeHelperWorktree({ dataDir, chatId, helperId: record.helperId, force: true, run });
    if (result.removed || !existsSync(record.path)) removed.push(record.helperId);
    else kept.push(record.helperId);
  }
  return { removed, kept };
}

/**
 * The diff of one helper worktree against its base commit: files with the same block shape as the hunk dialog.
 * Binary, too large or over the total limit files keep their reason and no blocks.
 */
export function helperWorktreeDiff(record, { run = spawnSync } = {}) {
  const worktree = publicWorktree(record);
  if (!existsSync(record.path)) return { ...worktree, missing: true, hasChanges: false, files: [] };
  const changed = new Set();
  const diffNames = gitText(record.path, ['diff', '--name-only', '--no-renames', record.baseCommit], run);
  if (diffNames.ok) for (const line of diffNames.out.split(/\r?\n/)) if (line.trim()) changed.add(line.trim());
  const untracked = gitText(record.path, ['ls-files', '--others', '--exclude-standard'], run);
  if (untracked.ok) for (const line of untracked.out.split(/\r?\n/)) if (line.trim()) changed.add(line.trim());

  const files = [];
  let total = 0;
  for (const rel of [...changed].sort()) {
    const target = resolve(record.path, rel);
    const root = resolve(record.path);
    if (target !== root && !target.startsWith(root + sep)) continue;
    let before = null;
    const shown = gitBytes(record.path, ['show', `${record.baseCommit}:${rel}`], run);
    if (shown.ok) before = shown.out;
    let after = null, afterExists = false;
    try {
      if (lstatSync(target).isFile()) { after = readFileSync(target); afterExists = true; }
    } catch { afterExists = false; }
    if (before === null && !afterExists) continue;
    if (before && after && before.equals(after)) continue;
    const status = before === null ? 'added' : !afterExists ? 'removed' : 'changed';
    const name = basename(rel);
    let reason = null;
    if ((before?.length ?? 0) > HUNK_MAX_BYTES || (after?.length ?? 0) > HUNK_MAX_BYTES)
      reason = `It is larger than the ${HUNK_MAX_BYTES / (1024 * 1024)} MB file limit.`;
    else if (total + (before?.length ?? 0) + (after?.length ?? 0) > HUNK_MAX_TOTAL_BYTES)
      reason = 'The files in this change are larger than the 64 MB limit.';
    else if ((before && isBinary(before)) || (after && isBinary(after)))
      reason = 'It is a binary file.';
    if (reason) {
      files.push({ rel, path: target, name, status, hunks: [], reason });
      continue;
    }
    total += (before?.length ?? 0) + (after?.length ?? 0);
    const { hunks } = diffFile({
      before: before ?? Buffer.alloc(0), after: after ?? Buffer.alloc(0),
      beforeExisted: before !== null, afterExisted: afterExists,
    });
    if (!hunks.length) continue;
    files.push({ rel, path: target, name, status, hunks });
  }
  const state = stateOf(record, run);
  return { ...worktree, missing: false, hasChanges: files.length > 0 || state.dirty || state.commits > 0, files };
}

/** Every helper worktree of a chat with its diff, for the side-by-side dialog. */
export function listHelperDiffs({ dataDir, chatId, run = spawnSync } = {}) {
  return { worktrees: readRecords(dataDir, chatId).map(record => helperWorktreeDiff(record, { run })) };
}

/**
 * Apply the chosen helper's diff to the main tree with one undo copy first. Refuses with 409 when the main tree
 * changed since the helper started. After a successful apply, the chosen worktree and its branch are removed,
 * commits included, because the diff is now in the main tree and Undo puts it back. Other worktrees stay.
 * @returns {{restored:number, removed:number, files:string[], backupId:string|null, worktreeRemoved:boolean}}
 */
export function applyHelperDiff({
  dataDir, chatId, sessionsFile = null, sessionId = null, checkpointsDir, helperId,
  undoLimitBytes = HUNK_MAX_TOTAL_BYTES, run = spawnSync,
} = {}) {
  const session = sessionId || sessionForChat(sessionsFile, chatId);
  if (!session) throw new Error('This chat has no restore points.');
  const records = readRecords(dataDir, chatId);
  const record = records.find(item => item.helperId === String(helperId));
  if (!record) throw new Error('That helper worktree is no longer there.');
  if (!isGitRepo(record.workspace, run)) throw new Error('This folder is not a git repository.');
  const head = gitText(record.workspace, ['rev-parse', 'HEAD'], run);
  const status = gitText(record.workspace, ['status', '--porcelain'], run);
  if (!head.ok || head.out.trim() !== record.baseCommit || !status.ok || status.out.trim())
    throw Object.assign(new Error('The project changed after the helper started. Load the changes again.'), { status: 409, code: 'file-changed' });
  const diff = helperWorktreeDiff(record, { run });
  if (diff.missing) throw new Error('That helper worktree is no longer there.');
  if (!diff.files.length) throw new Error('That helper made no changes to apply.');
  const entries = [];
  for (const file of diff.files) {
    if (file.reason) throw new Error(`The helper change cannot be applied: ${file.reason}`);
    const target = resolve(record.workspace, file.rel);
    const root = resolve(record.workspace);
    if (target !== root && !target.startsWith(root + sep)) throw new Error('That helper change points outside the project.');
    if (file.status === 'removed') entries.push({ path: target, remove: true });
    else entries.push({ path: target, content: readFileSync(resolve(record.path, file.rel)) });
  }
  const result = applyFileChanges({
    dir: checkpointsDir, sessionsFile, sessionId: session, chatId, entries, undoLimitBytes,
  });
  let worktreeRemoved = false;
  try {
    const cleanup = removeHelperWorktree({ dataDir, chatId, helperId: record.helperId, force: true, deleteBranch: true, run });
    worktreeRemoved = cleanup.removed === true;
  } catch { /* the diff was applied; cleanup can wait */ }
  return { ...result, worktreeRemoved };
}
