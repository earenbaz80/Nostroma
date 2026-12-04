import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXAMPLE_BEFORE, EXAMPLE_FILE, EXAMPLE_PROMPT, prepareFirstRun } from '../server/agent/first-run.mjs';

const cleanup = dir => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } };

test('first run prepares one small example and the prompt for it', t => {
  const root = mkdtempSync(join(tmpdir(), 'nostroma-first-run-'));
  t.after(() => cleanup(root));
  const prepared = prepareFirstRun(root);
  assert.equal(prepared.folder, root);
  assert.equal(prepared.before, `${EXAMPLE_BEFORE}\n`);
  assert.equal(readFileSync(join(root, EXAMPLE_FILE), 'utf8'), `${EXAMPLE_BEFORE}\n`);
  assert.match(EXAMPLE_PROMPT, /hello\.txt/);
  assert.match(EXAMPLE_PROMPT, /edit tool/);
});

test('first run starts from the same example after an earlier try', t => {
  const root = mkdtempSync(join(tmpdir(), 'nostroma-first-run-'));
  t.after(() => cleanup(root));
  prepareFirstRun(root);
  const prepared = prepareFirstRun(root);
  assert.equal(prepared.before, `${EXAMPLE_BEFORE}\n`);
  assert.equal(readFileSync(join(root, EXAMPLE_FILE), 'utf8'), `${EXAMPLE_BEFORE}\n`);
});
