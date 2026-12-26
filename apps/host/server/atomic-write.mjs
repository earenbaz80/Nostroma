/**
 * Atomic file replace with a short retry for Windows file locks.
 *
 * A temporary file in the same folder is written, then renamed over the target, so a failed write
 * leaves the previous file intact. On Windows an antivirus scan or the search indexer can hold the
 * target for a few milliseconds and the rename fails with EPERM, EACCES or EBUSY; waiting and
 * trying again lets the lock clear. The temporary file is removed when every attempt fails.
 */
import { randomUUID } from 'node:crypto';
import { renameSync, rmSync, writeFileSync } from 'node:fs';

const RETRY = new Set(['EPERM', 'EACCES', 'EBUSY']);
const WAIT = new Int32Array(new SharedArrayBuffer(4));
const DELAYS = [25, 50, 100, 200, 400, 800, 1600];

function pause(ms) { Atomics.wait(WAIT, 0, 0, ms); }

/**
 * Rename a temporary file over its target, retrying a transient lock.
 * @param {string} temporary
 * @param {string} file
 * @param {{rename?: typeof renameSync, wait?: (ms: number) => void, delays?: number[]}} [options] for tests
 */
export function replaceFileSync(temporary, file, { rename = renameSync, wait = pause, delays = DELAYS } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      rename(temporary, file);
      return;
    } catch (error) {
      if (!RETRY.has(error?.code) || attempt >= delays.length) {
        try { rmSync(temporary, { force: true }); } catch { /* best effort */ }
        throw error;
      }
      wait(delays[attempt]);
    }
  }
}

/**
 * Write text to a temporary file next to the target and replace the target atomically.
 * @param {string} file
 * @param {string} text
 * @param {{mode?: number, temporary?: string, rename?: typeof renameSync, wait?: (ms: number) => void, delays?: number[]}} [options]
 */
export function writeFileAtomicSync(file, text, { mode, temporary = `${file}.${randomUUID()}.tmp`, ...options } = {}) {
  try {
    if (mode === undefined) writeFileSync(temporary, text);
    else writeFileSync(temporary, text, { mode });
    replaceFileSync(temporary, file, options);
  } catch (error) {
    try { rmSync(temporary, { force: true }); } catch { /* best effort */ }
    throw error;
  }
}
