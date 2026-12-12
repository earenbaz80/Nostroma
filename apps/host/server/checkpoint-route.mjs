/**
 * The answer of the restore route, apart from the HTTP server. The restore
 * function is a parameter, so a test can make a partial failure without
 * touching a real file.
 */
import { restoreCheckpoint } from './checkpoints.mjs';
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
