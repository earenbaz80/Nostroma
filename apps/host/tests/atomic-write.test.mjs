/**
 * Atomic writes: a temporary Windows lock on the target rename is retried, and a permanent failure
 * leaves the previous file intact and removes the temporary file.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { replaceFileSync, writeFileAtomicSync } from '../server/atomic-write.mjs';

const tempDir = t => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-atomic-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  return dir;
};
const locked = code => { const error = new Error(`locked (${code})`); error.code = code; return error; };

test('atomic write retries transient rename locks and replaces the file', t => {
  const dir = tempDir(t);
  const file = join(dir, 'data.json');
  writeFileSync(file, 'old');
  const waits = [];
  let calls = 0;
  const rename = (from, to) => {
    calls += 1;
    if (calls <= 3) throw locked(['EPERM', 'EACCES', 'EBUSY'][calls - 1]);
    renameSync(from, to);
  };
  writeFileAtomicSync(file, 'new', { rename, wait: ms => { waits.push(ms); } });
  assert.equal(calls, 4, 'three locked renames then one success');
  assert.deepEqual(waits, [25, 50, 100]);
  assert.equal(readFileSync(file, 'utf8'), 'new');
  assert.deepEqual(readdirSync(dir), ['data.json'], 'no temporary file stays behind');
});

test('atomic write gives up on a non-retryable error and keeps the old file', t => {
  const dir = tempDir(t);
  const file = join(dir, 'data.json');
  writeFileSync(file, 'old');
  let calls = 0;
  assert.throws(() => writeFileAtomicSync(file, 'new', {
    rename: () => { calls += 1; throw locked('ENOSPC'); },
    wait: () => { throw new Error('must not wait'); },
  }), /locked \(ENOSPC\)/);
  assert.equal(calls, 1, 'a disk error is not retried');
  assert.equal(readFileSync(file, 'utf8'), 'old');
  assert.deepEqual(readdirSync(dir), ['data.json']);
});

test('replaceFileSync removes the temporary file after all retries fail', t => {
  const dir = tempDir(t);
  const temp = join(dir, 'target.tmp');
  const file = join(dir, 'target');
  writeFileSync(temp, 'new');
  writeFileSync(file, 'old');
  let calls = 0;
  assert.throws(() => replaceFileSync(temp, file, {
    rename: () => { calls += 1; throw locked('EPERM'); },
    wait: () => {},
    delays: [1, 2],
  }), /locked \(EPERM\)/);
  assert.equal(calls, 3, 'initial attempt plus two retries');
  assert.equal(readFileSync(file, 'utf8'), 'old');
  assert.equal(existsSync(temp), false, 'the temporary file is removed');
});
