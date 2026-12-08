import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

/* The Workbench console is inside a sandboxed frame, so it cannot be read from
   the chat: Workbench publishes what it logged and registers how to open the
   strip. This is the whole contract between the two. */
const root = resolve(import.meta.dirname, '..');
/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };
const entry = [
  "import { publishSandboxAlert, sandboxAlertOf, setSandboxOpener, openSandboxConsole, subscribeSandboxAlert } from './src/lib/sandbox-alerts.ts';",
  "export { publishSandboxAlert, sandboxAlertOf, setSandboxOpener, openSandboxConsole, subscribeSandboxAlert };",
].join('\n');
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
});
const dir = mkdtempSync(join(tmpdir(), 'nostroma-sandbox-alerts-'));
after(() => removeScratch(dir));
const file = join(dir, 'alerts.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
const { publishSandboxAlert, sandboxAlertOf, setSandboxOpener, openSandboxConsole, subscribeSandboxAlert } = createRequire(import.meta.url)(file);

test('only errors are worth a cue, and the last one is kept', () => {
  publishSandboxAlert([{ level: 'log', text: 'hello' }]);
  assert.equal(sandboxAlertOf(), null);
  publishSandboxAlert([{ level: 'log', text: 'hello' }, { level: 'error', text: 'TypeError: x is not a function' }]);
  assert.deepEqual(sandboxAlertOf(), { errors: 1, last: 'TypeError: x is not a function' });
  publishSandboxAlert([{ level: 'error', text: 'one' }, { level: 'error', text: 'two' }]);
  assert.deepEqual(sandboxAlertOf(), { errors: 2, last: 'two' });
});

test('a new run with nothing in it takes the cue away', () => {
  publishSandboxAlert([{ level: 'error', text: 'boom' }]);
  publishSandboxAlert([]);
  assert.equal(sandboxAlertOf(), null);
});

test('the same log twice is not announced twice', () => {
  publishSandboxAlert([]);
  let calls = 0;
  const off = subscribeSandboxAlert(() => { calls += 1; });
  publishSandboxAlert([{ level: 'error', text: 'boom' }]);
  publishSandboxAlert([{ level: 'error', text: 'boom' }]);
  off();
  assert.equal(calls, 1);
  publishSandboxAlert([{ level: 'error', text: 'boom' }]);
  assert.equal(calls, 1, 'nobody is listening after the unsubscribe');
});

test('the cue opens the console once, and stops offering it while it is open', () => {
  publishSandboxAlert([{ level: 'error', text: 'boom' }]);
  assert.equal(openSandboxConsole(), false, 'no Workbench, nothing to open');
  let opened = 0;
  const off = setSandboxOpener(() => { opened += 1; });
  assert.equal(openSandboxConsole(), true);
  assert.equal(opened, 1);
  assert.equal(sandboxAlertOf(), null, 'the person is looking at it now');
  off();
  assert.equal(openSandboxConsole(), false, 'an unmounted Workbench takes its opener with it');
});
