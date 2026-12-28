// The project actions panel: the audit explanation, the commit of chosen files and the push that waits for
// a second press. The panel is rendered for real, with the host's answers stubbed; the clicks are the ones a
// person makes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const jsdom = await import('jsdom');
const { JSDOM } = jsdom.default ?? jsdom;
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
const w = dom.window;
const installed = ['Element', 'Node', 'HTMLElement', 'HTMLInputElement', 'Event', 'UIEvent', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'getComputedStyle'];
for (const name of installed) globalThis[name] = w[name];
globalThis.window = w;
globalThis.document = w.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const openPorts = [];
const RealChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class TrackedChannel extends RealChannel {
  constructor(...args) { super(...args); openPorts.push(this.port1, this.port2); }
};
test.after(() => {
  for (const port of openPorts) { try { port.close(); } catch { /* already closed */ } }
  w.close();
});

const stubs = new Map([
  ['./ui', `import React from 'react';
export const Icon = () => null;
export const Dialog = ({ open, children }) => open ? React.createElement('div', null, children) : null;
export const Btn = ({ children, type = 'button', disabled, onClick, ...rest }) =>
  React.createElement('button', { type, disabled, onClick, ...rest }, children);`],
  ['../lib/i18n', `export const tr = (text, values) => typeof text === 'string' && values
  ? text.replace(/\\{(\\d+)\\}/g, (_, n) => String(values[Number(n)] ?? ''))
  : text;`],
]);
const entry = [
  "import React from 'react';",
  "import { act } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { ProjectActions } from './src/components/ProjectActions.tsx';",
  "export const element = props => React.createElement(ProjectActions, props);",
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
const dir = mkdtempSync(join(tmpdir(), 'nostroma-project-actions-'));
const removeScratch = folder => { try { rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };
test.after(() => removeScratch(dir));
const file = join(dir, 'panel.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
const { element, mount, flush } = createRequire(import.meta.url)(file);

const PROJECT = { path: '/x/proj', name: 'proj', exists: true };
const DIFF = { files: [
  { path: 'a.txt', status: 'M', binary: false, text: '-old\n+new', truncated: false },
  { path: 'nuevo.txt', status: '??', binary: false, text: 'hola\n', truncated: false },
], truncated: false };
const GIT = { repo: true, ownFolder: true, branch: 'main', remote: 'https://example.invalid/proj.git', changed: 2, upstream: 'origin/main', ahead: 1, behind: 0, hasCommits: true };

let committed = false;
let pushed = false;
let onAuditCalls = 0;
let onCloseCalls = 0;
const writes = [];
const reads = [];

globalThis.fetch = async (url, init = {}) => {
  const path = String(url);
  const method = init.method ?? 'GET';
  const body = init.body ? JSON.parse(init.body) : null;
  if (method === 'GET') reads.push({ url: path, headers: init.headers ?? {} });
  else writes.push({ url: path, headers: init.headers ?? {}, body });
  const answer = data => ({ ok: true, status: 200, json: async () => data });
  if (path.startsWith('/api/audit/git')) return answer({ ...GIT, changed: committed ? 0 : GIT.changed });
  if (path.startsWith('/api/audit/diff')) return answer(committed ? { files: [], truncated: false } : DIFF);
  if (path === '/api/audit/commit') { committed = true; return answer({ commit: 'abc1234' }); }
  if (path === '/api/audit/push') { pushed = true; return answer({ branch: 'main', remote: GIT.remote }); }
  return { ok: false, status: 404, json: async () => ({ error: 'not mocked' }) };
};

async function open() {
  writes.length = 0;
  reads.length = 0;
  committed = false;
  pushed = false;
  onAuditCalls = 0;
  onCloseCalls = 0;
  const host = globalThis.document.getElementById('root');
  host.innerHTML = '';
  const rootNode = mount(host);
  await flush(async () => { rootNode.render(element({ open: true, onClose: () => { onCloseCalls += 1; }, project: PROJECT, onAudit: () => { onAuditCalls += 1; } })); });
  await flush(async () => { await new Promise(r => setTimeout(r, 0)); });
  return { rootNode: rootNode };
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

test('the panel explains the general audit and starts it only on its button', async () => {
  const panel = await open();
  try {
    assert.match(text(), /Reviews the project structure and configuration\./);
    assert.match(text(), /Runs the project tests, type checks, linter and build\./);
    assert.match(text(), /Fixes real errors without breaking existing behavior or unrelated work\./);
    assert.match(text(), /Runs the checks again and reports what it found, what it changed and what still needs attention\./);
    assert.match(text(), /Runs as a normal request in this chat\. It does not make a commit or push\./);
    assert.equal(onAuditCalls, 0, 'opening the panel runs nothing');
    await click('Start audit');
    assert.equal(onAuditCalls, 1);
    assert.equal(onCloseCalls, 1);
  } finally {
    await flush(async () => { panel.rootNode.unmount(); });
  }
});

test('the pending files are listed with a diff each, and the commit carries exactly the ticked ones', async () => {
  const panel = await open();
  try {
    assert.equal(boxes().length, 2);
    assert.ok(boxes().every(box => box.checked), 'all pending files start ticked');
    assert.match(text(), /a\.txt/);
    assert.match(text(), /nuevo\.txt/);
    await flush(async () => { boxes()[1].click(); });
    const field = globalThis.document.querySelector('#project-actions-message');
    await type(field, 'Only a.txt');
    assert.equal(buttonSaying('Save in a commit').disabled, false);
    await click('Save in a commit');
    const post = writes.find(call => call.url.includes('/api/audit/commit'));
    assert.ok(post, 'the commit reaches the host');
    assert.deepEqual(post.body, { project: '/x/proj', message: 'Only a.txt', paths: ['a.txt'] });
    assert.match(text(), /Saved in commit abc1234\./);
    assert.match(text(), /Nothing is waiting to be saved\./, 'the list refreshes after the commit');
  } finally {
    await flush(async () => { panel.rootNode.unmount(); });
  }
});

test('push shows the branch and the commits, asks for confirmation, and only then sends the push', async () => {
  const panel = await open();
  try {
    assert.match(text(), /Branch main → origin\/main/);
    assert.match(text(), /1 commit to push\./);
    await click('Push changes');
    assert.equal(writes.filter(call => call.url === '/api/audit/push').length, 0, 'the first press only arms the confirmation');
    assert.match(text(), /Send the commits of main to origin\/main\? This changes the remote repository\./);
    await click('Confirm push');
    const post = writes.find(call => call.url === '/api/audit/push');
    assert.ok(post, 'the confirmed push reaches the host');
    assert.deepEqual(post.body, { project: '/x/proj' });
    assert.equal(pushed, true);
    assert.match(text(), /Pushed main to https:\/\/example\.invalid\/proj\.git\./);
  } finally {
    await flush(async () => { panel.rootNode.unmount(); });
  }
});

test('without a project the panel says so and checks nothing about a folder', async () => {
  reads.length = 0;
  const host = globalThis.document.getElementById('root');
  host.innerHTML = '';
  const rootNode = mount(host);
  try {
    await flush(async () => { rootNode.render(element({ open: true, onClose: () => {}, project: null, onAudit: () => {} })); });
    await flush(async () => { await new Promise(r => setTimeout(r, 0)); });
    assert.match(text(), /This chat has no project folder open\. Set a project folder to see its actions\./);
    assert.equal(reads.length, 0);
    assert.equal(buttons().filter(button => button.textContent.trim() === 'Start audit').length, 0);
  } finally {
    await flush(async () => { rootNode.unmount(); });
  }
});
