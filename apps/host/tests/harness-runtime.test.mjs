/**
 * Where the agent is looked for. A source checkout keeps the staged component under
 * `apps/desktop/src-tauri/resources/harness`, out of git, and it is found there with no variable to export.
 *
 * Everything here is pure: a staged folder is a `lib/bin.js`, a `node_modules` and a version, which is all the lookup
 * reads. The one test that looks at this checkout's real folder skips and says so when a machine has not staged one.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { devHarnessDirectory, resolveHarness } from '../server/agent/harness-runtime.mjs';

const clean = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* Windows may still hold it */ } };

/** A folder shaped like a staged copy: the two things `resolveHarness` reads, and a version to report. */
function stagedCopy(version = '0.0.0-staged') {
  const root = mkdtempSync(join(tmpdir(), 'nostroma-harness-'));
  mkdirSync(join(root, 'lib'), { recursive: true });
  mkdirSync(join(root, 'node_modules'), { recursive: true });
  writeFileSync(join(root, 'lib', 'bin.js'), '');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ version }));
  return root;
}

test('the staged folder a checkout keeps is named from this file', () => {
  assert.match(devHarnessDirectory(), /apps[\\/]desktop[\\/]src-tauri[\\/]resources[\\/]harness$/);
});

test('the staged folder is found with no variable to export', () => {
  const root = stagedCopy('9.9.9-staged');
  try {
    const found = resolveHarness({ env: {}, devDir: root });
    assert.equal(found.ok, true);
    assert.equal(found.dir, root, 'the folder itself, not a copy or a parent');
    assert.equal(found.version, '9.9.9-staged');
    assert.match(found.bin, /lib[\\/]bin\.js$/);
  } finally { clean(root); }
});

test('a folder that is not the component is passed over, and the next candidate is tried', () => {
  const notAComponent = mkdtempSync(join(tmpdir(), 'nostroma-not-harness-'));
  const good = stagedCopy();
  try {
    const found = resolveHarness({ env: {}, bundledDir: notAComponent, devDir: good });
    assert.equal(found.ok, true);
    assert.equal(found.dir, good, 'an empty folder before it does not stop the lookup');
  } finally { clean(notAComponent); clean(good); }
});

test('NOSTROMA_HARNESS_DIR still wins over the staged folder', () => {
  const mine = stagedCopy('1.0.0-mine');
  const staged = stagedCopy('2.0.0-staged');
  try {
    const found = resolveHarness({ env: { NOSTROMA_HARNESS_DIR: mine }, devDir: staged });
    assert.equal(found.dir, mine, 'the folder a person names by hand is the one used');
  } finally { clean(mine); clean(staged); }
});

test('with no folder to look in, the reason is the plain one', () => {
  const found = resolveHarness({ env: {}, devDir: '' });
  assert.equal(found.ok, false);
  assert.match(found.reason, /not installed/);
});

/* The one assertion that reads this machine: the checkout has staged a component, so the host finds it alone. */
const real = devHarnessDirectory();
const staged = existsSync(join(real, 'lib', 'bin.js'));
test('this checkout finds the agent it already staged', { skip: staged ? false : 'this checkout has no staged component' }, () => {
  const found = resolveHarness({ env: {} });
  assert.equal(found.ok, true);
  assert.equal(found.dir, resolve(real));
  assert.ok(found.version, 'the version is read from the staged copy');
});
