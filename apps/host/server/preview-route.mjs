/**
 * The preview route: the files of a project, served as a web page.
 *
 * The Live pane used to hand the frame one HTML string through srcDoc, which
 * meant a page could use no stylesheet, no image and no script file of its own:
 * every relative address resolved against a document that had no folder. Here
 * the frame gets a real address instead — `/api/preview/<workspace>/<path>` — so
 * `./style.css` and `<img src="shot.png">` resolve to the same route and are
 * served from the project as it is on disk.
 *
 * Three rules, and each of them has a test:
 *   - containment: only files inside a registered workspace, judged after
 *     symbolic links are followed, so `..`, an absolute path or a link that
 *     points outside is refused rather than read;
 *   - types: the extension decides the content type, and an unknown one is
 *     served as bytes, never guessed;
 *   - the console: an HTML page leaves here with the bridge of
 *     shared/sandbox-bridge.mjs already in its head, because the frame has no
 *     same-origin right and cannot wrap its console from outside.
 */

import { readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { withSandboxConsole } from '../shared/sandbox-bridge.mjs';
import { isInside } from './chat-files.mjs';

/** What an extension means to a browser. Unknown extensions are bytes. */
export const PREVIEW_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
};

const LIMIT = 64 * 1024 * 1024;

const refusal = (code, message) => Object.assign(new Error(message), { code });

/**
 * The file a preview address names, or a plain sentence. `rel` comes from the
 * URL and is treated as hostile: it may hold `..`, an absolute path, a NUL, or
 * pixels that decode into any of those, so the decoded segments are checked and
 * the answer is confirmed twice — once as text, once after the filesystem has
 * resolved every link.
 */
export function previewFile(root, rel) {
  const base = resolve(String(root ?? ''));
  let given;
  try {
    given = decodeURIComponent(String(rel ?? ''));
  } catch {
    throw refusal('outside', 'That address is not a file in this project.');
  }
  if (given.includes('\0')) throw refusal('outside', 'That address is not a file in this project.');
  /* `C:/Windows/win.ini` is absolute on Windows, where `resolve` drops it outside the folder, but
     elsewhere it is only a name inside the folder (`<root>/C:/Windows/win.ini`), which then reads as
     a missing file instead of a refusal. A drive letter, a UNC address and a leading slash are
     refused before the path is resolved: stripped of its slash, an absolute address would read as
     a file inside the folder and answer `missing`, which hides the reason. */
  if (/^[A-Za-z]:/.test(given) || /^[\\/]/.test(given)) throw refusal('outside', 'That address is not a file in this project.');
  const clean = given.replace(/\\/g, '/').replace(/^\/+/, '');
  const target = resolve(base, clean);
  const inside = relative(base, target);
  if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw refusal('outside', 'That file is outside this project.');
  }
  let real;
  try {
    real = realpathSync(target);
  } catch {
    throw refusal('missing', "That file doesn't exist any more.");
  }
  let realBase;
  try {
    realBase = realpathSync(base);
  } catch {
    realBase = base;
  }
  if (!isInside(realBase, real)) throw refusal('outside', 'That file is outside this project.');
  const stat = statSync(real);
  /* A folder is a page's folder: `/api/preview/<root>/site/` asks for its index. */
  if (stat.isDirectory()) return previewFile(root, join(clean, 'index.html'));
  if (!stat.isFile()) throw refusal('missing', "That file isn't a file that can be shown.");
  return { file: real, size: stat.size, mtimeMs: stat.mtimeMs };
}

/**
 * The answer for one preview address, built without a request or a socket so the
 * rules above can be tested on a folder in a temporary directory.
 */
export function previewResponse({ root, rel }) {
  const { file, size } = previewFile(root, rel);
  if (size > LIMIT) throw refusal('large', 'That file is too large to show in the preview.');
  const type = PREVIEW_MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
  const bytes = readFileSync(file);
  const body = type.startsWith('text/html') ? Buffer.from(withSandboxConsole(bytes.toString('utf8')), 'utf8') : bytes;
  return {
    status: 200,
    headers: {
      'content-type': type,
      'content-length': String(body.length),
      /* A followed project is being written under the reader's eyes: a cached
         answer would show the page as it was two edits ago. */
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
    body,
  };
}

const STATUS = { outside: 403, missing: 404, large: 413 };

/**
 * `GET /api/preview/<workspace>/<path>`: the route, for server/index.mjs. The
 * workspace is an id the app already knows; an unknown one falls back to the
 * primary workspace, the way the file route does, so a stale id in a saved pane
 * does not leave a blank frame.
 */
export function previewRequest(req, res, { pathname, rootFor, send }) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, 'Only GET is served here.');
    return true;
  }
  const rest = pathname.slice('/api/preview/'.length);
  const cut = rest.indexOf('/');
  const rootId = cut === -1 ? rest : rest.slice(0, cut);
  const rel = cut === -1 ? '' : rest.slice(cut + 1);
  let answer;
  try {
    answer = previewResponse({ root: rootFor(rootId), rel });
  } catch (error) {
    send(res, STATUS[error?.code] ?? 500, error?.message ?? 'The preview could not be read.');
    return true;
  }
  res.writeHead(answer.status, answer.headers);
  if (req.method === 'HEAD') res.end();
  else res.end(answer.body);
  return true;
}
