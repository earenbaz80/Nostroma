// The bridge must run before the page's own scripts, or the first log line of a
// page that throws is lost; and only its own shape may fill the strip. The strip
// itself keeps a run under a separator, folds a repeated line into ×N, and knows
// which errors nobody has looked at.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const built = await build({
  stdin: { contents: "export * from './src/lib/sandbox-console';", resolveDir: root },
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const {
  withSandboxConsole, isSandboxLog, isSandboxRun,
  addLog, addRun, lineCount, consoleErrors, lastError,
  recordLog, recordRun, clearLiveConsole, markConsoleSeen, liveConsoleOf, subscribeLiveConsole,
} = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);

const log = (level, text) => ({ source: 'nostroma-sandbox', level, text });
const run = (page, at) => ({ source: 'nostroma-sandbox', kind: 'run', page, at });

test('the bridge lands in the head, ahead of the page\'s own scripts', () => {
  const page = '<!doctype html><html><head><title>t</title><script>console.log(1)</script></head><body></body></html>';
  const out = withSandboxConsole(page);
  const bridge = out.indexOf('nostroma-sandbox');
  assert.ok(bridge > 0);
  assert.ok(bridge < out.indexOf('console.log(1)'), 'the page script ran before the bridge');
  assert.ok(bridge < out.indexOf('<title>'), 'the bridge goes in at the top of the head');
});

test('a page with no head still gets the bridge before its scripts', () => {
  const out = withSandboxConsole('<!doctype html><html><body><script>console.log(1)</script></body></html>');
  assert.ok(out.indexOf('nostroma-sandbox') < out.indexOf('console.log(1)'));
  assert.ok(out.startsWith('<!doctype html>'), 'injecting before the doctype would put the page in quirks mode');
});

test('a bare fragment is wrapped after the bridge, not before it', () => {
  const out = withSandboxConsole('<h1>hi</h1><script>console.log(1)</script>');
  assert.ok(out.indexOf('nostroma-sandbox') < out.indexOf('<h1>'));
});

test('the bridge announces its run before it wraps the console', () => {
  const out = withSandboxConsole('<!doctype html><html><head></head><body></body></html>');
  const announced = out.indexOf("kind: 'run'");
  assert.ok(announced > 0, 'a run has to be announced, or a reload looks like a fresh strip');
  assert.ok(announced < out.indexOf("console[level] = function"), 'the run goes first: a page that throws on load logs under it');
  assert.match(out, /page: location\.pathname,/, 'the separator names the page, without the stamp the pane adds');
});

test('only a well-formed report from the bridge is accepted', () => {
  assert.equal(isSandboxLog({ source: 'nostroma-sandbox', level: 'error', text: 'boom' }), true);
  assert.equal(isSandboxLog({ source: 'other', level: 'error', text: 'boom' }), false);
  assert.equal(isSandboxLog({ source: 'nostroma-sandbox', level: 'debug', text: 'boom' }), false);
  assert.equal(isSandboxLog({ source: 'nostroma-sandbox', level: 'log', text: 42 }), false);
  assert.equal(isSandboxLog(null), false);
});

test('a run is its own report, and a log is not one', () => {
  assert.equal(isSandboxRun(run('/index.html', 12)), true);
  assert.equal(isSandboxRun({ ...run('/index.html', 12), page: 3 }), false);
  assert.equal(isSandboxRun({ ...run('/', 12), at: 'now' }), false);
  assert.equal(isSandboxRun({ ...run('/', 12), at: Number.NaN }), false);
  assert.equal(isSandboxRun({ ...run('/', 12), kind: 'place' }), false, 'the pane\'s own state reports are not runs');
  assert.equal(isSandboxRun(log('log', 'hi')), false);
  assert.equal(isSandboxRun(null), false);
});

test('a line the page repeats becomes one line with a count', () => {
  let entries = addLog([], log('log', 'same'), 1);
  entries = addLog(entries, log('log', 'same'), 2);
  entries = addLog(entries, log('log', 'same'), 3);
  assert.equal(entries.length, 1, 'three identical lines are one entry');
  assert.equal(entries[0].count, 3);
  assert.equal(entries[0].id, 1, 'the entry keeps its first id, so the strip does not flicker');
  entries = addLog(entries, log('warn', 'same'), 4);
  assert.equal(entries.length, 2, 'the same words at another level are another line');
  entries = addLog(entries, log('log', 'other'), 5);
  assert.equal(entries.length, 3);
  entries = addLog(entries, log('log', 'same'), 6);
  assert.equal(entries.length, 4, 'only the line right above folds: a repeat after another line is its own line');
  assert.equal(entries[3].count, 1);
});

test('a reload leaves the run before it under a separator', () => {
  let entries = addRun([], run('/index.html', 100), 1);
  assert.deepEqual(entries, [], 'the first run has nothing above it to separate');
  entries = addLog(entries, log('error', 'boom'), 2);
  entries = addLog(entries, log('log', 'still here'), 3);
  const kept = entries;
  entries = addRun(entries, run('/about.html', 200), 4);
  assert.equal(entries.length, 3);
  assert.deepEqual(entries.slice(0, 2), kept, 'what the last run logged is still there');
  assert.equal(entries[2].kind, 'run');
  assert.equal(entries[2].page, '/about.html');
  assert.equal(entries[2].at, 200);
  assert.equal(addRun(entries, run('/about.html', 200), 5), entries, 'the same document announcing itself twice adds nothing');
  entries = addLog(entries, log('log', 'still here'), 6);
  assert.equal(entries[entries.length - 1].count, 1, 'a line is not folded across the separator');
});

test('errors are counted with their repeats, and the last one is named', () => {
  let entries = addLog([], log('error', 'boom'), 1);
  entries = addLog(entries, log('error', 'boom'), 2);
  entries = addLog(entries, log('warn', 'careful'), 3);
  entries = addLog(entries, log('error', 'later'), 4);
  assert.equal(lineCount(entries), 4);
  assert.equal(consoleErrors(entries), 3);
  assert.equal(lastError(entries), 'later');
  assert.equal(lastError(addLog([], log('log', 'fine'), 1)), null);
});

test('the live strip keeps the errors nobody looked at, across the dock closing', () => {
  clearLiveConsole();
  let beats = 0;
  const stop = subscribeLiveConsole(() => { beats += 1; });
  recordRun(run('/index.html', 50));
  assert.equal(liveConsoleOf().entries.length, 0, 'nothing to separate yet');
  recordLog(log('log', 'hello'));
  recordLog(log('error', 'boom'));
  recordLog(log('error', 'boom'));
  const live = liveConsoleOf();
  assert.equal(live.unseen, 2, 'both errors are unseen');
  assert.equal(live.entries[1].count, 2);

  markConsoleSeen();
  assert.equal(liveConsoleOf().unseen, 0, 'the strip is in view: its errors have been seen');
  assert.equal(liveConsoleOf().entries.length, 2, 'seen is not deleted');

  recordRun(run('/about.html', 60));
  const runs = liveConsoleOf().entries;
  assert.equal(runs[runs.length - 1].kind, 'run', 'the next run goes in under a separator');
  assert.equal(runs[0].text, 'hello', 'and the run before it stays');

  clearLiveConsole();
  assert.deepEqual(liveConsoleOf(), { entries: [], unseen: 0 }, 'Clear takes the runs and the count');
  assert.ok(beats >= 5, 'every change tells the dock');
  stop();
});

test('the strip draws the separator, the count and the dock notice', () => {
  const strip = readFileSync(resolve(root, 'src/components/SandboxConsole.tsx'), 'utf8');
  assert.match(strip, /className="sandbox__console-run"/, 'a run is drawn as a separator');
  assert.match(strip, /×\{entry\.count\}/, 'a folded line shows its count');
  const dock = readFileSync(resolve(root, 'src/components/Workbench.tsx'), 'utf8');
  assert.match(dock, /useLiveLogs\(frame, active && !previewFolded\)/, 'the strip is watched only while it is in view');
  assert.match(dock, /className="workbench__notice"/, 'the dock says the page stopped with errors');
  assert.match(dock, /markConsoleSeen\(\)/, 'showing the console clears the notice');
  const toggle = readFileSync(resolve(root, 'src/components/ChatToolbar.tsx'), 'utf8');
  assert.match(toggle, /chat-workbench-toggle__alert/, 'the count is on the Workbench button while the dock is closed');
});
