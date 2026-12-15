import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { createAppUi, openInBrowser, startOpener, APP_UPDATE_UNAVAILABLE, BROWSER_UPDATE_MESSAGE } from '../server/app-ui.mjs';
import { checkComponentUpdates } from '../server/updates.mjs';
import { APP_UPDATES_OFF } from '../server/update-messages.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const delay = ms => new Promise(r => setTimeout(r, ms));
/** Wait until `done()` is true, polling every 10 ms for up to `ms` (a busy PC can hold a timer back by far more than a fixed 20 ms sleep). */
const until = async (done, ms = 5000) => { const end = Date.now() + ms; while (!done() && Date.now() < end) await delay(10); return done(); };
const bridgeEnv = { NOSTROMA_SHELL_BRIDGE: 'http://127.0.0.1:5555', NOSTROMA_SHELL_TOKEN: 'a'.repeat(32) };

test('a host nobody started has no window mode, no Quit and no updater', () => {
  const ui = createAppUi({ env: {} });
  assert.deepEqual(ui.state(), { mode: null, reason: null, canQuit: false, appUpdate: 'unavailable', frame: 'native' });
  assert.equal(ui.updater, null);
  assert.equal(ui.quit().ok, false);
});

test('window mode: no Quit entry (closing the window ends everything), the updater waits for the window process', async () => {
  const ui = createAppUi({ env: { NOSTROMA_UI_MODE: 'window' } });
  assert.equal(ui.state().canQuit, false);
  assert.equal(ui.state().appUpdate, 'available');
  assert.equal(ui.quit().status, 409);
  await assert.rejects(ui.updater.check(), error => error.code === APP_UPDATE_UNAVAILABLE);
  ui.setBridge({ url: 'http://127.0.0.1:6001', token: 'b'.repeat(32) });
  assert.ok(ui.updater);
  assert.throws(() => ui.setBridge({ url: 'http://example.com:1', token: 'b'.repeat(32) }), /not a bridge/);
  assert.throws(() => ui.setBridge({ url: 'http://127.0.0.1:6001', token: 'short' }), /not a bridge/);
});

test('window actions go over the bridge: a good answer, the shell\'s error, and no bridge at all', async () => {
  const seen = [];
  const shell = createHttpServer((req, res) => {
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization });
    const action = new URL(req.url, 'http://127.0.0.1').searchParams.get('action');
    res.setHeader('content-type', 'application/json');
    if (action === 'minimize') { res.statusCode = 409; res.end(JSON.stringify({ ok: false, error: 'the window is still open' })); return; }
    res.end(JSON.stringify({ ok: true, maximized: action === 'maximize' }));
  });
  await new Promise(r => shell.listen(0, '127.0.0.1', r));
  const token = 'a'.repeat(32);
  const ui = createAppUi({ env: { NOSTROMA_SHELL_FRAME: 'none', NOSTROMA_SHELL_BRIDGE: `http://127.0.0.1:${shell.address().port}`, NOSTROMA_SHELL_TOKEN: token } });
  try {
    assert.deepEqual(await ui.windowAction('maximize'), { ok: true, status: 200, maximized: true });
    assert.deepEqual(await ui.windowAction('close'), { ok: true, status: 200, maximized: false });
    assert.deepEqual(await ui.windowState(), { ok: true, status: 200, maximized: false });
    assert.deepEqual(seen, [
      { method: 'POST', url: '/shell/window?action=maximize', auth: `Bearer ${token}` },
      { method: 'POST', url: '/shell/window?action=close', auth: `Bearer ${token}` },
      { method: 'GET', url: '/shell/window', auth: `Bearer ${token}` },
    ]);
    // the shell answers, and says the close did not happen: the page shows it
    assert.deepEqual(await ui.windowAction('minimize'), { ok: false, status: 502, error: 'the window is still open' });
  } finally {
    await new Promise(r => shell.close(r));
  }
  // no bridge: a browser tab, or a host nobody started, has no window to ask
  const none = createAppUi({ env: { NOSTROMA_SHELL_FRAME: 'none' } });
  assert.deepEqual(await none.windowAction('close'), { ok: false, status: 409, error: 'The Nostroma window has its own title bar.' });
  assert.deepEqual(await none.windowState(), { ok: false, status: 409, error: 'The Nostroma window has its own title bar.' });
  // a bridge that does not answer: the window process is gone or the address is wrong
  const dead = await freePort();
  const gone = createAppUi({ env: { NOSTROMA_SHELL_FRAME: 'none', NOSTROMA_SHELL_BRIDGE: `http://127.0.0.1:${dead}`, NOSTROMA_SHELL_TOKEN: 'a'.repeat(32) } });
  assert.deepEqual(await gone.windowAction('close'), { ok: false, status: 502, error: 'The Nostroma window did not answer.' });
  assert.deepEqual(await gone.windowState(), { ok: false, status: 502, error: 'The Nostroma window did not answer.' });
});

test('browser mode (chosen): Quit works once and the app updater says why it is not available', async () => {
  let stopped = 0;
  const ui = createAppUi({ env: { NOSTROMA_UI_MODE: 'browser' }, shutdown: () => { stopped++; } });
  assert.deepEqual(ui.state(), { mode: 'browser', reason: 'chosen', canQuit: true, appUpdate: 'unavailable', frame: 'native' });
  assert.equal(ui.updater.unavailable, BROWSER_UPDATE_MESSAGE);
  await assert.rejects(ui.updater.check(), error => error.code === APP_UPDATE_UNAVAILABLE && error.message === BROWSER_UPDATE_MESSAGE);
  assert.equal(ui.quit().status, 202);
  assert.ok(await until(() => stopped >= 1), 'the shutdown callback ran');
  await delay(50);   // and only once
  assert.equal(stopped, 1);
});

test('the shell moves a window host to a browser tab: opens the page, sends the notice, drops the window updater', async () => {
  const opened = [], notices = [];
  const ui = createAppUi({ env: { NOSTROMA_UI_MODE: 'window' }, open: async url => { opened.push(url); return true; }, notify: async text => { notices.push(text); } });
  ui.setBridge({ url: 'http://127.0.0.1:6001', token: 'b'.repeat(32) });
  const out = await ui.switchToBrowser({ url: 'http://127.0.0.1:47831/', notice: 'Nostroma opened in your browser because the app window couldn\'t start on this computer.' });
  assert.deepEqual(out, { mode: 'browser', reason: 'window-failed', opened: true });
  assert.deepEqual(opened, ['http://127.0.0.1:47831/']);
  assert.equal(notices.length, 1);
  assert.equal(ui.state().canQuit, true);
  await assert.rejects(ui.updater.check(), error => error.code === APP_UPDATE_UNAVAILABLE);
  // no browser could be opened: the shell is told, it prints the address
  const none = createAppUi({ env: { NOSTROMA_UI_MODE: 'window' }, open: async () => false, notify: async () => false });
  assert.equal((await none.switchToBrowser({ url: 'http://127.0.0.1:1/' })).opened, false);
});

test('openers are tried in order until one takes the address', async () => {
  const tried = [];
  const ok = await openInBrowser('http://127.0.0.1:1/', { openers: [['xdg-open'], ['gio', 'open'], ['firefox']], start: async (cmd, args) => { tried.push([cmd, ...args].join(' ')); return cmd === 'gio'; } });
  assert.equal(ok, true);
  assert.deepEqual(tried, ['xdg-open http://127.0.0.1:1/', 'gio open http://127.0.0.1:1/']);
  assert.equal(await openInBrowser('x', { openers: [['a'], ['b']], start: async () => false }), false);
});

test('an opener that is missing or fails fast is a failure; one still running is a success', async () => {
  const fake = behaviour => () => { const child = new EventEmitter(); child.unref = () => {}; queueMicrotask(() => behaviour(child)); return child; };
  assert.equal(await startOpener('x', [], { env: {}, settleMs: 200, spawnProcess: fake(c => c.emit('error', new Error('ENOENT'))) }), false);
  assert.equal(await startOpener('x', [], { env: {}, settleMs: 200, spawnProcess: fake(c => c.emit('exit', 3)) }), false);
  assert.equal(await startOpener('x', [], { env: {}, settleMs: 200, spawnProcess: fake(c => c.emit('exit', 0)) }), true);
  assert.equal(await startOpener('x', [], { env: {}, settleMs: 50, spawnProcess: fake(() => {}) }), true);
});

test('update check: the app row says updates are off, and the engine row still comes from Control', async () => {
  const control = { version: '0.1.0', updateCheck: async () => ({ app: { status: 'available', offered: '0.2.0', notes: 'Faster.' }, engine: { status: 'current', installed: { version: '1' } }, control: { status: 'available', offered: '0.1.1' } }) };
  const result = await checkComponentUpdates({ control, appVersion: '0.1.0' });
  assert.equal(result.nostroma.status, 'unavailable');
  assert.equal(result.nostroma.canInstall, false);
  assert.equal(result.nostroma.message, APP_UPDATES_OFF);
  assert.equal(result.nostroma.latestVersion, undefined, 'the app installer or Control package of the feed is not offered as this app');
  assert.equal(result.engine.status, 'current', 'engine updates keep their own path');
});

async function freePort() { const s = createServer(); await new Promise(r => s.listen(0, '127.0.0.1', r)); const p = s.address().port; await new Promise(r => s.close(r)); return p; }

/**
 * A host of this test, on a port of its own. A port that was free a moment ago can
 * belong to another host by the time this one starts (the whole suite starts many of
 * them at once), and that other host would answer with its own mode and secret.
 * `identify` says whether the host on the port is this one; when it is not, or the
 * child never came up, the next attempt takes a new port.
 */
async function startHost(extraEnv, identify = async () => true) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const home = await mkdtemp(join(tmpdir(), 'nostroma-host-appui-'));
    const port = await freePort();
    // The mode and the secret belong to this call: nothing inherited from the test process may decide them.
    const env = { ...process.env, NOSTROMA_HOME: home, NOSTROMA_MODELS_DIR: join(home, 'models'), NOSTROMA_PORT: String(port), NOSTROMA_SHARE_PORT: String(await freePort()), NOSTROMA_TUNNEL_PORT: String(await freePort()), NOSTROMA_NO_ACQUIRE: '1', NOSTROMA_NO_BUNDLED_ENGINE: '1' };
    for (const name of ['NOSTROMA_UI_MODE', 'NOSTROMA_SHUTDOWN_TOKEN', 'NOSTROMA_OPENER']) delete env[name];
    const host = spawn(process.execPath, ['server/index.mjs'], { cwd: root, stdio: 'ignore', env: { ...env, ...extraEnv } });
    const exited = new Promise(resolve => host.on('exit', code => resolve(code)));
    let up = false;
    for (let i = 0; i < 300 && !up && host.exitCode === null; i++) { try { up = (await fetch(`http://127.0.0.1:${port}/api/health`)).ok; } catch { await delay(100); } }
    const base = `http://127.0.0.1:${port}`;
    /* The health answer alone is not proof: the port may belong to another host
       that started after freePort() closed its probe. Only a live child that
       answers as this configuration is this test's host. */
    if (up && host.exitCode === null) {
      let ours = false;
      try { ours = await identify(base); } catch { ours = false; }
      if (ours && host.exitCode === null) return { port, host, exited, home, base };
    }
    await stop(host);
    await removeScratch(home);
  }
  throw new Error('a host of this test could not take a port of its own');
}

/** Whether the host on this port is the one this test started: it knows the secret it was given. */
const knowsSecret = async (base, secret) => (await fetch(`${base}/api/control/ui`, {
  method: 'POST', headers: { 'x-nostroma-shutdown': secret, 'content-type': 'application/json' }, body: '{}',
})).status === 200;

/** Ends the host and waits for it: the exit is part of the cleanup, not something to hope for. */
const stop = child => (child.exitCode !== null || child.signalCode !== null ? Promise.resolve()
  : new Promise(resolve => { child.once('exit', resolve); child.kill(); }));
/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => { /* left to the OS */ });

test('browser-mode host over HTTP: mode, Quit needs the client header, then the host stops cleanly and only listens on 127.0.0.1', async () => {
  /* The secret proves this is the host this test started: a browser-mode host of
     another file would pass a mode check, and its port would leave this child out. */
  const secret = 'b'.repeat(64);
  const { port, host, exited, home, base } = await startHost({ NOSTROMA_UI_MODE: 'browser', NOSTROMA_SHUTDOWN_TOKEN: secret },
    async base => (await (await fetch(`${base}/api/app/mode`)).json()).mode === 'browser' && await knowsSecret(base, secret));
  try {
    const mode = await (await fetch(`${base}/api/app/mode`)).json();
    assert.equal(mode.mode, 'browser'); assert.equal(mode.canQuit, true);
    // a plain POST (what a web page could send without asking first) is refused, and so is a page from another site
    assert.equal((await fetch(`${base}/api/app/quit`, { method: 'POST' })).status, 403);
    assert.equal((await fetch(`${base}/api/app/quit`, { method: 'POST', headers: { 'x-nostroma-client': 'ui', origin: 'https://example.com' } })).status, 403);
    // the shell's own routes need the secret
    assert.equal((await fetch(`${base}/api/control/ui`, { method: 'POST', body: '{}' })).status, 403);
    // it is listening on the loopback address only
    const { networkInterfaces } = await import('node:os');
    const other = Object.values(networkInterfaces()).flat().find(i => i && !i.internal && i.family === 'IPv4');
    if (other) await assert.rejects(fetch(`http://${other.address}:${port}/api/health`, { signal: AbortSignal.timeout(2000) }));
    assert.equal((await fetch(`${base}/api/app/quit`, { method: 'POST', headers: { 'x-nostroma-client': 'ui' } })).status, 202);
    assert.equal(await Promise.race([exited, delay(30000).then(() => 'still running')]), 0);
  } finally { await stop(host); await removeScratch(home); }
});

test('window-mode host over HTTP: Quit is refused; the shell (with its secret) registers the bridge and can move the host to browser mode', async () => {
  const secret = 'c'.repeat(64);
  const { host, home, base } = await startHost({ NOSTROMA_UI_MODE: 'window', NOSTROMA_SHUTDOWN_TOKEN: secret, NOSTROMA_OPENER: 'record' },
    base => knowsSecret(base, secret));
  try {
    assert.equal((await fetch(`${base}/api/app/quit`, { method: 'POST', headers: { 'x-nostroma-client': 'ui' } })).status, 409);
    const as = (body, token = secret) => fetch(`${base}/api/control/ui`, { method: 'POST', headers: { 'x-nostroma-shutdown': token, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await as({}, 'd'.repeat(64))).status, 403);
    assert.equal((await as({ bridge: { url: 'http://evil.example:1', token: 'e'.repeat(32) } })).status, 400);
    assert.equal((await as({ bridge: { url: 'http://127.0.0.1:9', token: 'e'.repeat(32) } })).status, 200);
    const moved = await (await as({ mode: 'browser', reason: 'window-failed', open: false })).json();
    assert.equal(moved.mode, 'browser');
    assert.equal((await (await fetch(`${base}/api/app/mode`)).json()).reason, 'window-failed');
  } finally { await stop(host); await removeScratch(home); }
});
