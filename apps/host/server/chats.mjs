/**
 * The chat routes: one file each in the profile's data folder.
 *
 * Not held back by a model folder move: saving a chat has nothing to do with the
 * models. A page must name itself (x-nostroma-client), which a web page from
 * another site cannot do without the browser asking the host first.
 */
import { storeFailure } from './chat-store.mjs';
import { error, json, readRaw } from './util.mjs';

/** The path this module answers, or the match whose first group is the raw id. */
export const matchChats = path => /^\/api\/chats(?:\/([^/]+))?$/.exec(path);

export async function handleChats({ req, res, method, rawId, chatStore, hub, onDeleted = null }) {
  if (!req.headers['x-nostroma-client']) return error(res, 403, 'Not allowed.');
  let id = null;
  try { id = rawId ? decodeURIComponent(rawId) : null; } catch { return error(res, 400, 'That is not a chat id.', { code: 'bad-id' }); }
  const from = typeof req.headers['x-nostroma-window'] === 'string' ? req.headers['x-nostroma-window'].slice(0, 64) : null;
  try {
    if (!id && method === 'GET') return json(res, 200, chatStore.list());
    if (id === 'import' && method === 'POST') {
      const body = JSON.parse((await readRaw(req, 512 * 1024 * 1024)).toString('utf8') || '{}');
      const result = await chatStore.importMany(body.sessions);
      for (const imported of result.imported) hub.send('chats', { id: imported, rev: chatStore.rev(imported), from });
      return json(res, 200, result);
    }
    if (id && method === 'GET') {
      const text = await chatStore.read(id);
      if (text === null) return error(res, 404, 'No such chat.', { code: 'not-found' });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store' });
      res.end(text);
      return undefined;
    }
    if (id && method === 'PUT') {
      const text = (await readRaw(req, 256 * 1024 * 1024)).toString('utf8');
      const base = req.headers['x-nostroma-base-rev'];
      const saved = await chatStore.save(id, text, { baseRev: typeof base === 'string' && /^\d+$/.test(base) ? Number(base) : null });
      hub.send('chats', { id, rev: saved.rev, from });
      return json(res, 200, saved);
    }
    if (id && method === 'DELETE') {
      const removed = await chatStore.remove(id);
      try { await onDeleted?.(id); } catch { /* chat cleanup never blocks the delete */ }
      hub.send('chats', { id, deleted: true, from });
      return json(res, 200, removed);
    }
  } catch (e) {
    const failure = e instanceof SyntaxError ? { status: 400, message: 'The request must be JSON.', code: 'bad-json' } : Number.isInteger(e?.status) ? { status: e.status, message: e.message, code: e.code ?? 'request' } : storeFailure(e);
    return error(res, failure.status, failure.message, { code: failure.code });
  }
  return error(res, 405, 'Method not allowed.');
}
