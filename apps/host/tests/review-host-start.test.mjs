/**
 * The host starts with the review bridge on. The bridge writes the review choice where the app's MCP server reads
 * it; a failure to write that file must not keep the host from starting. This test starts the real host twice, so a
 * broken start is caught before a person sees a dead window.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { waitForHost } from './helpers/host-ready.mjs';

const HOST = resolve(import.meta.dirname, '..', 'server', 'index.mjs');
const ROOT = resolve(import.meta.dirname, '..');

const freePort = () => new Promise(resolvePort => {
  const socket = createServer();
  socket.listen(0, '127.0.0.1', () => {
    const { port } = socket.address();
    socket.close(() => resolvePort(port));
  });
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (check, what, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const found = await check();
    if (found) return found;
    await sleep(50);
  }
  throw new Error(`never happened: ${what}`);
};

async function startHost(t, home) {
  const port = await freePort();
  const child = spawn(process.execPath, [HOST], {
    cwd: ROOT,
    env: {
      ...process.env,
      NOSTROMA_HOME: home,
      NOSTROMA_MODELS_DIR: join(home, 'models'),
      NOSTROMA_WORKSPACE: join(home, 'work'),
      NOSTROMA_COMPONENTS_DIR: join(home, 'components'),
      NOSTROMA_PORT: String(port),
      NOSTROMA_SHARE_PORT: String(await freePort()),
      NOSTROMA_TUNNEL_PORT: String(await freePort()),
      NOSTROMA_REAL_ENGINE: '0',
      NOSTROMA_NO_ACQUIRE: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let log = '';
  child.stdout.on('data', chunk => { log += chunk; });
  child.stderr.on('data', chunk => { log += chunk; });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGKILL');
    await new Promise(done => child.once('exit', done));
  };
  t.after(stop);
  const base = `http://127.0.0.1:${port}`;
  await waitForHost({
    probe: async () => (await fetch(`${base}/api/health`)).ok,
    child,
    log: () => log,
    intervalMs: 100,
    what: `${base}/api/health`,
  });
  return { base, stop, log: () => log };
}

test('the host starts with the review bridge on and keeps the choice across a restart', async t => {
  const home = mkdtempSync(join(tmpdir(), 'nostroma-review-host-'));
  t.after(() => { try { rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } });
  const bridgeFile = join(home, 'data', 'agent', 'nostroma-tools.json');

  const first = await startHost(t, home);
  assert.equal((await fetch(`${first.base}/api/agent/status`)).status, 200, 'the agent status initializes the review bridge');
  const saved = await fetch(`${first.base}/api/agent/tools`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reviewTurn: true }),
  });
  assert.equal(saved.status, 200);
  const view = await saved.json();
  assert.equal(view.reviewTurn, true, 'the host takes the review choice');
  await until(() => existsSync(bridgeFile), 'the review bridge file');
  assert.equal(JSON.parse(readFileSync(bridgeFile, 'utf8')).reviewTurn, true, 'the bridge carries the review choice');

  await first.stop();

  const second = await startHost(t, home);
  assert.equal((await fetch(`${second.base}/api/agent/status`)).status, 200, 'the agent status initializes after the restart');
  const tools = await (await fetch(`${second.base}/api/agent/tools`)).json();
  assert.equal(tools.reviewTurn, true, 'the choice survives the restart');
  assert.equal(JSON.parse(readFileSync(bridgeFile, 'utf8')).reviewTurn, true, 'the bridge file is still readable after the restart');
  assert.doesNotMatch(second.log(), /could not write its tool settings|Cannot find module|ERR_/, 'the host reported no start failure');
});
