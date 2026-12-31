/**
 * The answer of the restore route, apart from the HTTP server. The restore
 * function is a parameter, so a test can make a partial failure without
 * touching a real file.
 */
import { applyTurnHunks, listTurnHunks, restoreCheckpoint } from './checkpoints.mjs';
import { applyHelperDiff, listHelperDiffs, removeHelperWorktree } from './agent/own-worktrees.mjs';
import { error, json } from './util.mjs';

/** What a failed restore says besides its message: its undo copy and the files it changed first. */
export function partialRestoreDetails(e) {
  const details = {};
  if (typeof e?.backupId === 'string') details.backupId = e.backupId;
  if (Array.isArray(e?.files)) details.files = e.files.filter(file => typeof file === 'string');
  return details;
}

/** Run one restore request and return the status and body the route sends. */
export function restoreReply({ body, restore = restoreCheckpoint, dir, sessionsFile }) {
  const input = {
    dir,
    sessionsFile,
    chatId: String(body?.chatId ?? ''),
    checkpointId: String(body?.checkpointId ?? ''),
    files: Array.isArray(body?.files) ? body.files : null,
  };
  try {
    return { status: 200, body: restore(input) };
  } catch (e) {
    return { status: 400, body: { error: e.message, ...partialRestoreDetails(e) } };
  }
}

/** Write a reply from restoreReply through the host's JSON helpers. */
export function sendRestoreReply(res, reply) {
  if (reply.status === 200)
    return json(res, reply.status, reply.body);
  const { error: message, ...extra } = reply.body;
  return error(res, reply.status, message, extra);
}

/** GET /api/checkpoints/turn-hunks: the turn's change blocks, or the reason it cannot list them. */
export function turnHunksReply({ chatId, checkpointIds, list = listTurnHunks, dir, sessionsFile }) {
  try {
    return {
      status: 200,
      body: list({ dir, sessionsFile, chatId: String(chatId ?? ''), checkpointIds: Array.isArray(checkpointIds) ? checkpointIds : [] }),
    };
  } catch (e) {
    return { status: 400, body: { error: e.message } };
  }
}

/** GET /api/checkpoints/helper-diffs: each helper worktree of the chat with its diff (step 5). */
export function helperDiffsReply({ chatId, dataDir, list = listHelperDiffs }) {
  try {
    return { status: 200, body: list({ dataDir, chatId: String(chatId ?? '') }) };
  } catch (e) {
    return { status: 400, body: { error: e.message } };
  }
}

/** POST /api/checkpoints/apply-helper-diff: copies the chosen helper's files into the main tree; 409 on conflict. */
export function applyHelperDiffReply({ body, apply = applyHelperDiff, dataDir, dir, sessionsFile }) {
  try {
    return {
      status: 200,
      body: apply({
        dataDir, sessionsFile, checkpointsDir: dir,
        chatId: String(body?.chatId ?? ''), helperId: String(body?.helperId ?? ''),
      }),
    };
  } catch (e) {
    const status = Number.isInteger(e?.status) && e.status >= 400 && e.status < 500 ? e.status : 400;
    return { status, body: { error: e.message, ...partialRestoreDetails(e) } };
  }
}

/** POST /api/checkpoints/remove-helper-worktree: removes a clean worktree; with changes, only with force. */
export function removeHelperWorktreeReply({ body, remove = removeHelperWorktree, dataDir }) {
  try {
    return {
      status: 200,
      body: remove({ dataDir, chatId: String(body?.chatId ?? ''), helperId: String(body?.helperId ?? ''), force: body?.force === true }),
    };
  } catch (e) {
    return { status: 400, body: { error: e.message } };
  }
}

/** POST /api/checkpoints/apply-hunks: keeps the accepted hunks; 409 when a file changed after the view. */
export function applyHunksReply({ body, apply = applyTurnHunks, dir, sessionsFile }) {
  const input = {
    dir,
    sessionsFile,
    chatId: String(body?.chatId ?? ''),
    checkpointIds: Array.isArray(body?.checkpointIds) ? body.checkpointIds : [],
    selection: Array.isArray(body?.files) ? body.files : [],
  };
  try {
    return { status: 200, body: apply(input) };
  } catch (e) {
    const status = Number.isInteger(e?.status) && e.status >= 400 && e.status < 500 ? e.status : 400;
    return { status, body: { error: e.message, ...partialRestoreDetails(e) } };
  }
}
