/** The summary at the end of a finished reply: what it did, files touched and checks. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';

const root = fileURLToPath(new URL('..', import.meta.url));
const built = await build({
  stdin: { contents: "export * from './src/lib/turn-summary.ts';", resolveDir: root },
  bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
});
const T = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);
const src = f => readFile(fileURLToPath(new URL(`../src/${f}`, import.meta.url)), 'utf8');

test('the summary lists actions with counts, touched files and each check outcome', () => {
  const message = {
    deliverables: [{ path: 'src/a.ts' }, { path: 'src/b.ts' }, { path: 'src/a.ts' }],
    tools: [
      { id: 't1', name: 'read', verb: 'Read a file', target: 'src/a.ts', state: 'done' },
      { id: 't2', name: 'read', verb: 'Read a file', target: 'src/a.ts', state: 'done' },
      { id: 't3', name: 'write', verb: 'Changed a file', target: 'src/a.ts', state: 'done' },
      { id: 't4', name: 'propose', verb: 'Suggested', state: 'done', proposal: { kind: 'memory', text: 'x' } },
      { id: 'c1', name: 'bash', target: 'npm test', state: 'done', projectCheck: true, projectCheckRan: true, projectCheckPassed: true, projectCheckExitCode: 0 },
      { id: 'c2', name: 'bash', target: 'npm test', state: 'error', projectCheck: true, projectCheckRan: true, projectCheckPassed: false, projectCheckExitCode: 1 },
      { id: 'c3', name: 'bash', target: 'npm run lint', state: 'denied', projectCheck: true, projectCheckRan: false, projectCheckPassed: null, projectCheckExitCode: null },
    ],
  };
  const s = T.turnSummary(message);
  assert.deepEqual(s.files, ['src/a.ts', 'src/b.ts']);
  assert.deepEqual(s.actions, [
    { verb: 'Read a file', target: 'src/a.ts', count: 2 },
    { verb: 'Changed a file', target: 'src/a.ts', count: 1 },
  ], 'project checks and proposals are not actions, and repeats are counted');
  assert.deepEqual(s.checks, [
    { id: 'c1', label: 'npm test', passed: true, denied: false, exitCode: 0 },
    { id: 'c2', label: 'npm test', passed: false, denied: false, exitCode: 1 },
    { id: 'c3', label: 'npm run lint', passed: false, denied: true, exitCode: null },
  ]);
});

test('a check passes only with exit code 0 and passed true; empty replies have no summary', () => {
  const s = T.turnSummary({ tools: [{ id: 'c', name: 'bash', state: 'done', projectCheck: true, projectCheckRan: true, projectCheckPassed: true, projectCheckExitCode: 1 }] });
  assert.equal(s.checks[0].passed, false);
  assert.equal(T.turnSummary(null), null);
  assert.equal(T.turnSummary({}), null);
  assert.equal(T.turnSummary({}, []), null);
  assert.equal(T.turnSummary({ tools: [{ id: 'x', name: 'read', state: 'done', projectCheck: true, projectCheckRan: false }] }).checks.length, 1, 'a check that did not run is still shown');
});

test('helpers started under the reply appear in the summary, and a helper-only turn still gets one', () => {
  const helpers = [
    { id: 'h1', name: 'Fixer', status: 'completed' },
    { id: 'h2', name: 'Reader', status: 'failed' },
    { id: '', name: 'No id', status: 'working' },
  ];
  const s = T.turnSummary({ tools: [] }, helpers);
  assert.deepEqual(s.actions, []);
  assert.deepEqual(s.files, []);
  assert.deepEqual(s.checks, []);
  assert.deepEqual(s.helpers, [
    { id: 'h1', name: 'Fixer', status: 'completed' },
    { id: 'h2', name: 'Reader', status: 'failed' },
  ]);
  const named = T.turnSummary({}, [{ id: 'h3', status: 'working' }]);
  assert.equal(named.helpers[0].name, 'Helper', 'a helper with no name still shows a label');
  const full = T.turnSummary({ tools: [{ id: 't1', name: 'read', verb: 'Read a file', target: 'a.ts', state: 'done' }] }, helpers);
  assert.equal(full.actions.length, 1, 'actions and helpers sit together in one summary');
  assert.equal(full.helpers.length, 2);
});

test('the chat renders the summary at the end of a finished reply only', async () => {
  const chat = await src('screens/Chat.tsx');
  const files = chat.indexOf('<div className="deliverables">');
  const summary = chat.indexOf('<TurnSummary message={m} helpers={helpers}/>');
  const status = chat.indexOf('<StatusLine sessionId={activeSession}');
  assert.ok(files >= 0 && summary > files && status > summary, 'summary sits after the file cards and before the live status');
  assert.match(chat, /!m\.streaming && !m\.error && !planCard && !m\.timeSkipId \? <TurnSummary message=\{m\} helpers=\{helpers\}\/>/);
  assert.match(chat, /helpersByMessage\(session\?\.agents, session\?\.messages \?\? \[\]\)/, 'each reply gets the helpers it started');
  assert.match(chat, /<Message message=\{m\} helpers=\{threadHelpers\[i\]\}/);
  const component = await src('components/TurnSummary.tsx');
  assert.match(component, /tr\('What it did'\)/);
  assert.match(component, /tr\('Files'\)/);
  assert.match(component, /tr\('Checks'\)/);
  assert.match(component, /tr\('Passed'\)/);
  assert.match(component, /tr\('Check failed'\)/);
  assert.match(component, /tr\('Subagents'\)/);
  assert.match(component, /data-status=\{a\.status\}/);
  assert.match(component, /const failed = checks\.some\([^)]*\) \|\| agents\.some\(a => a\.status === 'failed'\)/, 'a failed helper turns the header icon into an error');
  assert.match(component, /data-failed=\{failed \|\| undefined\}/);
  const css = await src('styles/app.css');
  assert.match(css, /\.turnsummary\[data-failed\] \.turnsummary__head > svg \{ color: var\(--ns-danger-text\); \}/);
  const guide = await src('components/AppGuide.tsx');
  assert.match(guide, /name: 'End-of-turn summary'/);
});
