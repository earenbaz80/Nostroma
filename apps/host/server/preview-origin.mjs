/**
 * The project's page on an origin of its own.
 *
 * The preview used to be a path under the app: `/api/preview/<workspace>/<file>`.
 * That kept the frame on the app's origin, and cost the page two things a web
 * page expects — an absolute `/style.css` resolved against the app instead of the
 * project, and `localStorage` threw, because a sandboxed frame without a
 * same-origin right has an opaque origin.
 *
 * So each project gets a small static server on its own loopback port, and the
 * project's folder is the root of that origin: `/style.css` is the project's
 * stylesheet, and the page's storage belongs to itself. Nothing of the app is
 * served here — no API, no control routes — and the app's own guard refuses
 * requests from this origin by host and port, so a page cannot talk to the host
 * just because both are on 127.0.0.1.
 *
 * The console and state bridge still goes into every HTML page, because the pane
 * is on another origin and cannot read the frame's console any other way.
 */

import http from 'node:http';
import { previewResponse } from './preview-route.mjs';
import { hostAllowed } from './util.mjs';

const STATUS = { outside: 403, missing: 404, large: 413 };

function plain(res, status, message) {
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(message);
}

/** The handler for one project: its files, at this origin's root, and nothing else. */
export function previewOriginHandler(root) {
  return (req, res) => {
    if (!hostAllowed(req.headers.host, [])) return plain(res, 403, 'This preview answers only to this computer.');
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') return plain(res, 405, 'Only GET is served here.');
    const path = (req.url ?? '/').split('?')[0];
    /* A page may ask for `/api/...` as a file of its own project; it must not
       reach the app's routes by accident or on purpose. */
    if (path.startsWith('/api/') || path.startsWith('/v1/')) return plain(res, 404, 'Not found.');
    let answer;
    try {
      answer = previewResponse({ root, rel: path.replace(/^\/+/, '') });
    } catch (error) {
      return plain(res, STATUS[error?.code] ?? 500, error?.message ?? 'The page could not be read.');
    }
    res.writeHead(answer.status, answer.headers);
    if (method === 'HEAD') res.end();
    else res.end(answer.body);
  };
}

/** Listen on one loopback port; `port: 0` asks the system for a free one. */
export async function listenPreview(root, port, host = '127.0.0.1') {
  const server = http.createServer(previewOriginHandler(root));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const address = server.address();
  return { server, port: address.port, origin: `http://${host}:${address.port}` };
}
