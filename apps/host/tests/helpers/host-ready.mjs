/**
 * Waiting for a host this test spawned, in one place.
 *
 * Eight test files booted `server/index.mjs` and polled a route a hundred times,
 * then carried on whether or not the answer ever came: the loop ran out and the
 * next fetch failed with a bare ECONNREFUSED, which says nothing about the host
 * that did not start. This gives the host 30 s (`HOST_READY_MS`), notices one
 * that exits early, and when it never answers reports the log it wrote instead of
 * the caller's first unrelated request failing.
 *
 *   await waitForHost({
 *     probe: async () => (await fetch(`${base}/api/health`)).ok,
 *     child,                 // the spawned process, when the test has one
 *     log: () => log,        // what it printed, or null when stdio is ignored
 *     what: `${base}/api/health`,
 *   });
 *
 * `probe` resolves true once the route answers; throwing counts as "not yet".
 */

/** How long a host is given to answer before the test calls it a failure. */
export const HOST_READY_MS = 30_000;

export async function waitForHost({ probe, child = null, log = null, timeoutMs = HOST_READY_MS, intervalMs = 100, what = '/api/health' }) {
  const said = () => {
    if (typeof log === 'function') return String(log() ?? '').trim();
    if (typeof log === 'string') return log.trim();
    return '';
  };
  const logLine = () => {
    const written = said();
    if (written) return written;
    return log === null
      ? '(this test runs the host with its output ignored, so there is no log to show)'
      : '(the host wrote nothing)';
  };
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { if (await probe()) return; } catch { /* not up yet */ }
    if (child && child.exitCode !== null) {
      throw new Error(`the host exited before it answered ${what} (exit ${child.exitCode}). Its log:\n${logLine()}`);
    }
    if (Date.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`the host did not answer ${what} within ${timeoutMs / 1000} s. Its log:\n${logLine()}`);
}

/**
 * Waiting for something a test cannot hurry along, and saying what it saw.
 *
 * The caller takes a snapshot each turn instead of a bare boolean
 * (`{ pid, alive }`), so a wait that runs out reports the state it ended on
 * rather than `false`:
 *
 *   await waitFor({
 *     probe: () => ({ pid, alive: alive(pid) }),
 *     done: (seen) => !seen.alive,
 *     what: `the host ${pid} to leave its killed shell`,
 *     timeoutMs: 20_000,
 *   });
 *
 * `done` defaults to "the snapshot is truthy"; a probe that throws counts as a
 * turn and keeps waiting.
 */
export async function waitFor({ probe, done = Boolean, what = 'the condition', timeoutMs = HOST_READY_MS, intervalMs = 100 }) {
  const deadline = Date.now() + timeoutMs;
  let last;
  for (;;) {
    try {
      last = await probe();
    } catch (error) {
      last = { error: error?.message ?? String(error) };
    }
    if (done(last)) return last;
    if (Date.now() >= deadline) {
      throw new Error(`${what} did not happen within ${timeoutMs / 1000} s. Last it saw: ${seen(last)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/** A snapshot as one short line, for a failure message. */
function seen(value) {
  let text;
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value);
  } catch {
    text = String(value);
  }
  if (text === undefined) text = String(value);
  return text.length > 400 ? `${text.slice(0, 400)}...` : text;
}
