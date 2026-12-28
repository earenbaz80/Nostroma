/**
 * The current project's development server, behind the Workbench's dev button.
 *
 * A project with a `dev` script in its package.json can start that script from
 * this computer, with its output kept for the panel. The URL it prints on a
 * local address is probed until it answers, and only then does the server report
 * itself ready. Stopping ends the whole process tree, so no child stays behind.
 * One entry exists per project folder; nothing here serves files or exposes a
 * route by itself.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { planShell } from './agent/custom-command-run.mjs';
import { childEnv } from './env-compat.mjs';
import { endTreeThenKill, ownGroup } from './process-tree.mjs';

const LOG_MAX = 60_000;
const READY_TIMEOUT_MS = 60_000;
const PROBE_WAIT_MS = 1_200;
const PROBE_EVERY_MS = 150;

const ANSI_PATTERN = /[\u001b\u009b][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;
const LOCAL_URL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[[0-9a-f:.]+\])(?::\d{1,5})?(?:\/[^\s"'<>|│]*)?/gi;

/** Terminal output without colour or cursor codes, with one newline per line. */
export function stripAnsi(text) {
  return String(text ?? '').replace(ANSI_PATTERN, '').replace(/\r\n?/g, '\n');
}

/** The newest local address the output printed, or null when it printed none. */
export function parseDevUrl(text) {
  const clean = stripAnsi(text);
  const found = [...clean.matchAll(LOCAL_URL)].map(match => match[0].replace(/[)\]}>.,;:'"]+$/g, ''));
  for (let index = found.length - 1; index >= 0; index--) {
    try {
      const url = new URL(found[index]);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
      if (url.hostname === '0.0.0.0' || url.hostname === '::') url.hostname = '127.0.0.1';
      return url.toString();
    } catch { /* try the one before it */ }
  }
  return null;
}

/** What a project folder needs to start a dev server, read from its package.json. */
export function devScriptFor(root) {
  const dir = resolve(String(root ?? ''));
  let manifest;
  try {
    if (!statSync(dir).isDirectory()) return { available: false, script: '', command: null, error: 'no-project-folder' };
  } catch {
    return { available: false, script: '', command: null, error: 'no-project-folder' };
  }
  try {
    manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  } catch {
    return { available: false, script: '', command: null, error: null };
  }
  const dev = manifest && typeof manifest === 'object' && manifest.scripts && typeof manifest.scripts === 'object'
    ? manifest.scripts.dev
    : undefined;
  if (typeof dev !== 'string' || !dev.trim()) return { available: false, script: '', command: null, error: null };
  const manager = existsSync(join(dir, 'pnpm-lock.yaml')) ? 'pnpm'
    : existsSync(join(dir, 'yarn.lock')) ? 'yarn'
      : existsSync(join(dir, 'bun.lock')) || existsSync(join(dir, 'bun.lockb')) ? 'bun'
        : 'npm';
  return { available: true, script: dev.trim(), command: `${manager} run dev`, error: null };
}

function spawnDev(command, cwd) {
  const plan = planShell(command, { shell: 'auto' });
  const env = childEnv({
    ...process.env,
    BROWSER: 'none',
    FORCE_COLOR: '0',
    NO_COLOR: '1',
  });
  /* A dev script often calls `node` through another tool (tsx, vite, npm).
     The host itself may have been started without Node's folder on PATH, so
     the folder of the Node running this host goes first for the child. */
  const pathKey = Object.keys(env).find(key => key.toUpperCase() === 'PATH') ?? 'PATH';
  const nodeDir = dirname(process.execPath);
  const parts = String(env[pathKey] ?? '').split(delimiter).filter(Boolean);
  if (nodeDir && !parts.some(part => part.toLowerCase() === nodeDir.toLowerCase())) parts.unshift(nodeDir);
  env[pathKey] = parts.join(delimiter);
  return spawn(plan.file, plan.args, {
    shell: plan.shell,
    cwd,
    env,
    windowsHide: true,
    detached: ownGroup(),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function addressAnswers(url) {
  if (typeof fetch !== 'function') return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_WAIT_MS);
  timer.unref?.();
  try {
    await fetch(url, { method: 'GET', redirect: 'manual', signal: controller.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

const idleState = (info = null) => ({
  available: info?.available === true,
  command: info?.command ?? null,
  status: 'idle',
  running: false,
  url: null,
  log: '',
  error: null,
  exitCode: null,
});

/**
 * One dev-server manager for the host. `spawnProcess`, `probe` and the timings
 * are injectable so the lifecycle can be tested without starting a real server.
 */
export function createDevServers({
  spawnProcess = spawnDev,
  probe = addressAnswers,
  endProcess = endTreeThenKill,
  readyTimeoutMs = READY_TIMEOUT_MS,
  probeMs = PROBE_EVERY_MS,
  logLimit = LOG_MAX,
} = {}) {
  const entries = new Map();

  const publicState = entry => ({
    available: entry.available,
    command: entry.command,
    status: entry.status,
    running: entry.running,
    url: entry.url,
    log: entry.log,
    error: entry.error,
    exitCode: entry.exitCode,
  });

  function clearTimers(entry) {
    if (entry.readyTimer) clearTimeout(entry.readyTimer);
    if (entry.probeTimer) clearTimeout(entry.probeTimer);
    entry.readyTimer = null;
    entry.probeTimer = null;
  }

  /* The panel translates the failure code; the technical cause is only in the log. */
  function note(entry, detail) {
    if (!detail) return;
    const text = stripAnsi(String(detail)).trim();
    if (!text) return;
    const separator = entry.log && !entry.log.endsWith('\n') ? '\n' : '';
    entry.log = (entry.log + separator + text + '\n').slice(-logLimit);
  }

  function abort(entry, code, detail = '') {
    if (entry.ended) return;
    entry.ended = true;
    clearTimers(entry);
    entry.status = 'error';
    entry.running = false;
    entry.url = null;
    entry.error = code;
    note(entry, detail);
    const child = entry.child;
    entry.child = null;
    if (child) endProcess(child, 1500);
  }

  function settle(entry, code, signal, failure) {
    if (entry.ended) return;
    entry.ended = true;
    clearTimers(entry);
    entry.running = false;
    entry.child = null;
    if (entry.stopping || entry.status === 'stopped') {
      entry.status = 'stopped';
      entry.url = null;
      entry.exitCode = null;
      return;
    }
    const wasStarting = entry.status === 'starting';
    if (wasStarting || entry.status === 'ready') {
      const how = code !== null && code !== undefined ? `exit code ${code}` : signal ? `signal ${signal}` : 'the process ending';
      entry.status = 'error';
      entry.error = failure ? 'could-not-start' : wasStarting ? 'stopped-before-ready' : 'stopped-after-ready';
      entry.url = null;
      if (code !== null && code !== undefined) entry.exitCode = code;
      note(entry, failure ?? `The dev server stopped (${how}).`);
    } else if (failure && !entry.error) {
      entry.error = 'could-not-start';
      note(entry, failure);
    }
  }

  function startProbe(entry) {
    if (entry.probing || entry.status !== 'starting') return;
    entry.probing = true;
    const check = async () => {
      if (entry.ended || entry.status !== 'starting') {
        entry.probing = false;
        return;
      }
      const url = entry.url;
      if (!url) {
        entry.probing = false;
        return;
      }
      let ok = false;
      try { ok = await probe(url); } catch { ok = false; }
      if (entry.ended || entry.status !== 'starting') {
        entry.probing = false;
        return;
      }
      if (ok && entry.url === url) {
        entry.probing = false;
        entry.status = 'ready';
        return;
      }
      entry.probeTimer = setTimeout(check, probeMs);
      entry.probeTimer.unref?.();
    };
    void check();
  }

  function start(root) {
    const dir = resolve(String(root ?? ''));
    const info = devScriptFor(dir);
    if (!info.available) {
      return {
        ...idleState(info),
        error: info.error ?? 'no-dev-script',
      };
    }
    const current = entries.get(dir);
    if (current && (current.status === 'starting' || current.status === 'ready')) return publicState(current);
    if (current) {
      current.ended = true;
      current.stopping = true;
      clearTimers(current);
      const old = current.child;
      current.child = null;
      if (old) endProcess(old, 1000);
    }
    const entry = {
      root: dir,
      available: true,
      command: info.command,
      status: 'starting',
      running: true,
      url: null,
      log: '',
      error: null,
      exitCode: null,
      child: null,
      probing: false,
      stopping: false,
      ended: false,
      readyTimer: null,
      probeTimer: null,
    };
    entries.set(dir, entry);
    entry.readyTimer = setTimeout(() => {
      if (entry.status !== 'starting') return;
      abort(entry, entry.url ? 'address-no-answer' : 'no-local-address', `Timed out after ${readyTimeoutMs} ms.`);
    }, readyTimeoutMs);
    entry.readyTimer.unref?.();
    let child;
    try {
      child = spawnProcess(info.command, dir);
    } catch (error) {
      abort(entry, 'could-not-start', `The dev server could not start: ${error?.message ?? error}`);
      return publicState(entry);
    }
    entry.child = child;
    const consume = chunk => {
      if (entry.ended) return;
      const text = stripAnsi(chunk.toString());
      if (!text) return;
      entry.log = (entry.log + text).slice(-logLimit);
      if (entry.status !== 'starting') return;
      const url = parseDevUrl(entry.log.slice(-4000));
      if (url && url !== entry.url) {
        entry.url = url;
        startProbe(entry);
      }
    };
    child.stdout?.on('data', consume);
    child.stderr?.on('data', consume);
    child.on('error', error => settle(entry, null, null, `The dev server could not start: ${error?.message ?? error}`));
    child.on('close', (code, signal) => settle(entry, code ?? null, signal ?? null, null));
    return publicState(entry);
  }

  function status(root) {
    const dir = resolve(String(root ?? ''));
    const entry = entries.get(dir);
    if (entry) return publicState(entry);
    return idleState(devScriptFor(dir));
  }

  function stop(root) {
    const dir = resolve(String(root ?? ''));
    const entry = entries.get(dir);
    if (!entry) return idleState(devScriptFor(dir));
    if (!entry.ended && (entry.running || entry.child)) {
      entry.ended = true;
      entry.stopping = true;
      clearTimers(entry);
      const child = entry.child;
      entry.child = null;
      entry.status = 'stopped';
      entry.running = false;
      entry.url = null;
      entry.error = null;
      entry.exitCode = null;
      if (child) endProcess(child, 1500);
    }
    return publicState(entry);
  }

  function stopAll() {
    for (const root of entries.keys()) stop(root);
  }

  return { start, status, stop, stopAll };
}
