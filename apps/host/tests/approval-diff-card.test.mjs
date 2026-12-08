// Manual mode's card has to show the file and the lines that change before the person presses Approve: a question that
// only names a command, or a file, is a yes to an unknown change. The gate already sends the change in its request
// (tests/gate-diff-preview.test.mjs); this reads the card the person actually sees, rendered with the tool the store
// holds: the file is named, the changed lines are drawn as a diff, and both come before the button.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

/* The card's neighbours are the whole app (the store, the translation layer, the question card); only the card itself
   matters here, so each of them is a stub that keeps the markup it is asked for. */
const root = resolve(import.meta.dirname, '..');
/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };
const stubs = new Map([
  ['./ui', "import React from 'react'; export const Btn = ({ children }) => React.createElement('button', null, children); export const Icon = () => null;"],
  ['../lib/i18n', "export const tr = (text, values) => String(text).replace(/\\{(\\d+)\\}/g, (_, at) => String(values?.[Number(at)] ?? ''));"],
  ['../lib/store', 'export const resolveTool = () => {}; export const useStore = () => null;'],
  ['./QuestionCard', 'export const QuestionCard = () => null;'],
]);
const bundle = await build({
  stdin: {
    contents: [
      "import React from 'react'; import { renderToStaticMarkup } from 'react-dom/server';",
      "import { ApprovalCard } from './src/components/ApprovalCard.tsx';",
      "export const card = (tool) => renderToStaticMarkup(React.createElement(ApprovalCard, { messageId: 'm1', tool }));",
    ].join('\n'),
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /.*/ }, args => stubs.has(args.path) ? { path: args.path, namespace: 'test-stub' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'test-stub' }, args => ({ contents: stubs.get(args.path), resolveDir: root }));
  } }],
});
const dir = mkdtempSync(join(tmpdir(), 'nostroma-approval-'));
after(() => removeScratch(dir));
const file = join(dir, 'card.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
const { card } = createRequire(import.meta.url)(file);

/** The tool the store holds while Manual waits: the gate's request arrives as the effect, under the tool's own ask. */
function gateTool(over = {}) {
  return {
    id: 't1',
    name: 'edit',
    args: { file_path: 'src/app.ts', old_string: 'const a = 1;', new_string: 'const a = 2;' },
    preview: 'src/app.ts',
    effect: 'Change the file src/app.ts\n- const a = 1;\n+ const a = 2;',
    scope: 'write',
    target: 'src/app.ts',
    state: 'proposed',
    ask: { id: 'change-file', params: ['app.ts'], detail: 'src/app.ts' },
    ...over,
  };
}

test('a Manual edit shows the file and both changed lines before Approve', () => {
  const html = card(gateTool());
  assert.match(html, /class="askcard"/, 'the question card is the one drawn while Manual waits');
  assert.match(html, /Change the file app\.ts\?/, 'the question names the file');
  assert.match(html, /class="askcard__diff"/, 'the change has a block of its own');
  assert.match(html, /- const a = 1;/, 'the line it takes out is on the card');
  assert.match(html, /\+ const a = 2;/, 'and the line it puts in');
  assert.match(html, /src\/app\.ts/, 'the path is spelled out beside the question');
  assert.match(html, /<button>Approve<\/button>/, 'and the answer is the same Approve the dock always offers');
});

test('the card counts the change without the person reading the diff', () => {
  const html = card(gateTool());
  assert.match(html, /class="askcard__count"/, 'the count has a line of its own');
  assert.match(html, /Files: 1 · \+1 −1/, 'one file, one line added and one taken out');
  assert.ok(html.indexOf('askcard__count') < html.indexOf('askcard__diff'), 'the count comes before the diff');
  const write = card(gateTool({
    name: 'write',
    effect: 'Create or replace the file notes.md\n+ # Notes\n+ Second line\n+ Third line',
    preview: 'notes.md',
    target: 'notes.md',
    ask: { id: 'change-file', params: ['notes.md'], detail: 'notes.md' },
  }));
  assert.match(write, /Files: 1 · \+3 −0/, 'a new file is three added lines and none taken out');
  const big = card(gateTool({
    name: 'write',
    args: { file_path: 'notes.md', content: Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n') },
    effect: 'Create or replace the file notes.md\n+ line 0\n+ line 1\n…',
    preview: 'notes.md',
    target: 'notes.md',
    ask: { id: 'change-file', params: ['notes.md'], detail: 'notes.md' },
  }));
  assert.match(big, /Files: 1 · \+30 −0/, 'the count is the whole file, not the clipped preview');
});

test('a command that changes things shows its sentence and no diff block', () => {
  const html = card(gateTool({
    name: 'pwsh',
    scope: 'shell',
    preview: 'npm test',
    target: 'npm test',
    effect: 'Run a command that may change things: npm test',
    ask: { id: 'run-command', params: [], why: 'run-command-why' },
  }));
  assert.match(html, /Run a command on your computer\?/, 'the command card asks its own question');
  assert.match(html, /<pre>npm test<\/pre>/, 'and the command is there to read under Details');
  assert.doesNotMatch(html, /askcard__diff/, 'a one-line request carries no diff to draw');
  assert.doesNotMatch(html, /askcard__count/, 'and nothing to count');
});

test('a card with no question of its own still draws the change it was sent', () => {
  /* The card has two shapes: the question card, and the plain tool card for a step whose request names no ask. A change
     request is a change request in both, so its lines are drawn the same way instead of hiding behind Details. */
  const html = card(gateTool({ ask: undefined }));
  assert.match(html, /class="toolcard/, 'without an ask the plain tool card is drawn');
  assert.match(html, /class="askcard__diff"/, 'and it still shows the change');
  assert.match(html, /\+ const a = 2;/);
  assert.ok(html.indexOf('askcard__diff') < html.indexOf('Approve'), 'before the button');
});
