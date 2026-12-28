import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFreePort, listenProblem } from '../server/ports.mjs';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const hold = port => new Promise(resolve => { const s = net.createServer(); s.listen(port, '127.0.0.1', () => resolve(s)); });

/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ }
};

test('a taken preferred port gives the next free one, never the taken one', async () => {
  const first = await hold(0); const taken = first.address().port;
  try {
    const got = await findFreePort(taken, '127.0.0.1');
    assert.notEqual(got, taken);
    assert.ok(got > 0);
    // Under heavy Windows load the consecutive tries can fail and the helper falls back to an
    // ephemeral port. Retry that fallback if it picks the free skipped port; an ignored skip
    // returns got on every try.
    let skipped = got;
    for (let attempt = 0; attempt < 3 && skipped === got; attempt += 1) {
      skipped = await findFreePort(got, '127.0.0.1', { skip: [got], tries: 50 });
    }
    assert.notEqual(skipped, got);
  } finally { first.close(); }
});

test('the plain sentences name the cause and the one next step', () => {
  const use = listenProblem({ code: 'EADDRINUSE' }, 8791);
  assert.match(use, /Port 8791 is already in use/); assert.match(use, /NOSTROMA_PORT/);
  const denied = listenProblem({ code: 'EACCES' }, 8792, '127.0.0.1', 'win32');
  assert.match(denied, /Hyper-V, WSL and Docker/); assert.match(denied, /excludedportrange/); assert.match(denied, /NOSTROMA_PORT/);
  assert.doesNotMatch(denied, /EACCES|permission denied/i);
});

test('F12: the permission-denied sentence follows the platform, Windows keeps its own', () => {
  const win = listenProblem({ code: 'EACCES' }, 8792, '127.0.0.1', 'win32');
  assert.match(win, /^Windows or a firewall does not let Nostroma use port 8792\. Hyper-V, WSL and Docker/);
  for (const platform of ['linux', 'darwin']) {
    const other = listenProblem({ code: 'EACCES' }, 80, '127.0.0.1', platform);
    assert.equal(other, 'This system does not let Nostroma use port 80. On Linux and macOS, ports below 1024 need administrator rights. Start Nostroma with another port (NOSTROMA_PORT), for example 8801.');
    assert.doesNotMatch(other, /Windows|Hyper-V|netsh/);
  }
  assert.equal(listenProblem({ code: 'EACCES' }, 80), listenProblem({ code: 'EACCES' }, 80, '127.0.0.1', process.platform));
});

test('the host on a taken port prints the plain sentence and exits, with no stack trace', async t => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'nostroma-port-')));
  const blocker = await hold(0); t.after(() => blocker.close());
  const port = blocker.address().port;
  const child = spawn(process.execPath, ['server/index.mjs'], { cwd, env: { ...process.env, NOSTROMA_HOME: home, NOSTROMA_PORT: String(port), NOSTROMA_MODELS_DIR: join(home, 'm') } });
  // Registered in this order, because hooks run in the order they were registered: the host has to be gone before its
  // scratch folder is removed, and a file still locked on Windows must not throw here and leave that host holding the
  // whole test file open.
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) { child.kill(); await new Promise(r => child.once('exit', r)); } });
  t.after(() => removeScratch(home));
  let err = ''; child.stderr.on('data', d => { err += d; });
  const code = await new Promise(resolve => { const timer = setTimeout(() => { child.kill(); resolve('timeout'); }, 30000); child.once('exit', c => { clearTimeout(timer); resolve(c); }); });
  assert.equal(code, 1, err);
  assert.match(err, new RegExp(`Port ${port} is already in use`));
  assert.doesNotMatch(err, /at Server\.setupListenHandle/);
});
