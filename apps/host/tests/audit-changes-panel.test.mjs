// The audit's save screen: the list of changed files with a tick each, the diff behind every file, and a save that
// carries exactly the ticked files. The panel is rendered for real, with the host's answers stubbed; the clicks are
// the ones a person makes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');

/* React's event plugins reach for these by bare name, and in a Node process they only live on the jsdom window. */
const jsdom = await import('jsdom');
const { JSDOM } = jsdom.default ?? jsdom;
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
const w = dom.window;
const installed = ['Element', 'Node', 'HTMLElement', 'HTMLInputElement', 'Event', 'UIEvent', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'getComputedStyle'];
for (const name of installed) globalThis[name] = w[name];
globalThis.window = w;
globalThis.document = w.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/* act() opens a MessageChannel per call and the open ports keep the process alive; close them when the tests end. */
const openPorts = [];
const RealChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class TrackedChannel extends RealChannel {
  constructor(...args) { super(...args); openPorts.push(this.port1, this.port2); }
};
test.after(() => {
  for (const port of openPorts) { try { port.close(); } catch { /* already closed */ } }
  w.close();
});

/* Only the panel is drawn: the dialog frame adds nothing this test is about, and the store and the client are the
   host's side of the story, replaced here. */
const stubs = new Map([
  ['./ui', `import React from 'react';
export const Icon = () => null;
export const Dialog = ({ children }) => React.createElement('div', null, children);
export const Btn = ({ children, type = 'button', disabled, onClick, ...rest }) =>
  React.createElement('button', { type, disabled, onClick, ...rest }, children);`],
  ['../lib/store', 'export const go = () => {};\nexport const setSettingsSection = () => {};'],
  ['../lib/client', 'export const api = { get: path => globalThis.__auditHost.get(path) };'],
]);
const entry = [
  "import React from 'react';",
  "import { act } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { GeneralAudit } from './src/components/GeneralAudit.tsx';",
  "export const element = props => React.createElement(GeneralAudit, props);",
  "export const mount = el => createRoot(el);",
  "export const flush = act;",
].join('\n');
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /.*/ }, args => stubs.has(args.path) ? { path: args.path, namespace: 'test-stub' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'test-stub' }, args => ({ contents: stubs.get(args.path), resolveDir: root }));
  } }],
});
const dir = mkdtempSync(join(tmpdir(), 'nostroma-audit-panel-'));
/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = folder => { try { rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };
test.after(() => removeScratch(dir));
const file = join(dir, 'panel.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
const { element, mount, flush } = createRequire(import.meta.url)(file);

const PROJECT = '/x/proj';
const AUDIT = { at: '2026-12-02T10:00:00.000Z', checks: [
  { id: 'project', status: 'ok', detail: 'The folder is there.' },
  { id: 'project-git', status: 'warn', detail: 'Three changes are not saved.', action: 'commit' },
] };
const DIFF = { files: [
  { path: 'a.txt', status: 'M', binary: false, text: '-old\n+new', truncated: false },
  { path: 'nuevo.txt', status: '??', binary: false, text: 'hola\n', truncated: false },
  { path: 'logo.bin', status: '??', binary: true, text: '', truncated: false },
], truncated: false };
/* The host's two answers. The audit is read through the client; the changes and the commit go through `fetch`, because
   the host refuses a reader without `x-nostroma-client`. `diffAnswer` becomes an Error when a test wants the reading to fail. */
const reads = [];
const writes = [];
let diffAnswer = DIFF;
globalThis.__auditHost = { get: async path => { reads.push(path); return AUDIT; } };
globalThis.fetch = async (url, init = {}) => {
  const path = String(url);
  if (path.startsWith('/api/audit/diff')) {
    writes.push({ url: path, headers: init.headers ?? {}, body: null });
    if (diffAnswer instanceof Error) throw diffAnswer;
    return { ok: true, status: 200, json: async () => diffAnswer };
  }
  writes.push({ url: path, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : null });
  return { ok: true, status: 200, json: async () => ({ commit: 'abc1234' }) };
};

async function open() {
  reads.length = 0;
  writes.length = 0;
  const host = globalThis.document.getElementById('root');
  host.innerHTML = '';
  const rootNode = mount(host);
  await flush(async () => { rootNode.render(element({ open: true, onClose: () => {}, project: PROJECT })); });
  await flush(async () => { await new Promise(r => setTimeout(r, 0)); });
  return { close: () => flush(async () => { rootNode.unmount(); }) };
}

const buttons = () => [...globalThis.document.querySelectorAll('button')];
const buttonSaying = text => buttons().find(button => button.textContent.trim() === text);
const click = async text => {
  const button = buttonSaying(text);
  assert.ok(button, `a button says ${text}`);
  await flush(async () => { button.click(); await new Promise(r => setTimeout(r, 0)); });
};
const boxes = () => [...globalThis.document.querySelectorAll('.audit-changes__list input[type="checkbox"]')];
const text = () => globalThis.document.body.textContent;
const type = async (field, value) => {
  const setter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set;
  await flush(async () => { setter.call(field, value); field.dispatchEvent(new w.Event('input', { bubbles: true })); });
};

test('the changes are listed with a tick each, and each one shows its diff', async () => {
  const panel = await open();
  try {
    await click('Save in a commit');
    const read = writes.find(call => call.url.startsWith('/api/audit/diff'));
    assert.deepEqual(read, { url: `/api/audit/diff?project=${encodeURIComponent(PROJECT)}`, headers: { 'x-nostroma-client': 'web' }, body: null },
      'the reading names itself and asks for this project');
    const list = boxes();
    assert.equal(list.length, 3, 'one box per changed file');
    assert.ok(list.every(box => box.checked), 'everything starts ticked, so one press does what it always did');
    assert.match(text(), /a\.txt/);
    assert.match(text(), /nuevo\.txt/);
    const words = [...globalThis.document.querySelectorAll('.audit-changes__pick .muted')].map(node => node.textContent.trim());
    assert.deepEqual(words, ['changed', 'new', 'new'], 'the kind of change is in words, not the letter git writes');
    const diffs = [...globalThis.document.querySelectorAll('.audit-changes__text')].map(node => node.textContent);
    assert.deepEqual(diffs, ['-old\n+new', 'hola\n'], 'the text of each file, in the order of the list');
    assert.match(text(), /Binary file: its contents are not shown\./);
    assert.equal(globalThis.document.querySelectorAll('.audit-changes__text').length, 2, 'the binary file has no text block');
  } finally {
    await panel.close();
  }
});

test('saving sends the ticked files, and only those', async () => {
  const panel = await open();
  try {
    await click('Save in a commit');
    await flush(async () => { boxes()[1].click(); });
    const field = globalThis.document.querySelector('.audit-row__action input.st-input');
    assert.ok(field, 'the message has its field');
    await type(field, 'Only the text files');
    assert.equal(buttonSaying('Save').disabled, false);
    await click('Save');
    const post = writes.find(call => call.url.includes('/api/audit/commit'));
    assert.ok(post, 'the save reaches the host');
    assert.deepEqual(post.body, { project: PROJECT, message: 'Only the text files', paths: ['a.txt', 'logo.bin'] });
  } finally {
    await panel.close();
  }
});

test('a ticked rename carries both of its paths, so the old name is not left behind', async () => {
  diffAnswer = { files: [{ path: 'nuevo.txt', status: 'R', from: 'viejo.txt', binary: false, text: 'rename from viejo.txt\nrename to nuevo.txt\n', truncated: false }], truncated: false };
  const panel = await open();
  try {
    await click('Save in a commit');
    assert.deepEqual([...globalThis.document.querySelectorAll('.audit-changes__path')].map(node => node.textContent), ['viejo.txt → nuevo.txt'],
      'the row names both ends of the rename');
    await click('Save');
    const post = writes.find(call => call.url.includes('/api/audit/commit'));
    assert.deepEqual(post.body.paths, ['viejo.txt', 'nuevo.txt'], 'both paths go in the commit, or the old file stays behind');
  } finally {
    diffAnswer = DIFF;
    await panel.close();
  }
});

test('with nothing ticked the save is shut, and nothing is sent', async () => {
  const panel = await open();
  try {
    await click('Save in a commit');
    for (const box of boxes()) await flush(async () => { box.click(); });
    assert.equal(buttonSaying('Save').disabled, true, 'there is nothing to save');
    await click('Save');
    assert.equal(writes.filter(call => call.url.includes('/api/audit/commit')).length, 0, 'and the press sends nothing');
  } finally {
    await panel.close();
  }
});

test('when the changes cannot be read, the row says so and the save stays shut', async () => {
  diffAnswer = new Error('git could not read the changes.');
  const panel = await open();
  try {
    await click('Save in a commit');
    assert.match(text(), /Couldn't read the changes/);
    assert.match(text(), /git could not read the changes\./);
    assert.equal(buttonSaying('Save').disabled, true);
    assert.equal(writes.filter(call => call.url.includes('/api/audit/commit')).length, 0);
  } finally {
    diffAnswer = DIFF;
    await panel.close();
  }
});
