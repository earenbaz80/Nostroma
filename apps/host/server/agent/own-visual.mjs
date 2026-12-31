/**
 * Automatic visual check (step 3 of the roadmap, opt-in).
 *
 * When Settings -> Tools -> Automatic visual check (`visualCheck`) is on, the loop can take a
 * before picture and an after picture of the project's local page in the controlled browser and
 * add both to the turn. Nothing leaves the machine.
 *
 * This module owns the pure parts and the capture itself: which files count as UI files, where
 * the local page is (`index.html`), whether the browser and its tool server are available, and
 * one headless capture returned as a PNG file under the app's data folder (never in the user's
 * project). The turn wiring calls `capturePage` with `name: 'before'` and `name: 'after'`.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BROWSER_MISSING_TEXT, browserToolServer, createMcpClient } from './own-mcp.mjs';

/** One capture may take at most this long. */
export const VISUAL_CAPTURE_TIMEOUT_MS = 15_000;

/** File extensions whose change can alter what a page looks like. */
export const VISUAL_FILE_EXTENSIONS = Object.freeze([
  '.css', '.scss', '.sass', '.less', '.html', '.htm', '.tsx', '.jsx', '.vue', '.svelte', '.svg',
]);

const UI_EXTENSIONS = new Set(VISUAL_FILE_EXTENSIONS);
const CAPTURE_SIDES = new Set(['before', 'after']);

/** True when a changed file can change the look of a page. */
export function isUiFile(path) {
  const name = String(path ?? '').toLowerCase();
  const dot = name.lastIndexOf('.');
  return dot >= 0 && UI_EXTENSIONS.has(name.slice(dot));
}

/** The project's local page for v1: an `index.html` at the workspace root, or null. */
export function findLocalPage(workspace, { exists = existsSync } = {}) {
  if (!workspace) return null;
  const page = resolve(String(workspace), 'index.html');
  return exists(page) ? page : null;
}

/** The browser and its tool server for an automatic capture, or the plain reason it cannot run. */
export function visualBrowser(view, { headless = true, outputDir = '' } = {}) {
  const source = view && typeof view === 'object' ? view : {};
  const browserPath = typeof source.browserPath === 'string' ? source.browserPath.trim() : '';
  const browserCli = typeof source.browserCli === 'string' ? source.browserCli.trim() : '';
  if (!browserPath) return { ok: false, missing: 'browser', reason: BROWSER_MISSING_TEXT.browser, server: null };
  if (!browserCli) return { ok: false, missing: 'component', reason: BROWSER_MISSING_TEXT.component, server: null };
  const server = browserToolServer({ ...source, browserEnabled: true }, { headless, allowFileAccess: true, outputDir });
  return { ok: !!server, missing: server ? null : 'component', reason: server ? null : BROWSER_MISSING_TEXT.component, server };
}

/** Why a visual capture cannot run now, or `{ok: true}`. Read-only; runs nothing. */
export function visualReady({ view, workspace, exists = existsSync, outputDir = '' } = {}) {
  const page = findLocalPage(workspace, { exists });
  if (!page) return { ok: false, reason: 'No local index.html was found to capture.', page: null };
  const browser = visualBrowser(view, { outputDir });
  if (!browser.ok) return { ok: false, reason: browser.reason, page };
  return { ok: true, reason: null, page, server: browser.server };
}

/** The folder one turn of one chat keeps its captures in, inside the app's data folder. */
export function visualTurnDir(dataDir, chatId, turnNumber) {
  const segment = (value, fallback) => String(value ?? '').replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^[._]+/, '').slice(0, 80) || fallback;
  return join(resolve(String(dataDir ?? '.')), 'agent', 'own', 'visual', segment(chatId, 'chat'), `turn-${Number(turnNumber) || 0}`);
}

const pngFromShot = shot => {
  const parts = Array.isArray(shot?.content) ? shot.content : [];
  const image = parts.find(part => part?.type === 'image' && typeof part.data === 'string' && part.data.trim());
  if (!image) return null;
  const bytes = Buffer.from(image.data, 'base64');
  return bytes.length ? bytes : null;
};

/**
 * Take one picture of the project's local `index.html` in the controlled browser, headless,
 * with a 15 s limit, and save it as a PNG under the app's data folder.
 *
 * Returns `{ ran, reason, side, page, file, bytes, durationMs }`. It never throws:
 * a missing browser, missing tool server, missing page, browser error or timeout comes back
 * as `ran: false` with a plain reason, so the turn can go on.
 */
export async function capturePage({
  workspace, view, dataDir, chatId, turnNumber, name = 'after',
  signal = null, timeoutMs = VISUAL_CAPTURE_TIMEOUT_MS,
  exists = existsSync, now = Date.now, createClient = createMcpClient,
} = {}) {
  const started = now();
  const side = CAPTURE_SIDES.has(name) ? name : 'after';
  const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : VISUAL_CAPTURE_TIMEOUT_MS;
  // Playwright MCP writes its own files into its output folder; keep that inside the app's data
  // folder too, so a capture leaves nothing in the user's project.
  const dir = visualTurnDir(dataDir, chatId, turnNumber);
  const ready = visualReady({ view, workspace, exists, outputDir: dir });
  if (!ready.ok) {
    return { ran: false, reason: ready.reason, side, page: ready.page, file: null, bytes: 0, durationMs: now() - started };
  }
  let client = null;
  const timer = new AbortController();
  const timerId = setTimeout(() => timer.abort(), limit);
  const combined = signal ? AbortSignal.any([signal, timer.signal]) : timer.signal;
  try {
    mkdirSync(dir, { recursive: true });
    client = createClient(ready.server, { timeoutMs: limit });
    await client.connect(combined);
    const url = pathToFileURL(ready.page).href;
    const opened = await client.callTool('browser_navigate', { url }, combined);
    if (opened?.isError) {
      const said = (Array.isArray(opened.content) ? opened.content.map(part => part?.text).filter(Boolean).join(' ') : '').trim();
      return { ran: false, reason: `The browser could not open the page: ${said || 'unknown error'}`, side, page: ready.page, file: null, bytes: 0, durationMs: now() - started };
    }
    const shot = await client.callTool('browser_take_screenshot', { type: 'png' }, combined);
    const bytes = shot?.isError ? null : pngFromShot(shot);
    if (!bytes) {
      return { ran: false, reason: 'The browser did not return a PNG capture.', side, page: ready.page, file: null, bytes: 0, durationMs: now() - started };
    }
    const file = join(dir, `${side}.png`);
    writeFileSync(file, bytes);
    return { ran: true, reason: null, side, page: ready.page, file, bytes: bytes.length, durationMs: now() - started };
  } catch (error) {
    const reason = combined.aborted
      ? `The capture did not finish within ${Math.round(limit / 1000)} seconds.`
      : `The capture failed: ${String(error?.message ?? error).trim().slice(0, 300) || 'unknown error'}`;
    return { ran: false, reason, side, page: ready.page, file: null, bytes: 0, durationMs: now() - started };
  } finally {
    clearTimeout(timerId);
    try { await client?.close?.(); } catch { /* already gone */ }
  }
}
