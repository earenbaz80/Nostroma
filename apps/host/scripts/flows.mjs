#!/usr/bin/env node
/**
 * Runs every recorded flow and reports which ones fail.
 *
 *   node scripts/flows.mjs            all flows
 *   node scripts/flows.mjs chat unread  only these
 *   node scripts/flows.mjs --url http://127.0.0.1:8811 chat   against an app already running
 *   node scripts/flows.mjs --no-build                         skip the build
 *
 * Why this exists: two flows silently stopped testing anything — one waited for
 * a button the completed setup screen correctly no longer shows, the other kept
 * a CSS class that had been renamed. Both looked like regressions when they were
 * finally run, and neither had been exercised in weeks. A suite nobody runs is
 * not a suite, so the whole set is one command now.
 *
 * It runs its own app: a host built into a temporary home, on a port nobody
 * else uses, so a flow cannot read the chats of whoever is working and a
 * half-finished working tree cannot change what the flows see. The setup flag
 * is pre-answered the way "Skip to the app" answers it, so the flows start in
 * the shell; the `setup` flow asks the host for the flag itself.
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
// fileURLToPath, not .pathname: on Windows the latter keeps '/G:/a b/' (a leading slash and
// percent-encoded spaces, so the reads below asked for G:\G:\a%20b).
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const flagValue = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const givenUrl = flagValue('--url');
const noBuild = args.includes('--no-build');

const source = readFileSync(`${ROOT}scripts/flow.mjs`, 'utf8');
const all = [...new Set([...source.matchAll(/flow === '([a-z-]+)'/g)].map((m) => m[1]))].sort();
const wanted = args.filter((a) => !a.startsWith('-') && a !== givenUrl);
const flows = wanted.length ? wanted.filter((f) => all.includes(f)) : all;

if (wanted.length && flows.length !== wanted.length) {
  const unknown = wanted.filter((f) => !all.includes(f));
  console.error(`Unknown flow(s): ${unknown.join(', ')}`);
  console.error(`Available: ${all.join(', ')}`);
  process.exit(2);
}

const freePort = () => new Promise((done) => {
  const probe = createServer();
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => done(port));
  });
});

const health = async (base, ms) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) return true;
    } catch { /* not up yet */ }
    await new Promise((done) => setTimeout(done, 250));
  }
  return false;
};

/** The state "Skip to the app" leaves: the shell, not the wizard, and nothing of anyone else's. */
const seedHome = (home) => {
  mkdirSync(join(home, 'data'), { recursive: true });
  writeFileSync(join(home, 'data', 'state.json'), `${JSON.stringify({
    version: 1,
    setup: { complete: true, dismissed: true, flowVersion: 2, step: 4, history: [] },
    /* A home with no model greets every chat with "Choose a model", so Send
       does nothing and the flows that wait for a reply time out. The design
       ladder needs no file to load: seed one installed model and make it the
       loaded one, as the Models screen would. */
    installed: { 'qwen38-q4_k_m': { installedAt: new Date().toISOString(), simulated: true } },
    current: 'qwen38-q4_k_m',
    loaded: 'qwen38-q4_k_m',
  }, null, 2)}\n`);
};

const stop = (child) => {
  if (!child || child.exitCode !== null) return Promise.resolve();
  const gone = new Promise((done) => child.once('exit', done));
  if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGTERM');
  return Promise.race([gone, new Promise((done) => setTimeout(done, 5000))]);
};

/**
 * The line of a Playwright failure that names what was waited for, or the last line.
 *
 * Every kind of call waits the same way — `waiting for locator(...)`, `waiting for
 * getByRole(...)` — and the flow scripts do not catch it, so Node prints the stack
 * and its last line is "Node.js v26.x", which named nothing at all.
 */
const reasonOf = (raw) => {
  /* Playwright dims the call log with escape codes, so the line that names the
     selector began with `\u001b[2m` and never matched: every report was the
     unhelpful "page.click: Timeout 30000ms exceeded". */
  const out = raw.replace(/\u001b\[[0-9;]*m/g, '');
  const lines = out.split('\n').map((l) => l.trim()).filter(Boolean);
  const at = lines.find((l) => /^- waiting for /.test(l));
  if (at) return at.replace(/^- /, '').slice(0, 120);
  const call = lines.find((l) => /^[\w.]+: Timeout \d+ms exceeded/.test(l));
  if (call) return call.slice(0, 120);
  return (lines.at(-1) ?? 'failed').slice(0, 120);
};

let base = givenUrl;
let host = null;
let home = null;
if (!base) {
  if (!noBuild) {
    process.stdout.write('building the app… ');
    try {
      await run(process.execPath, [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--logLevel', 'warn'],
        { cwd: ROOT, timeout: 300_000 });
      console.log('done');
    } catch (err) {
      console.log('FAILED');
      console.error(`${err.stdout ?? ''}${err.stderr ?? ''}`.trim().split('\n').slice(-12).join('\n'));
      process.exit(1);
    }
  }
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-flows-'));
  home = join(dir, 'home');
  const workspace = join(dir, 'ws');
  mkdirSync(workspace, { recursive: true });
  seedHome(home);
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  host = spawn(process.execPath, [join(ROOT, 'server', 'index.mjs'), '--dist', join(ROOT, 'dist')], {
    cwd: ROOT,
    env: { ...process.env, NOSTROMA_HOME: home, NOSTROMA_WORKSPACE: workspace, NOSTROMA_PORT: String(port) },
    stdio: 'ignore',
  });
  if (!(await health(base, 60_000))) {
    await stop(host);
    rmSync(dir, { recursive: true, force: true });
    console.error('The app did not answer on its own home; nothing was run.');
    process.exit(1);
  }
  console.log(`app: ${base} (temporary home and workspace)`);
}

const failed = [];
for (const flow of flows) {
  process.stdout.write(`${flow.padEnd(16)} `);
  try {
    const { stdout } = await run(process.execPath, ['scripts/flow.mjs', flow], {
      /* NOSTROMA_URL, the name flow.mjs reads: plain URL was ignored, so every
         flow ran against the dev server on :5199 and its chats. */
      cwd: ROOT, timeout: 180_000, env: { ...process.env, NOSTROMA_URL: base, ...(home ? { NOSTROMA_HOME: home } : {}) },
    });
    const last = stdout.trim().split('\n').filter(Boolean).pop() ?? '';
    console.log(last.slice(0, 78));
  } catch (err) {
    const out = `${err.stdout ?? ''}${err.stderr ?? ''}`;
    console.log(`FAIL — ${/Timeout .*exceeded/.test(out) ? `timed out on ${reasonOf(out)}` : reasonOf(out)}`);
    failed.push(flow);
  }
}

if (host) {
  await stop(host);
  rmSync(join(home, '..'), { recursive: true, force: true });
}

console.log(
  failed.length
    ? `\nflows: ${failed.length} of ${flows.length} failed — ${failed.join(', ')}`
    : `\nflows: all ${flows.length} passed`,
);
process.exit(failed.length ? 1 : 0);
