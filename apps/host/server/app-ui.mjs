/**
 * Which window the person is using, and what only the app window can do.
 *
 * The Linux app starts the host itself (the "shell" process, which has no window) and shows the page in a separate window
 * process. WebKitGTK can crash that process on some computers; the shell then keeps the host running and opens the same page
 * in the default browser ("browser mode"). A person can also choose browser mode (`--browser`, NOSTROMA_UI=browser).
 *
 *   mode 'window'   the app window shows the page; the window process registers the app updater here (Tauri's signed updater).
 *   mode 'browser'  an ordinary browser tab shows the page. There is no window process, so the app cannot update itself, and
 *                   closing the tab does not stop the engine: the menu has "Quit Nostroma" (POST /api/app/quit) and the command
 *                   line has `--quit`.
 *   mode null       not started by the app (the host run by hand, a test, a source checkout): nothing here applies.
 *
 * What needs the Tauri bridge and what happens without it (browser mode):
 *   folder picker        works: the host runs zenity / kdialog / the desktop portal itself (folder-dialog.mjs), else the page asks for the path
 *   open a file / folder works: the host runs xdg-open itself (chat-files.mjs, artifacts.mjs)
 *   window controls      the app window has no system frame on Windows and macOS: the page draws its own bar and asks for
 *                        minimize, maximize, close and move (POST /api/app/window), which the host passes to the shell over
 *                        the bridge. A browser tab has the browser's own controls, so there is nothing to offer there.
 *   notifications        the page does not use the shell for them; the host sends the one desktop notification it needs (notify-send)
 *   app updater          NOT available: Tauri's updater lives in the window process. Settings says so in plain words and the
 *                        engine and component updates (Nostroma Control) still work.
 */
import { execFile, spawn } from 'node:child_process';
import { externalEnvironment } from './external-env.mjs';
import { createAppUpdater } from './app-updater.mjs';
import { childEnv } from './env-compat.mjs';

export const APP_UPDATE_UNAVAILABLE = 'app-update-unavailable';
export const BROWSER_UPDATE_MESSAGE = "The Nostroma app itself can't be updated in browser mode. Start Nostroma from its icon, without --browser, to update it.";
const BRIDGE_URL = /^http:\/\/127\.0\.0\.1:\d+$/;
const MODES = new Set(['window', 'browser']);

/** Browsers and openers to try, in order, when the address of the page is opened for the person. */
export const OPENERS = [['xdg-open'], ['gio', 'open'], ['sensible-browser'], ['x-www-browser'], ['firefox'], ['chromium'], ['google-chrome']];

/**
 * Start one opener and say whether it took the address: false when the program is missing or ends with an error within a couple of
 * seconds. xdg-open often stays running until the browser closes, so a program that is still running counts as success.
 */
export function startOpener(command, args, { spawnProcess = spawn, env = externalEnvironment(), settleMs = 2500 } = {}) {
  return new Promise(resolve => {
    let child;
    try { child = spawnProcess(command, args, { detached: true, stdio: 'ignore', env }); } catch { return resolve(false); }
    let done = false;
    const finish = value => { if (!done) { done = true; clearTimeout(timer); resolve(value); } };
    const timer = setTimeout(() => { try { child.unref?.(); } catch { /* ignore */ } finish(true); }, settleMs);
    child.on('error', () => finish(false));
    child.on('exit', code => finish(code === 0));
  });
}

export async function openInBrowser(url, { openers = OPENERS, start = startOpener } = {}) {
  for (const [command, ...rest] of openers) if (await start(command, [...rest, url])) return true;
  return false;
}

/** One desktop notification (notify-send), best effort: no notification daemon or no notify-send is not an error. */
export function sendNotification(message, { run = execFile, env = externalEnvironment() } = {}) {
  return new Promise(resolve => {
    try { run('notify-send', ['--app-name=Nostroma', '--icon=dialog-information', 'Nostroma', message], { env, timeout: 5000 }, error => resolve(!error)); }
    catch { resolve(false); }
  });
}

export const WINDOW_ACTIONS = new Set(['minimize', 'maximize', 'close', 'drag']);

/** Where a window request goes, or why there is no window to ask (a browser tab, a host nobody started). */
function windowTarget(action, frame, env) {
  if (action && !WINDOW_ACTIONS.has(action)) return { ok: false, status: 400, error: 'That is not a window action.' };
  const base = (env.NOSTROMA_SHELL_BRIDGE), token = (env.NOSTROMA_SHELL_TOKEN);
  if (frame !== 'none' || !base || !token) return { ok: false, status: 409, error: 'The Nostroma window has its own title bar.' };
  return { base, token };
}

/** The shell's own answer: { ok, status, maximized } or the reason it is not one. */
async function windowAnswer(response) {
  let body = null;
  try { body = await response.json(); } catch { /* no body */ }
  if (!response.ok || !body?.ok) return { ok: false, status: 502, error: body?.error ?? 'The Nostroma window did not answer.' };
  return { ok: true, status: 200, maximized: !!body.maximized };
}

/** Ask the shell over the bridge. A bridge that does not answer is the same failure as an answer that says no. */
async function askShell(verdict, path, init = {}) {
  try {
    const response = await fetch(`${verdict.base}${path}`, { ...init, headers: { authorization: `Bearer ${verdict.token}` }, signal: AbortSignal.timeout(5000) });
    return windowAnswer(response);
  } catch { return { ok: false, status: 502, error: 'The Nostroma window did not answer.' }; }
}

export function createAppUi({ env = process.env, shutdown = () => {}, open = openInBrowser, notify = sendNotification, createUpdater = createAppUpdater } = {}) {
  let mode = MODES.has((env.NOSTROMA_UI_MODE)) ? (env.NOSTROMA_UI_MODE) : null;
  // Whether the app window has a system frame. The shell says so when it starts this host (NOSTROMA_SHELL_FRAME=none: it drew no
  // frame, so the page draws the bar and its controls). Every other case, a browser tab included, has the window's own frame.
  let frame = env.NOSTROMA_SHELL_FRAME === 'none' ? 'none' : 'native';
  let reason = mode === 'browser' ? ((env.NOSTROMA_UI_REASON) || 'chosen') : null;
  let bridge = null;
  const originalBridge = createUpdater({ env });   // the older way: the shell passed the bridge in the environment

  /** The shell's updater as the rest of the host sees it, or null when no app started this host. */
  const updater = mode === null && !originalBridge ? null : {
    get unavailable() { return mode === 'browser' ? BROWSER_UPDATE_MESSAGE : null; },
    async check() { return (await current()).check(); },
    async install(options) { return (await current()).install(options); },
  };
  async function current() {
    if (bridge) return bridge;
    if (originalBridge) return originalBridge;
    throw Object.assign(new Error(mode === 'browser' ? BROWSER_UPDATE_MESSAGE : 'The app updater is not ready yet. Try again in a moment.'), { code: APP_UPDATE_UNAVAILABLE });
  }

  return {
    updater,
    get mode() { return mode; },
    /** What the page reads to decide what to show. */
    state: () => ({ mode, reason, canQuit: mode === 'browser', appUpdate: mode === 'browser' || mode === null ? 'unavailable' : 'available', frame: mode === 'browser' ? 'native' : frame }),
    /**
     * One of the page's own window controls: 'minimize', 'maximize' (or restore), 'close', or 'drag' (a move started while the
     * button is held on the bar). The shell does it; this host only passes the request over its bridge. The answer says
     * whether the window is maximized afterwards, which the bar draws as "restore" instead of "maximize".
     */
    async windowAction(action) {
      if (!WINDOW_ACTIONS.has(action)) return { ok: false, status: 400, error: 'That is not a window action.' };
      const verdict = windowTarget(action, frame, env);
      if (verdict.error) return verdict;
      return askShell(verdict, `/shell/window?action=${encodeURIComponent(action)}`, { method: 'POST' });
    },
    /** Whether the window is maximized now (the bar asks again when the window changes size). */
    async windowState() {
      const verdict = windowTarget('', frame, env);
      if (verdict.error) return verdict;
      return askShell(verdict, '/shell/window');
    },
    /** The window process hands over its updater bridge (a loopback address and a token) and says whether its window has a system frame. */
    setBridge({ url, token, frame: shape } = {}) {
      if (typeof url !== 'string' || !BRIDGE_URL.test(url) || typeof token !== 'string' || token.length < 16) throw new Error('That is not a bridge address.');
      bridge = createUpdater({ env: childEnv({ NOSTROMA_SHELL_BRIDGE: url, NOSTROMA_SHELL_TOKEN: token }) });
      if (shape === 'none' || shape === 'native') frame = shape;
      return true;
    },
    /** Open the page in the default browser without changing the mode (a second start while Nostroma runs). */
    openPage: url => open(url),
    /** The shell moves everyone to a browser tab: the window could not start or has stopped. */
    async switchToBrowser({ url, reason: why = 'window-failed', notice = '', openPage = true } = {}) {
      mode = 'browser'; reason = String(why).slice(0, 40); bridge = null;
      const opened = openPage && url ? await open(url) : false;
      if (notice) void notify(notice);
      return { mode, reason, opened };
    },
    /** The "Quit Nostroma" menu entry: only in browser mode, where closing the tab leaves the engine running. */
    quit() {
      if (mode !== 'browser') return { ok: false, status: 409, error: 'Close the Nostroma window to quit.' };
      setImmediate(() => void shutdown());
      return { ok: true, status: 202 };
    },
  };
}
