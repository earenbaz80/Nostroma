import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { waitForHostStart } from './helpers/own-host.mjs';

// QA 0213: the host's start-up probed the share port on 0.0.0.0 (index.mjs), which makes Windows Defender Firewall show "has blocked some
// features of Node.js" on the first start of every new install path. Nothing the host does at start (or before sharing is turned on) may listen
// on an address other than the loopback address.
const cwd = fileURLToPath(new URL('..', import.meta.url));
const freePort = () => new Promise(resolve => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ }
};

test('every listen() of the host process, from its start until it answers, is on the loopback address', async t => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'nostroma-loop-')));
  const log = join(home, 'listen-calls.jsonl');
  const hook = join(home, 'hook.cjs');
  writeFileSync(hook, `const fs = require('fs'); const net = require('net'); const dgram = require('dgram');
const note = (what, args) => { try { fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ what, args: args.map(a => (typeof a === 'function' ? null : a)) }) + '\\n'); } catch {} };
const l = net.Server.prototype.listen; net.Server.prototype.listen = function (...a) { note('listen', a); return l.apply(this, a); };
const b = dgram.Socket.prototype.bind; dgram.Socket.prototype.bind = function (...a) { note('bind', a); return b.apply(this, a); };\n`);
  const port = await freePort();
  const env = { ...process.env, NOSTROMA_HOME: home, NOSTROMA_PORT: String(port), NOSTROMA_MODELS_DIR: join(home, 'm') };
  /* The preload goes in argv, not in NODE_OPTIONS: a temporary folder with a space in its path cannot survive that string being split. */
  delete env.NOSTROMA_SHARE_PORT; delete env.NOSTROMA_TUNNEL_PORT; delete env.NOSTROMA_BIND;
  const child = spawn(process.execPath, ['--require', hook, 'server/index.mjs'], { cwd, env });
  const exit = new Promise(r => child.once('exit', (code, signal) => r({ code, signal })));
  let err = ''; child.stderr.on('data', d => { err += d; });
  // Registered in this order, because hooks run in the order they were registered: the host has to be gone before its
  // scratch folder is removed, and a file still locked on Windows must not throw here and leave that host holding the
  // whole test file open.
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) { child.kill(); await new Promise(r => child.once('exit', r)); } });
  t.after(() => removeScratch(home));
  const up = await waitForHostStart(child, { exit, port });
  assert.ok(up, 'the host answers: ' + err.slice(-400));
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  assert.ok(calls.some(c => c.what === 'listen'), 'the hook saw the host listen');
  for (const c of calls) {
    const host = c.args.find(a => typeof a === 'string');
    // listen(port, host, cb): the host is the string argument; no string means "all addresses", which is what the firewall asks about
    assert.ok(host === '127.0.0.1' || host === '::1', `${c.what}(${JSON.stringify(c.args)}) is not on the loopback address`);
  }
});
