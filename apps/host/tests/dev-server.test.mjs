import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDevServers, devScriptFor, parseDevUrl, stripAnsi } from '../server/dev-server.mjs';

const scratch = [];
function project(manifest, files = []) {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-dev-server-'));
  scratch.push(dir);
  if (manifest) writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest));
  for (const file of files) writeFileSync(join(dir, file), '');
  return dir;
}
process.on('exit', () => {
  for (const dir of scratch) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* left to the OS */ } }
});

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.pid = 0;
  return child;
}

async function until(check, timeoutMs = 1500) {
  const untilAt = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > untilAt) throw new Error('timed out waiting for the dev server state');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

test('a project has a dev server only when package.json has a dev script', () => {
  const plain = project({ scripts: { build: 'vite build' } });
  assert.equal(devScriptFor(plain).available, false);
  assert.equal(devScriptFor(project(null)).available, false);
  assert.equal(devScriptFor(join(plain, 'missing')).available, false);
  assert.equal(devScriptFor(join(plain, 'missing')).error, 'no-project-folder');

  const npm = project({ scripts: { dev: 'vite' } });
  assert.deepEqual(devScriptFor(npm), { available: true, script: 'vite', command: 'npm run dev', error: null });

  const pnpm = project({ scripts: { dev: 'vite' } }, ['pnpm-lock.yaml']);
  assert.equal(devScriptFor(pnpm).command, 'pnpm run dev');
  const yarn = project({ scripts: { dev: 'vite' } }, ['yarn.lock']);
  assert.equal(devScriptFor(yarn).command, 'yarn run dev');
  const bun = project({ scripts: { dev: 'vite' } }, ['bun.lockb']);
  assert.equal(devScriptFor(bun).command, 'bun run dev');
});

test('the dev server address is read from log output without colour codes', () => {
  const vite = '\u001b[32m  VITE v6.0.0\u001b[0m  ready in 300 ms\n\n  \u001b[1m➜\u001b[0m  \u001b[1mLocal\u001b[0m:   \u001b[36mhttp://localhost:5173/\u001b[0m\n  \u001b[1m➜\u001b[0m  \u001b[1mNetwork\u001b[0m: \u001b[36mhttp://192.168.1.4:5173/\u001b[0m\n';
  assert.equal(stripAnsi(vite).includes('\u001b'), false);
  assert.equal(parseDevUrl(vite), 'http://localhost:5173/');
  assert.equal(parseDevUrl('listening on http://0.0.0.0:3000'), 'http://127.0.0.1:3000/');
  assert.equal(parseDevUrl('local http://127.0.0.1:8080 first, then http://localhost:5173/app'), 'http://localhost:5173/app');
  assert.equal(parseDevUrl('only http://example.com:5173/ here'), null);
  assert.equal(parseDevUrl('no address yet'), null);
});

test('start collects the log, waits for the local address, and becomes ready', async () => {
  const dir = project({ scripts: { dev: 'vite' } });
  const children = [];
  let probeUrl = '';
  const ended = [];
  const server = createDevServers({
    spawnProcess: (command, cwd) => {
      assert.equal(command, 'npm run dev');
      assert.equal(cwd, dir);
      const child = fakeChild();
      children.push(child);
      return child;
    },
    probe: async url => { probeUrl = url; return true; },
    endProcess: (child, graceMs) => ended.push({ child, graceMs }),
    probeMs: 5,
  });

  assert.deepEqual(server.status(dir), { available: true, command: 'npm run dev', status: 'idle', running: false, url: null, log: '', error: null, exitCode: null });
  const started = server.start(dir);
  assert.equal(started.status, 'starting');
  assert.equal(started.running, true);
  assert.equal(children.length, 1);
  assert.equal(server.start(dir).status, 'starting');
  assert.equal(children.length, 1, 'a second start while running keeps the same process');

  children[0].stdout.write('\u001b[32m  VITE ready\u001b[0m\n  Local: http://localhost:5173/\n');
  await until(() => server.status(dir).status === 'ready');
  const ready = server.status(dir);
  assert.equal(ready.url, 'http://localhost:5173/');
  assert.equal(ready.running, true);
  assert.equal(probeUrl, 'http://localhost:5173/');
  assert.match(ready.log, /VITE ready/);
  assert.match(ready.log, /http:\/\/localhost:5173\//);
  assert.equal(ready.log.includes('\u001b'), false);

  const stopped = server.stop(dir);
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.running, false);
  assert.equal(stopped.url, null);
  assert.equal(ended.length, 1);
  assert.equal(ended[0].child, children[0]);
});

test('a process that exits before it is ready reports the error and keeps its log', async () => {
  const dir = project({ scripts: { dev: 'vite' } });
  const children = [];
  const server = createDevServers({
    spawnProcess: () => { const child = fakeChild(); children.push(child); return child; },
    probe: async () => true,
    endProcess: () => {},
  });
  server.start(dir);
  children[0].stderr.write('Error: Cannot find module vite\n');
  children[0].emit('close', 1, null);
  const failed = server.status(dir);
  assert.equal(failed.status, 'error');
  assert.equal(failed.running, false);
  assert.equal(failed.url, null);
  assert.equal(failed.exitCode, 1);
  assert.equal(failed.error, 'stopped-before-ready');
  assert.match(failed.log, /Cannot find module vite/);
  assert.match(failed.log, /exit code 1/);
});

test('a process that exits while ready reports the error', async () => {
  const dir = project({ scripts: { dev: 'vite' } });
  const children = [];
  const server = createDevServers({
    spawnProcess: () => { const child = fakeChild(); children.push(child); return child; },
    probe: async () => true,
    endProcess: () => {},
    probeMs: 5,
  });
  server.start(dir);
  children[0].stdout.write('Local: http://localhost:5173/\n');
  await until(() => server.status(dir).status === 'ready');
  children[0].emit('close', 0, null);
  const failed = server.status(dir);
  assert.equal(failed.status, 'error');
  assert.equal(failed.running, false);
  assert.equal(failed.url, null);
  assert.equal(failed.exitCode, 0);
  assert.equal(failed.error, 'stopped-after-ready');
  assert.match(failed.log, /stopped \(exit code 0\)/);
});

test('a server that never prints an address or never answers times out and ends its process', async () => {
  const dir = project({ scripts: { dev: 'vite' } });
  const children = [];
  const ended = [];
  const server = createDevServers({
    spawnProcess: () => { const child = fakeChild(); children.push(child); return child; },
    probe: async () => false,
    endProcess: child => ended.push(child),
    readyTimeoutMs: 40,
    probeMs: 5,
  });
  server.start(dir);
  await until(() => server.status(dir).status === 'error');
  assert.equal(server.status(dir).error, 'no-local-address');
  assert.equal(ended.length, 1);

  const second = createDevServers({
    spawnProcess: () => { const child = fakeChild(); children.push(child); return child; },
    probe: async () => false,
    endProcess: child => ended.push(child),
    readyTimeoutMs: 40,
    probeMs: 5,
  });
  const started = second.start(dir);
  assert.equal(started.status, 'starting');
  children[children.length - 1].stdout.write('Local: http://localhost:5173/\n');
  await until(() => second.status(dir).status === 'error');
  assert.equal(second.status(dir).error, 'address-no-answer');
});

test('a real dev process starts, answers at the logged address, and stops', async () => {
  const dir = project({ scripts: { dev: 'node dev.cjs' } });
  writeFileSync(join(dir, 'dev.cjs'), [
    "const http = require('node:http');",
    "const server = http.createServer((req, res) => { res.setHeader('content-type', 'text/plain'); res.end('dev-ok'); });",
    "server.listen(0, '127.0.0.1', () => console.log('Local: http://127.0.0.1:' + server.address().port + '/'));",
  ].join('\n'));
  const server = createDevServers({ readyTimeoutMs: 15000, probeMs: 25 });
  const started = server.start(dir);
  assert.equal(started.status, 'starting');
  await until(() => server.status(dir).status !== 'starting', 12000);
  const ready = server.status(dir);
  assert.equal(ready.status, 'ready', ready.error ?? ready.log);
  assert.match(ready.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.match(ready.log, /Local: http:\/\/127\.0\.0\.1:/);
  const answer = await fetch(ready.url);
  assert.equal(answer.status, 200);
  assert.equal(await answer.text(), 'dev-ok');
  const stopped = server.stop(dir);
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.running, false);
});

test('a project without a dev script cannot start, and stopAll stops every running project', () => {
  const plain = project({ scripts: { build: 'vite build' } });
  let spawns = 0;
  const server = createDevServers({ spawnProcess: () => { spawns++; return fakeChild(); }, endProcess: () => {} });
  const refused = server.start(plain);
  assert.equal(refused.available, false);
  assert.equal(refused.status, 'idle');
  assert.equal(refused.error, 'no-dev-script');
  assert.equal(spawns, 0);

  const one = project({ scripts: { dev: 'vite' } });
  const two = project({ scripts: { dev: 'vite' } });
  server.start(one);
  server.start(two);
  assert.equal(server.status(one).status, 'starting');
  assert.equal(server.status(two).status, 'starting');
  server.stopAll();
  assert.equal(server.status(one).status, 'stopped');
  assert.equal(server.status(two).status, 'stopped');
});
