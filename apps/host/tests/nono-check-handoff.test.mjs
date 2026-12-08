// The check offer crosses a boundary the other tests only read as text: Chat
// dispatches a run, the Workbench's terminal hears it, and the run's outcome is
// published for the chat. This mounts neither screen; it drives the two real
// modules that carry the hand-off, so a reformat cannot break it and the sounds
// of the seam are the ones that run.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };
const entry = [
  "import { runInTerminal, openTerminal, RUN_IN_TERMINAL, OPEN_TERMINAL } from './src/lib/workbench-bridge.ts';",
  "import { checkOutcome, runTail, TAIL_LINES, TAIL_CHARS, checkRunOf, publishCheckRun, clearCheckRun, subscribeCheckRun } from './src/lib/check-run.ts';",
  'export { runInTerminal, openTerminal, RUN_IN_TERMINAL, OPEN_TERMINAL, checkOutcome, runTail, TAIL_LINES, TAIL_CHARS, checkRunOf, publishCheckRun, clearCheckRun, subscribeCheckRun };',
].join('\n');

const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs',
});
const dir = mkdtempSync(join(tmpdir(), 'nostroma-checks-'));
after(() => removeScratch(dir));
const file = join(dir, 'checks.cjs');
writeFileSync(file, bundle.outputFiles[0].text);

globalThis.window = new EventTarget();
const {
  runInTerminal, openTerminal, RUN_IN_TERMINAL, OPEN_TERMINAL,
  checkOutcome, runTail, TAIL_LINES, TAIL_CHARS, checkRunOf, publishCheckRun, clearCheckRun, subscribeCheckRun,
} = createRequire(import.meta.url)(file);

test('the check offer travels to the terminal with its command, folder and reason', () => {
  const heard = [];
  const onRun = (event) => heard.push(event.detail);
  window.addEventListener(RUN_IN_TERMINAL, onRun);
  runInTerminal('npm test', '/repo', 'checks');
  runInTerminal('ls');
  window.removeEventListener(RUN_IN_TERMINAL, onRun);
  assert.deepEqual(heard, [{ command: 'npm test', cwd: '/repo', source: 'checks' }, { command: 'ls' }], 'a plain run carries nothing it does not need');
});

test('showing the terminal is its own event, with nothing to run', () => {
  let shown = 0;
  const onShow = () => { shown += 1; };
  window.addEventListener(OPEN_TERMINAL, onShow);
  openTerminal();
  window.removeEventListener(OPEN_TERMINAL, onShow);
  assert.equal(shown, 1);
});

test('a run that passed says so and keeps no output', () => {
  const run = checkOutcome('npm test', { ok: true, exitCode: 0 }, 1000, ['all green']);
  assert.deepEqual(run, { command: 'npm test', ok: true, exitCode: 0, at: 1000 });
});

test('a run that failed keeps the end of what it printed', () => {
  const run = checkOutcome('npm test', { ok: false, exitCode: 1 }, 2000, ['line one\nline two', 'line three\n']);
  assert.equal(run.ok, false);
  assert.equal(run.exitCode, 1);
  assert.equal(run.tail, 'line one\nline two\nline three', 'the lines keep their order and lose their endings');
});

test('a stopped or timed-out run did not pass, and says how it ended', () => {
  assert.equal(checkOutcome('npm test', { ok: true, stopped: true }, 0).ok, false);
  assert.equal(checkOutcome('npm test', { ok: true, timedOut: true }, 0).ok, false);
  assert.equal(checkOutcome('npm test', undefined, 0).ok, false, 'a run that never reported is not a pass');
  assert.equal(checkOutcome('npm test', undefined, 0).exitCode, null);
});

test('the tail is bounded, and blank lines are not part of it', () => {
  const many = Array.from({ length: TAIL_LINES + 10 }, (_, i) => `line ${i}`);
  assert.equal(runTail(many).split('\n').length, TAIL_LINES, 'only the end is kept');
  assert.match(runTail(many), new RegExp(`line ${TAIL_LINES + 9}$`));
  assert.equal(runTail(['a', '', '   ', 'b']), 'a\nb');
  assert.equal(runTail([], 40, 4000), '');
  const long = runTail(['x'.repeat(TAIL_CHARS * 2)]);
  assert.equal(long.length, TAIL_CHARS, 'a single huge line is cut to a size a message can hold');
});

test('the published outcome is read by the chat, and taken away when acted on', () => {
  const seen = [];
  const stop = subscribeCheckRun(() => seen.push(checkRunOf()));
  publishCheckRun({ command: 'npm test', ok: false, exitCode: 1, at: 10, tail: 'boom' });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].tail, 'boom');
  publishCheckRun({ command: 'npm test', ok: false, exitCode: 1, at: 10, tail: 'boom' });
  assert.equal(seen.length, 1, 'the same outcome said twice is one outcome');
  clearCheckRun();
  assert.equal(checkRunOf()?.acknowledged, true, 'taken away as a cue, kept as a run');
  assert.equal(checkRunOf()?.tail, 'boom', 'and the output stays with it');
  stop();
  publishCheckRun({ command: 'npm test', ok: true, exitCode: 0, at: 11 });
  assert.equal(seen.length, 2, 'an unsubscribed listener hears nothing more');
  clearCheckRun();
});
