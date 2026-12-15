// The checking arc: it starts when a shell command starts (half) and completes
// when its result is in (full), where it stays while the reply goes on. A step
// that waits for its answer is the question, not the check, so the arc stays
// empty there — unless a result is already in, which outranks the new question
// and keeps the arc full. Bypass, where nobody is asked, walks the same two
// steps. A step that fails turns the face to `oops` and leaves the arc down. It
// is a gauge, so it declares no animation at all: with less motion there is
// nothing to silence because nothing moves.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };

/* Nono reads the store for the chat and the project; the store watches the theme
   at import time, so the browser globals it expects exist here too. */
globalThis.window ??= globalThis;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
globalThis.document ??= { documentElement: { dataset: {} }, addEventListener() {}, removeEventListener() {} };
const memory = new Map();
globalThis.localStorage ??= { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => { memory.set(k, v); }, removeItem: (k) => memory.delete(k) };
globalThis.navigator ??= { language: 'en' };

const root = resolve(import.meta.dirname, '..');
/* The face pulls in the chat chrome; only its own markup matters here, so the
   neighbours are stubbed the way tests/nono.test.mjs stubs them. */
const stubs = new Map([
  ['./ui', 'export const Icon = () => null; export const IconBtn = () => null; export const Select = () => null;'],
  ['./Brand', 'export const Brand = () => null;'],
  ['./ChatModelPicker', 'export const ChatModelPicker = () => null;'],
  ['./ArtifactPanel', 'export const ArtifactTabs = () => null;'],
  ['./FloatingMenu', 'export const FloatingMenu = () => null;'],
  ['./Popover', 'export const Popover = () => null;'],
  ['./SubagentRow', 'export const SubagentRow = () => null;'],
  ['../app/SamplingDrawer', 'export const SamplingDrawer = () => null;'],
  ['../lib/session-log', 'export const downloadSessionLog = () => {};'],
  ['../lib/agents', 'export const runningAgents = () => 0;'],
  ['../lib/session-title', 'export const sessionTitle = () => "Test chat";'],
]);
const entry = [
  "import { setTranslationLanguage } from './src/lib/i18n'; setTranslationLanguage('en');",
  "import React from 'react'; import { renderToStaticMarkup } from 'react-dom/server';",
  "import { Nono, checkSteps, checkFailed, moodFor } from './src/components/Nono.tsx';",
  "export const page = (props) => renderToStaticMarkup(React.createElement(Nono, props));",
  "export { checkSteps, checkFailed, moodFor };",
].join('\n');
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /.*/ }, args => stubs.has(args.path) ? { path: args.path, namespace: 'test-stub' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'test-stub' }, args => ({ contents: stubs.get(args.path) }));
  } }],
});
const dir = mkdtempSync(join(tmpdir(), 'nostroma-check-arc-'));
after(() => removeScratch(dir));
const file = join(dir, 'nono-check.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
const nono = createRequire(import.meta.url)(file);
const css = readFileSync(join(root, 'src', 'styles', 'nono.css'), 'utf8');
const chat = readFileSync(join(root, 'src', 'screens', 'Chat.tsx'), 'utf8');

const shell = (state) => ({ scope: 'shell', state });

test('the arc starts when the command starts and completes with its result, with or without a gate', () => {
  const reply = (state) => ({ streaming: true, tools: [shell(state)] });
  assert.equal(nono.checkSteps(null), 0, 'no message, no arc');
  assert.equal(nono.checkSteps({ tools: [] }), 0, 'no step, no arc');
  assert.equal(nono.checkSteps(reply('proposed')), 0, 'a step that waits for its answer has not started: the question is the face');
  assert.equal(nono.checkSteps(reply('running')), 1, 'the command started: the first step, with no approval in between');
  assert.equal(nono.checkSteps(reply('done')), 2, 'the result is here: the second step');
  assert.equal(nono.checkSteps({ ...reply('done'), streaming: false }), 0, 'the reply ended: the gauge goes with it');
  assert.equal(nono.checkSteps({ tools: [shell('running')] }), 0, 'without a reply in flight there is no gauge');
  assert.equal(nono.checkSteps({ streaming: true, tools: [shell('proposed'), shell('running')] }), 0, 'a step waiting for its answer keeps the arc down');
  assert.equal(nono.checkSteps({ streaming: true, tools: [shell('done'), shell('running')] }), 2, 'a result already in keeps it full: the arc never goes backwards');
  assert.equal(nono.checkSteps({ streaming: true, tools: [shell('running'), shell('done')] }), 2, 'whatever the order of the cards');
  assert.equal(nono.checkSteps({ streaming: true, tools: [shell('done'), shell('proposed')] }), 2, 'a result already in wins over the new question: the arc does not empty and fill again');
  assert.equal(nono.checkSteps({ streaming: true, tools: [shell('proposed'), shell('done')] }), 2, 'and the order of the cards does not decide it');
  assert.equal(nono.checkSteps(reply('error')), 0, 'a failed step comes down: the result is wrong');
  assert.equal(nono.checkSteps(reply('denied')), 0, 'and a refused one too');
  assert.equal(nono.checkSteps({ streaming: true, tools: [shell('done'), shell('error')] }), 0, 'a check that failed comes down even with a result before it');
  assert.equal(nono.checkSteps({ streaming: true, tools: [{ scope: 'write', state: 'running' }] }), 0, 'a write has its own gesture, not this one');
  assert.equal(nono.checkSteps({ streaming: true, tools: [{ scope: 'read', state: 'running' }] }), 0, 'a read has its own gesture too');
});

test('the card shows the two steps as two fractions of one turn', () => {
  const half = nono.page({ check: 1 });
  assert.match(half, /data-check="1"/, 'the figure carries the step');
  assert.match(half, /--nono-check:0\.5/, 'half a turn for the first step');
  const full = nono.page({ check: 2 });
  assert.match(full, /data-check="2"/);
  assert.match(full, /--nono-check:1/, 'a full turn while the step runs');
  const none = nono.page({});
  assert.doesNotMatch(none, /data-check/);
  assert.match(none, /--nono-check:0/, 'without a step the arc is empty');
  assert.match(nono.page({ check: 9 }), /--nono-check:1/, 'never more than one turn');
  assert.match(nono.page({ check: -3 }), /--nono-check:0/, 'never less than none');
});

test('the stylesheet draws the arc from that fraction, and declares no motion at all', () => {
  const arc = /\.nono\[data-check\] \.nono__eyes::before \{([\s\S]*?)\n\}/.exec(css);
  assert.ok(arc, 'the arc has its own rule');
  assert.match(arc[1], /var\(--nono-check, 0\) \* 1turn/, 'the fill is the step, not a clock');
  assert.match(arc[1], /mask-composite: intersect/, 'two stencils make a hairline arc, like the reply ring');
  assert.match(css, /\.nono\[data-check\] \.nono__eyes::after \{ opacity: 0; \}/, 'one gauge at a time: the reply ring gives way');
  assert.doesNotMatch(arc[1], /animation/, 'nothing is declared to animate, so less motion has nothing to silence');
  assert.doesNotMatch(css, /@keyframes nono-check/, 'no loop and no one-shot keyframe for the arc');
  assert.doesNotMatch(css, /\.nono\[data-check\][^{]*\{[^}]*animation/, 'no check state asks for an animation either');
});

test('a check that failed turns the face to oops and leaves the arc down', () => {
  const off = { problem: false, waiting: false, tool: false, done: false, streaming: false, long: false, attentive: false, content: false };
  assert.equal(nono.checkFailed({ tools: [shell('error')] }), true, 'a shell step that errored is a failed check');
  assert.equal(nono.checkFailed({ tools: [shell('denied')] }), false, 'a refused step is the person’s decision, not a failure');
  assert.equal(nono.checkFailed({ tools: [{ scope: 'write', state: 'error' }] }), false, 'a write that failed has its own face');
  assert.equal(nono.moodFor({ ...off, tool: true, check: true }), 'oops', 'the checks came back wrong');
  assert.equal(nono.moodFor({ ...off, tool: true }), 'annoyed', 'a failed step without a check keeps the face it had');
  assert.equal(nono.checkSteps({ streaming: true, tools: [shell('error')] }), 0, 'and the gauge comes down with the result');
});

test('the chat feeds the arc from the last message, on both faces', () => {
  assert.match(chat, /import \{ Nono, type CueAction, checkSteps, writesFiles \} from '\.\.\/components\/Nono'/, 'the chat reads the rule');
  assert.match(chat, /const check = checkSteps\(session\?\.messages\.at\(-1\)\)/, 'from the step the conversation holds');
  assert.match(chat, /const face = <Nono [^>]*check=\{check\}/, 'the face carries the arc');
  assert.equal((chat.match(/nonoCorner === 'top' \? face : null/g) ?? []).length, 2, 'the top corner in both branches');
  assert.equal((chat.match(/nonoCorner === 'bottom' \? face : null/g) ?? []).length, 2, 'the bottom corner in both branches');
});
