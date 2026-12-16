/**
 * A host that never answers /api/health must not keep its test worker alive.
 *
 * The three host tests (bad-host-header, chat-store-api, profiles-password-api) wait for the host in
 * a 300 × 100 ms loop. If the host is still not up, the loop helper kills it and waits for its exit
 * before the test's assertion fails. A live child would hold the worker's event loop open and the
 * whole suite with it, as happened when a slow start left hosts from the old run running.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { freePort, waitForHostStart } from './helpers/own-host.mjs';

const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };

test('a host that does not start in the loop is killed before the test fails, leaving no live child', async () => {
  const port = await freePort();   // nothing listens here, so /api/health never answers
  const host = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const exit = new Promise(resolve => host.once('exit', (code, signal) => resolve({ code, signal })));
  assert.equal(alive(host.pid), true, 'the fake host is running before the wait');

  // The same code path the host tests use, with fewer tries so the test stays fast: the defaults are 300 × 100 ms.
  const up = await waitForHostStart(host, { exit, port, tries: 3, delayMs: 10 });

  assert.equal(up, false, 'the host did not start');
  assert.equal(host.exitCode !== null || host.signalCode !== null, true, 'the host process ended before the wait returned');
  assert.equal(alive(host.pid), false, 'the host process is killed and not left alive');
  assert.throws(() => assert.ok(up, 'host started'), { name: 'AssertionError', message: /host started/ }, 'the test fails with the startup error');
});
