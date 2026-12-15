// The card the end-of-turn review leaves after an answer: it waits for the turn to end, Save writes the note or the
// skill, and Dismiss writes nothing. The card is mounted in jsdom and the buttons are clicked as a person clicks them;
// the real store sends the requests to a temporary host, so the checks are the host's files and its /api/skills answer.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { waitForHost } from './helpers/host-ready.mjs';

const removeScratch = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };
const root = resolve(import.meta.dirname, '..');
const dir = mkdtempSync(join(tmpdir(), 'nostroma-review-card-'));
const home = join(dir, 'host');
const memoryFile = join(home, 'data', 'memory.json');
const skillsDir = join(home, 'data', 'skills');
mkdirSync(home, { recursive: true });

const freePort = () => new Promise(resolvePort => {
  const socket = createServer();
  socket.listen(0, '127.0.0.1', () => {
    const port = socket.address().port;
    socket.close(() => resolvePort(port));
  });
});

async function startHost() {
  const port = await freePort();
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      NOSTROMA_HOME: home,
      NOSTROMA_MODELS_DIR: join(home, 'models'),
      NOSTROMA_PORT: String(port),
      NOSTROMA_SHARE_PORT: String(await freePort()),
      NOSTROMA_TUNNEL_PORT: String(await freePort()),
      NOSTROMA_WORKSPACE: join(home, 'work'),
      NOSTROMA_REAL_ENGINE: '0',
      NOSTROMA_AGENT: 'off',
      NOSTROMA_NO_ACQUIRE: '1',
    },
    stdio: 'ignore',
    windowsHide: true,
  });
  const base = `http://127.0.0.1:${port}`;
  await waitForHost({
    probe: async () => (await fetch(`${base}/api/skills`)).ok,
    child,
    what: `${base}/api/skills`,
  });
  return {
    base,
    stop: async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill();
      await new Promise(done => child.once('exit', done));
    },
  };
}

const host = await startHost();

const jsdom = await import('jsdom');
const { JSDOM } = jsdom.default ?? jsdom;
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
const w = dom.window;
const installed = ['Element', 'Node', 'HTMLElement', 'HTMLInputElement', 'Event', 'UIEvent', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'getComputedStyle'];
for (const name of installed) globalThis[name] = w[name];
globalThis.window = w;
globalThis.document = w.document;
globalThis.localStorage = w.localStorage;
globalThis.sessionStorage = w.sessionStorage;
globalThis.location = w.location;
globalThis.matchMedia = w.matchMedia ?? (query => ({ matches: false, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// The store reads the language at module load. Keep the card's labels English.
w.localStorage.setItem('nostroma.prefs.v2', JSON.stringify({ language: 'en' }));

/* act() opens a MessageChannel for every call and the open ports keep the
   process alive, so every port this file opened is closed when the tests end. */
const openPorts = [];
const RealChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class TrackedChannel extends RealChannel {
  constructor(...args) { super(...args); openPorts.push(this.port1, this.port2); }
};
test.after(async () => {
  await host.stop();
  for (const port of openPorts) { try { port.close(); } catch { /* already closed */ } }
  w.close();
  removeScratch(dir);
});

const stubs = new Map([
  ['./ui', [
    'import React from "react";',
    'export const Icon = () => null;',
    'export const ErrorNotice = ({ message }) => React.createElement("p", { role: "alert" }, message);',
    'export const Btn = ({ children, onClick, disabled }) => React.createElement("button", { onClick, disabled, type: "button" }, children);',
  ].join('\n')],
]);

const entry = [
  'import React, { act } from "react";',
  'import { createRoot } from "react-dom/client";',
  'import { ReviewProposalCard, visibleProposals } from "./src/components/ReviewProposalCard.tsx";',
  'function Harness({ tool }) {',
  '  const shown = visibleProposals({ streaming: false, tools: [tool] });',
  '  return shown.length ? React.createElement(ReviewProposalCard, { sessionId: "s1", messageId: "m1", tool: shown[0] }) : null;',
  '}',
  'export const element = tool => React.createElement(Harness, { tool });',
  'export const mount = el => createRoot(el);',
  'export const flush = act;',
  'export { visibleProposals };',
].join('\n');

const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /.*/ }, args => stubs.has(args.path) ? { path: args.path, namespace: 'test-stub' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'test-stub' }, args => ({ contents: stubs.get(args.path), resolveDir: root }));
  } }],
});
const file = join(dir, 'card.cjs');
writeFileSync(file, bundle.outputFiles[0].text);

/* The real store reads the host base once, at module load. The wrapper records
   the requests the store makes; the real fetch still sends them to the host. */
globalThis.__NOSTROMA_HOST__ = host.base;
const apiCalls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init = {}) => {
  const url = new URL(String(input), host.base);
  const body = init.body === undefined ? null : JSON.parse(String(init.body));
  apiCalls.push({ path: url.pathname, method: String(init.method ?? 'GET').toUpperCase(), body });
  return realFetch(input, init);
};

const { element, mount, flush, visibleProposals } = createRequire(import.meta.url)(file);

const memoryTool = () => ({ id: 'memory-1', state: 'done', proposal: { kind: 'memory', text: 'Prefers short answers.' } });
const skillTool = () => ({
  id: 'skill-1',
  state: 'done',
  proposal: { kind: 'skill', name: 'Weekly review', description: 'Summarises the week', instructions: '1. Read the notes.\n2. Write five lines.' },
});

function reset() {
  try { rmSync(memoryFile, { force: true }); } catch { /* not there */ }
  try { rmSync(skillsDir, { recursive: true, force: true }); } catch { /* not there */ }
  apiCalls.length = 0;
  w.document.getElementById('root').innerHTML = '';
}

async function mountCard(tool) {
  const hostNode = w.document.getElementById('root');
  hostNode.innerHTML = '';
  const rootNode = mount(hostNode);
  await flush(async () => { rootNode.render(element(tool)); });
  return { host: hostNode, close: () => flush(async () => { rootNode.unmount(); }) };
}

async function click(label, waitFor = null) {
  const button = [...w.document.querySelectorAll('button')].find(node => node.textContent.trim() === label);
  assert.ok(button, `the card has a ${label} button`);
  await flush(async () => {
    button.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
    if (waitFor) {
      const end = Date.now() + 3000;
      while (!waitFor() && Date.now() < end) await new Promise(done => setTimeout(done, 10));
      await new Promise(done => setTimeout(done, 50));
    } else {
      await new Promise(done => setTimeout(done, 0));
    }
  });
}

const until = async (done, ms = 3000) => {
  const end = Date.now() + ms;
  while (!done() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 10));
  return done();
};

test('a suggestion waits for the answer to finish and for its tool call to be done', () => {
  assert.deepEqual(visibleProposals({ streaming: true, tools: [memoryTool()] }), [], 'a streaming answer shows no card');
  assert.deepEqual(visibleProposals({ streaming: false, tools: [{ ...memoryTool(), state: 'proposed' }] }), [], 'a call still proposed shows no card');
  assert.deepEqual(visibleProposals({ streaming: false, tools: [{ ...memoryTool(), proposalState: 'dismissed' }] }), [], 'a dismissed card stays away');
  assert.deepEqual(visibleProposals({ streaming: false, tools: [memoryTool()] }).map(tool => tool.id), ['memory-1'], 'the finished call shows the card');
});

test('Save on a memory suggestion posts to /api/memory and writes the note', async () => {
  reset();
  const card = await mountCard(memoryTool());
  try {
    assert.match(card.host.textContent, /Prefers short answers\./);
    await click('Save', () => existsSync(memoryFile));
    assert.ok(await until(() => apiCalls.some(call => call.path === '/api/memory' && call.method === 'POST')), 'Save posted to /api/memory');
    assert.ok(await until(() => existsSync(memoryFile)), 'the memory file was written');
    assert.match(readFileSync(memoryFile, 'utf8'), /Prefers short answers\./);
    assert.deepEqual(apiCalls.find(call => call.path === '/api/memory'), { path: '/api/memory', method: 'POST', body: { text: 'Prefers short answers.' } });
  } finally {
    await card.close();
  }
});

test('Save on a skill suggestion posts to /api/skills, writes the folder and leaves it disabled', async () => {
  reset();
  const card = await mountCard(skillTool());
  try {
    assert.match(card.host.textContent, /Weekly review/);
    await click('Save', () => existsSync(join(skillsDir, 'weekly-review', 'SKILL.md')));
    assert.ok(await until(() => apiCalls.some(call => call.path === '/api/skills' && call.method === 'POST')), 'Save posted to /api/skills');
    assert.ok(await until(() => existsSync(join(skillsDir, 'weekly-review', 'SKILL.md'))), 'the skill folder was written');
    const text = readFileSync(join(skillsDir, 'weekly-review', 'SKILL.md'), 'utf8');
    assert.match(text, /Summarises the week/);
    assert.match(text, /1\. Read the notes\.\n2\. Write five lines\./);
    assert.deepEqual(apiCalls.find(call => call.path === '/api/skills' && call.method === 'POST'), {
      path: '/api/skills',
      method: 'POST',
      body: {
        name: 'Weekly review',
        description: 'Summarises the week',
        body: '1. Read the notes.\n2. Write five lines.',
        enabled: false,
        triggers: [],
      },
    });
    const skills = await (await realFetch(`${host.base}/api/skills`)).json();
    assert.equal(skills.find(skill => skill.id === 'my-weekly-review')?.enabled, false, 'the saved skill is off');
  } finally {
    await card.close();
  }
});

test('Dismiss writes no memory and no skill', async () => {
  reset();
  const card = await mountCard(memoryTool());
  try {
    await click('Dismiss');
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(apiCalls.some(call => call.path === '/api/memory' || call.path === '/api/skills'), false, 'Dismiss never reached a writer');
    assert.equal(existsSync(memoryFile), false, 'no memory file');
    assert.equal(existsSync(skillsDir), false, 'no skill folder');
  } finally {
    await card.close();
  }
});
