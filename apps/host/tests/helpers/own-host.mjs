/**
 * A process of one test, on a port that belongs to that process.
 *
 * A port free a moment ago can belong to another process by the time this one starts:
 * the whole suite starts many hosts at once. The test would then talk to the wrong
 * host, with the wrong mode, the wrong secret or the wrong profile. `prepare` builds
 * one attempt (its folder, its port, its env); `start` runs the thing that must answer;
 * `identify` says whether what answers on the port is this attempt's. When it is not,
 * or the process never came up, the attempt is cleaned up and the next one takes a
 * new port.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';

export const delay = ms => new Promise(done => setTimeout(done, ms));

export async function freePort() {
  const server = createServer();
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const port = server.address().port;
  await new Promise(done => server.close(done));
  return port;
}

/** Runs one attempt at a time until `identify` accepts the process on the port. `start` returns `gone` and `stop`. */
/**
 * Waits for a newly spawned host to answer /api/health (300 tries × 100 ms = 30 s by default).
 * If it never answers, kills it and waits for its exit before returning false, so a failed start
 * cannot leave a live child that keeps the test worker (and the suite) waiting. Returns true when it answered.
 */
export async function waitForHostStart(host, { exit, port, tries = 300, delayMs = 100 }) {
  let up = false;
  for (let i = 0; i < tries && !up; i++) {
    if (host.exitCode !== null || host.signalCode !== null) break;
    try { up = (await fetch(`http://127.0.0.1:${port}/api/health`)).ok; } catch { await delay(delayMs); }
  }
  if (!up) { host.kill('SIGKILL'); await exit; }
  return up;
}

export async function startOwnProcess({ prepare, start, identify = async () => true, attempts = 4, waitMs = 60000 }) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const made = await prepare(attempt);
    const base = `http://127.0.0.1:${made.port}`;
    const run = await start({ ...made, base });
    const gone = run.gone ?? (() => false);
    let up = false;
    const until = Date.now() + waitMs;
    while (!up && Date.now() < until && !gone()) {
      try { up = (await fetch(`${base}/api/health`)).ok; } catch { /* not up yet */ }
      if (!up) await delay(100);
    }
    let ours = false;
    if (up && !gone()) {
      try { ours = await identify(base, run); } catch { ours = false; }
      ours = ours && !gone();
    }
    if (ours) {
      return {
        ...run, ...made, base,
        stop: async () => { await run.stop?.(); await made.cleanup?.(); },
      };
    }
    await run.stop?.();
    await made.cleanup?.();
  }
  throw new Error('no process of this test could take a port of its own');
}

export async function startOwnHost({ root, prepare, identify, attempts = 4, waitMs = 60000 }) {
  return startOwnProcess({
    prepare, identify, attempts, waitMs,
    start: ({ env, spawnOptions }) => {
      const host = spawn(process.execPath, ['server/index.mjs'], { cwd: root, stdio: 'ignore', ...spawnOptions, env });
      const exited = new Promise(resolve => host.once('exit', (code, signal) => resolve({ code, signal })));
      const gone = () => host.exitCode !== null || host.signalCode !== null;
      return {
        host, exited, gone,
        stop: async () => { if (!gone()) { host.kill('SIGKILL'); await exited; } },
      };
    },
  });
}
