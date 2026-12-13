import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createControl } from '../server/control-runtime.mjs';
import { waitFor } from './helpers/host-ready.mjs';
import { freePort, startOwnHost, startOwnProcess } from './helpers/own-host.mjs';

/**
 * The host's side of "closing always ends what this app started":
 *  - it asks Control to tie each engine's life to the host's own (--die-with-pid),
 *  - it takes every ordinary stop signal down the clean path,
 *  - started by the desktop shell, it leaves when the shell is gone (a kill or a crash is not announced).
 * The owner runtime's side (the engine ends when the host's pid is gone) is tested in tests/terminal.
 */
const root = fileURLToPath(new URL('..', import.meta.url));
const delay = ms => new Promise(r => setTimeout(r, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

test('start asks Control to end the engine with this host; cleanup asks it to end what a lost owner left', async () => {
  const seen = [];
  const control = createControl({
    control: { dir: '/c', python: '/p', cli: '/c/nostroma.py', bundle: { version: '9' } },
    run: async args => { seen.push(args.join(' ')); return { code: 0, json: { ok: true }, text: '', stderr: '' }; },
  });
  await control.start('app-1');
  await control.start('app-2', { dieWithPid: 4242 });
  await control.start('app-3', { dieWithPid: null });
  await control.cleanup();
  assert.deepEqual(seen, [
    `runtime start --profile app-1 --wait 300 --shutdown-timeout 15 --die-with-pid ${process.pid} --output json`,
    'runtime start --profile app-2 --wait 300 --shutdown-timeout 15 --die-with-pid 4242 --output json',
    'runtime start --profile app-3 --wait 300 --shutdown-timeout 15 --output json',
    'runtime cleanup --output json',
  ]);
});

/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => { /* left to the OS */ });

/** The secret is how a host proves it is this test's, not another file's on the same port. */
const secret = 'a'.repeat(64);
const asThisHost = async base => (await fetch(`${base}/api/control/ui`, {
  method: 'POST', headers: { 'x-nostroma-shutdown': secret, 'content-type': 'application/json' }, body: '{}',
})).status === 200;

async function startHost(extraEnv = {}, spawnOptions = {}) {
  const started = await startOwnHost({
    root,
    prepare: async () => {
      const home = await mkdtemp(join(tmpdir(), 'nostroma-host-life-'));
      const port = await freePort();
      return {
        home, port, spawnOptions,
        cleanup: () => removeScratch(home),
        env: { ...process.env, NOSTROMA_HOME: home, NOSTROMA_MODELS_DIR: join(home, 'models'), NOSTROMA_PORT: String(port), NOSTROMA_SHARE_PORT: String(await freePort()), NOSTROMA_TUNNEL_PORT: String(await freePort()), NOSTROMA_REAL_ENGINE: '1', NOSTROMA_SHUTDOWN_TOKEN: secret, ...extraEnv },
      };
    },
    identify: asThisHost,
  });
  // The host goes first and the scratch folder after it, whatever order the hooks were registered in: a file still
  // locked on Windows must not throw here and leave the host holding the whole test file open.
  return { host: started.host, port: started.port, home: started.home, done: () => started.stop() };
}

test('SIGTERM and SIGHUP end the host through the clean shutdown (exit 0)', { skip: process.platform === 'win32' && 'Windows has no SIGTERM/SIGHUP to send' }, async t => {
  for (const signal of ['SIGTERM', 'SIGHUP']) {
    const h = await startHost();
    t.after(h.done);
    const exited = new Promise(r => h.host.once('exit', (code, sig) => r({ code, sig })));
    h.host.kill(signal);
    const result = await Promise.race([exited, delay(20000).then(() => 'timeout')]);
    assert.notEqual(result, 'timeout', `${signal}: the host did not end`);
    assert.deepEqual(result, { code: 0, sig: null }, signal);
  }
});

test('Started by the shell (NOSTROMA_EXIT_WITH_PARENT=1), the host leaves when its parent is killed', async t => {
  // A stand-in shell: it starts the host and then waits to be killed hard. Its host must prove it is this test's.
  const h = await startOwnProcess({
    prepare: async () => {
      const home = await mkdtemp(join(tmpdir(), 'nostroma-host-parent-'));
      const port = await freePort();
      return { home, port, cleanup: () => removeScratch(home) };
    },
    start: async ({ home, port }) => {
      const shell = spawn(process.execPath, ['-e', `
        const {spawn}=require('node:child_process');
        const h=spawn(process.execPath,['server/index.mjs'],{cwd:${JSON.stringify(root)},stdio:'ignore',env:{...process.env,NOSTROMA_EXIT_WITH_PARENT:'1',NOSTROMA_HOME:${JSON.stringify(home)},NOSTROMA_MODELS_DIR:${JSON.stringify(join(home, 'models'))},NOSTROMA_PORT:'${port}',NOSTROMA_SHARE_PORT:'${await freePort()}',NOSTROMA_TUNNEL_PORT:'${await freePort()}',NOSTROMA_REAL_ENGINE:'1',NOSTROMA_SHUTDOWN_TOKEN:'${secret}'}});
        console.log(h.pid);
        setInterval(()=>{},1000);
      `      ], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
      const exited = new Promise(done => shell.once('exit', done));
      let log = '';
      shell.stdout.on('data', chunk => { log += chunk; });
      const hostPid = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('the stand-in shell did not print its host pid')), 10000);
        const check = () => {
          const match = /^(\d+)/.exec(log.trim());
          if (match) { clearTimeout(timer); resolve(Number(match[1])); }
        };
        shell.stdout.on('data', check);
        check();
        shell.once('exit', () => { clearTimeout(timer); reject(new Error('the stand-in shell ended before it started its host')); });
      });
      return {
        shell, hostPid,
        gone: () => !alive(hostPid) || shell.exitCode !== null,
        stop: async () => {
          try { process.kill(hostPid, 'SIGKILL'); } catch { /* gone */ }
          if (shell.exitCode === null) shell.kill('SIGKILL');
          await exited;
        },
      };
    },
    identify: asThisHost,
  });
  t.after(h.stop);
  assert.ok(alive(h.hostPid));
  h.shell.kill('SIGKILL');                         // TerminateProcess on Windows: nothing is announced
  await waitFor({ probe: () => ({ hostPid: h.hostPid, alive: alive(h.hostPid) }), done: seen => !seen.alive, what: `the host ${h.hostPid} to leave its killed shell`, timeoutMs: 20000 });
  let reachable = true;
  try { await fetch(`http://127.0.0.1:${h.port}/api/health`, { signal: AbortSignal.timeout(1500) }); } catch { reachable = false; }
  assert.equal(reachable, false, 'the port is free again');
});

test('Without NOSTROMA_EXIT_WITH_PARENT a host started from a source checkout does not follow its parent', async t => {
  const h = await startHost();
  t.after(h.done);
  t.after(() => h.host.kill('SIGKILL'));
  await delay(2500);
  assert.equal(alive(h.host.pid), true);
});

test('a restart inside the app hands the successor the app\u2019s pid, and it stays while the host that started it ends', async t => {
  // A stand-in app: it starts the host (NOSTROMA_EXIT_WITH_PARENT=1) and says which pid it got and how it ended.
  // Its host must prove it is this test's.
  const h = await startOwnProcess({
    prepare: async () => {
      const home = await mkdtemp(join(tmpdir(), 'nostroma-host-restart-'));
      const port = await freePort();
      return { home, port, cleanup: () => removeScratch(home) };
    },
    start: async ({ home, port }) => {
      let log = '';
      const shell = spawn(process.execPath, ['-e', `
        const {spawn}=require('node:child_process');
        const h=spawn(process.execPath,['server/index.mjs'],{cwd:${JSON.stringify(root)},stdio:'ignore',env:{...process.env,NOSTROMA_EXIT_WITH_PARENT:'1',NOSTROMA_HOME:${JSON.stringify(home)},NOSTROMA_MODELS_DIR:${JSON.stringify(join(home, 'models'))},NOSTROMA_PORT:'${port}',NOSTROMA_SHARE_PORT:'${await freePort()}',NOSTROMA_TUNNEL_PORT:'${await freePort()}',NOSTROMA_REAL_ENGINE:'1',NOSTROMA_SHUTDOWN_TOKEN:'${secret}'}});
        console.log('pid ' + h.pid);
        h.on('exit', code => console.log('exit ' + code));
        setInterval(()=>{},1000);
      `      ], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
      const exited = new Promise(done => shell.once('exit', done));
      shell.stdout.on('data', chunk => { log += chunk; });
      const said = pattern => {
        for (const line of log.split('\n')) {
          const match = pattern.exec(line.trim());
          if (match) return Number(match[1]);
        }
        return null;
      };
      const hostPid = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('the stand-in app did not say which host pid it started')), 10000);
        const check = () => { const first = said(/^pid (\d+)$/); if (first) { clearTimeout(timer); resolve(first); } };
        shell.stdout.on('data', check);
        check();
        shell.once('exit', () => { clearTimeout(timer); reject(new Error('the stand-in app ended before it started its host')); });
      });
      return {
        shell, hostPid, said,
        gone: () => !alive(hostPid) || shell.exitCode !== null,
        stop: async () => {
          try { process.kill(hostPid, 'SIGKILL'); } catch { /* gone */ }
          if (shell.exitCode === null) shell.kill('SIGKILL');
          await exited;
        },
      };
    },
    identify: asThisHost,
  });
  t.after(h.stop);
  const base = h.base;
  const said = h.said;
  const healthy = async () => {
    try { return (await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1500) })).ok; }
    catch { return false; }
  };

  await waitFor({ probe: async () => ({ up: await healthy() }), done: seen => seen.up, what: `${base}/api/health from the host the app started`, intervalMs: 100 });
  const first = said(/^pid (\d+)$/);
  assert.ok(first, 'the app says which pid it started');

  const asked = await fetch(`${base}/api/app/restart`, { method: 'POST', headers: { 'x-nostroma-client': 'ui' } });
  assert.equal(asked.status, 202, 'the host takes the request');

  await waitFor({
    probe: () => ({ pid: said(/^pid (\d+)$/), exit: said(/^exit (\d+)$/), gone: !alive(first) }),
    done: seen => seen.gone && seen.pid !== null && seen.exit !== null,
    what: `the host ${first} to end with its exit line and the app to start its successor`, timeoutMs: 20000,
  });
  assert.equal(said(/^exit (\d+)$/), 75, 'the app reads it as a restart and starts it again');

  await waitFor({ probe: async () => ({ up: await healthy() }), done: seen => seen.up, what: `the successor on ${base}`, intervalMs: 100, timeoutMs: 60000 });
  /* The host that started it has ended and the app is alive. The successor follows the app (the pid it was handed), so
     it stays; before that it inherited "my parent" and left with the host that had just ended, taking the new profile
     down with it. */
  await delay(3000);
  assert.equal(await healthy(), true, 'the successor stays while the app is alive, though the host that started it ended');

  h.shell.kill('SIGKILL');   // TerminateProcess on Windows: nothing is announced
  await waitFor({ probe: async () => ({ up: await healthy() }), done: seen => !seen.up, what: 'the successor to leave with the app', intervalMs: 100, timeoutMs: 20000 });
});
