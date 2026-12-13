/**
 * A host of one test, on a port that belongs to that host.
 *
 * A port free a moment ago can belong to another host by the time this one starts:
 * the whole suite starts many hosts at once. The test would then talk to the wrong
 * host, with the wrong mode, the wrong secret or the wrong profile. `prepare` builds
 * one attempt (its folder, its port, its env); `identify` says whether the host that
 * answers on the port is this attempt's. When it is not, or the child never came up,
 * the attempt is cleaned up and the next one takes a new port.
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

export async function startOwnHost({ root, prepare, identify = async () => true, attempts = 4, waitMs = 60000 }) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const made = await prepare(attempt);
    const base = `http://127.0.0.1:${made.port}`;
    const host = spawn(process.execPath, ['server/index.mjs'], { cwd: root, stdio: 'ignore', ...made.spawnOptions, env: made.env });
    const exited = new Promise(resolve => host.once('exit', (code, signal) => resolve({ code, signal })));
    let up = false;
    const until = Date.now() + waitMs;
    while (!up && Date.now() < until && host.exitCode === null) {
      try { up = (await fetch(`${base}/api/health`)).ok; } catch { /* not up yet */ }
      if (!up) await delay(100);
    }
    let ours = false;
    if (up && host.exitCode === null) {
      try { ours = await identify(base); } catch { ours = false; }
      ours = ours && host.exitCode === null;
    }
    if (ours) {
      return {
        host, port: made.port, base, home: made.home, exited,
        stop: async () => {
          if (host.exitCode === null && host.signalCode === null) { host.kill('SIGKILL'); await exited; }
          await made.cleanup?.();
        },
      };
    }
    if (host.exitCode === null) host.kill('SIGKILL');
    await exited;
    await made.cleanup?.();
  }
  throw new Error('no host of this test could take a port of its own');
}
