/**
 * Shared child-process life cycle for Nostroma's own shell tool and project checks: kill a child
 * tree, and stop it on a time limit or an AbortSignal.
 */
import { spawnSync } from 'node:child_process';

/** Kill the process and every child it started. POSIX children run in their own process group. */
export function killTree(child, platform = process.platform) {
  if (!child?.pid) return;
  if (platform === 'win32') {
    try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 5_000 }); } catch { /* fall through */ }
    try { child.kill(); } catch { /* already gone */ }
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* no group or already gone */ }
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
}

/**
 * Watch one child process for a timeout and an AbortSignal. attach(child) starts the timer and
 * listens for abort; a timeout or abort kills the child tree once. stop() clears the timer and
 * removes the listener. timedOut and cancelled say which limit ended the process.
 */
export function watchProcess({
  signal = null,
  timeoutMs,
  platform = process.platform,
  kill = killTree,
  onTimeout = null,
  onAbort = null,
} = {}) {
  let child = null;
  let stopped = false;
  let timedOut = false;
  let cancelled = false;
  let timer = null;

  function handleAbort() {
    if (stopped || cancelled || timedOut) return;
    cancelled = true;
    kill(child, platform);
    onAbort?.();
  }

  const stop = () => {
    stopped = true;
    if (timer) { clearTimeout(timer); timer = null; }
    signal?.removeEventListener?.('abort', handleAbort);
  };

  const attach = process => {
    child = process;
    if (signal) {
      if (signal.aborted) handleAbort();
      else signal.addEventListener('abort', handleAbort, { once: true });
    }
    if (stopped || cancelled || timedOut) return;
    timer = setTimeout(() => {
      if (stopped || cancelled) return;
      timedOut = true;
      kill(child, platform);
      onTimeout?.();
    }, timeoutMs);
    timer.unref?.();
  };

  return {
    attach,
    stop,
    get timedOut() { return timedOut; },
    get cancelled() { return cancelled; },
  };
}
