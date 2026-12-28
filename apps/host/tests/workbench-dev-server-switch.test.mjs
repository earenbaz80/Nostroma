// The dev server belongs to the project that started it: this mounts the real
// Workbench, presses Start in the Live pane, then switches to another project
// and checks that the host is told to stop the first project's server.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');

const dev = {
  posts: [],
  states: {},
  available: { ws_1: true, ws_2: false },
  workspaces: [],
};
globalThis.__workbenchDev = dev;

const mockClient = {
  name: 'mock-client',
  setup(b) {
    b.onResolve({ filter: /(^|\/)client$/ }, (args) => (args.path.startsWith('.')
      ? { path: 'mock-client', namespace: 'mock-client' }
      : undefined));
    b.onLoad({ filter: /.*/, namespace: 'mock-client' }, () => ({
      loader: 'js',
      contents: `
        export class ApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
        const idle = (root) => ({ available: !!globalThis.__workbenchDev.available[root], command: globalThis.__workbenchDev.available[root] ? 'npm run dev' : null, status: 'idle', running: false, url: null, log: '', error: null, exitCode: null });
        export const api = {
          get: async (path) => {
            const dev = globalThis.__workbenchDev;
            if (path.startsWith('/api/dev-server?')) {
              const root = new URL('http://x' + path).searchParams.get('root');
              return dev.states[root] ?? idle(root);
            }
            if (path.startsWith('/api/terminal?')) return { cwd: '/repo' };
            if (path.startsWith('/api/workspace/source?')) return { path: null, pages: [] };
            if (path.startsWith('/api/workspace?')) return { path: '/repo', entries: [] };
            if (path.startsWith('/api/native')) return { instances: [], jobs: [], defaultId: null };
            return {};
          },
          post: async (path, body) => {
            const dev = globalThis.__workbenchDev;
            dev.posts.push({ path, body });
            if (path === '/api/workspaces') {
              const id = body.path === '/other' ? 'ws_2' : 'ws_1';
              const ws = { id, name: body.path.slice(1), path: body.path };
              if (!dev.workspaces.some(w => w.id === id)) dev.workspaces.push(ws);
              return ws;
            }
            if (path === '/api/dev-server/start') {
              const ready = { available: true, command: 'npm run dev', status: 'ready', running: true, url: 'http://127.0.0.1:5173/', log: 'ready', error: null, exitCode: null };
              dev.states[body.root] = ready;
              return ready;
            }
            if (path === '/api/dev-server/stop') {
              const stopped = { available: true, command: 'npm run dev', status: 'stopped', running: false, url: null, log: '', error: null, exitCode: null };
              dev.states[body.root] = stopped;
              return stopped;
            }
            return {};
          },
          put: async () => ({}), patch: async () => ({}), del: async () => ({}), delete: async () => ({}),
        };
        export function onEvent() { return () => {}; }
        export async function streamPost() {}
        export async function getBytes() { return new Blob(); }
        export function postStream() { return Promise.resolve(); }
      `,
    }));
  },
};

const bundle = await build({
  stdin: {
    contents: [
      "import { setTranslationLanguage } from './src/lib/i18n'; setTranslationLanguage('en');",
      "import React from 'react'; import { act } from 'react'; import * as ReactDOMClient from 'react-dom/client';",
      'export const mount = (el) => (ReactDOMClient.createRoot ?? ReactDOMClient.default.createRoot)(el);',
      "import { Workbench } from './src/components/Workbench.tsx';",
      "import * as store from './src/lib/store.ts';",
      'export { React, act, Workbench, store };',
    ].join('\n'),
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  loader: { '.json': 'json' },
  plugins: [mockClient],
});
const dir = mkdtempSync(join(tmpdir(), 'nostroma-workbench-dev-switch-'));
const removeScratch = path => { try { rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };
after(() => removeScratch(dir));
const file = join(dir, 'dock.cjs');
writeFileSync(file, bundle.outputFiles[0].text);

const jsdom = await import('jsdom');
const { JSDOM } = jsdom.default ?? jsdom;
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
});
const w = dom.window;

/* The dock opens on its Live pane, and does not follow the project's page. */
w.localStorage.setItem('nostroma.workbench.v1', JSON.stringify({ open: true, tab: 'live' }));
w.localStorage.setItem('nostroma.workbench.live.v1', JSON.stringify({ follow: false }));
w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });

const ports = [];
const realNodeChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class TrackedChannel extends realNodeChannel {
  constructor(...args) { super(...args); ports.push(this.port1, this.port2); }
};
const realWindowChannel = w.MessageChannel;
if (realWindowChannel) {
  w.MessageChannel = class TrackedWindowChannel extends realWindowChannel {
    constructor(...args) { super(...args); ports.push(this.port1, this.port2); }
  };
}
const hadWindowActEnv = globalThis.IS_REACT_ACT_ENVIRONMENT;

const copied = ['HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MouseEvent', 'FocusEvent', 'KeyboardEvent',
  'PointerEvent', 'MutationObserver', 'getComputedStyle', 'localStorage', 'matchMedia', 'requestAnimationFrame', 'cancelAnimationFrame'];
const had = { window: globalThis.window, document: globalThis.document };
const hadCopied = {};
for (const name of copied) {
  hadCopied[name] = Object.prototype.hasOwnProperty.call(globalThis, name) ? globalThis[name] : undefined;
  if (w[name] === undefined) continue;
  try { globalThis[name] = w[name]; } catch { /* the process keeps its own */ }
}
globalThis.window = w;
globalThis.document = w.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
if (globalThis.crypto?.randomUUID === undefined && w.crypto) globalThis.crypto = w.crypto;

const { React, act, mount, Workbench, store } = createRequire(import.meta.url)(file);

const first = await store.addWorkspace('/repo');
const second = await store.addWorkspace('/other');
store.setActiveWorkspace(first?.id ?? null);

const flush = async (fn) => {
  await act(async () => {
    fn?.();
    await new Promise((done) => setTimeout(done, 0));
  });
  await new Promise((done) => setTimeout(done, 0));
};

test('changing project stops the dev server that was started from the Workbench', async (t) => {
  assert.equal(store.getState().activeWorkspace, 'ws_1');
  const element = w.document.getElementById('root');
  let react;
  await flush(() => { react = mount(element); react.render(React.createElement(Workbench)); });

  t.after(async () => {
    try { await flush(() => react?.unmount()); } catch { /* already gone */ }
    for (const port of ports) { try { port.close(); } catch { /* already closed */ } }
    globalThis.MessageChannel = realNodeChannel;
    if (realWindowChannel) w.MessageChannel = realWindowChannel;
    globalThis.IS_REACT_ACT_ENVIRONMENT = hadWindowActEnv;
    for (const name of copied) {
      if (hadCopied[name] === undefined) delete globalThis[name]; else globalThis[name] = hadCopied[name];
    }
    globalThis.window = had.window;
    globalThis.document = had.document;
    await new Promise((done) => setTimeout(done, 0));
    w.close();
  });

  const startButton = element.querySelector('.live__devbtn');
  assert.ok(startButton, 'the project with a dev script shows the dev server button');
  assert.equal(startButton.textContent.trim(), 'Stop dev server', 'opening the Workbench started the dev server on its own');
  assert.ok(dev.posts.some(call => call.path === '/api/dev-server/start' && call.body?.root === 'ws_1'),
    'the host was asked to start this project\'s dev server without a click');
  assert.ok(element.querySelector('.devserver'), 'the dev server panel is shown with the running server');

  /* A manual stop stays stopped: opening the Workbench does not keep restarting it. */
  dev.posts.length = 0;
  await flush(() => element.querySelector('.live__devbtn')?.click());
  assert.deepEqual(dev.posts.filter(call => call.path === '/api/dev-server/stop').map(call => call.body), [{ root: 'ws_1' }]);
  await flush(() => {});
  assert.equal(dev.posts.filter(call => call.path === '/api/dev-server/start').length, 0, 'a manual stop is not undone');
  assert.equal(element.querySelector('.live__devbtn')?.textContent.trim(), 'Start dev server');

  /* Starting it again by hand, then changing project: the old project's server stops. */
  dev.posts.length = 0;
  await flush(() => element.querySelector('.live__devbtn')?.click());
  assert.deepEqual(dev.posts.filter(call => call.path === '/api/dev-server/start').map(call => call.body), [{ root: 'ws_1' }]);
  dev.posts.length = 0;
  await flush(() => store.setActiveWorkspace(second.id));
  assert.equal(store.getState().activeWorkspace, 'ws_2');
  const stops = dev.posts.filter(call => call.path === '/api/dev-server/stop');
  assert.deepEqual(stops.map(call => call.body), [{ root: 'ws_1' }],
    'switching to another project stops the server of the project that was left');
  assert.equal(element.querySelector('.live__devbtn'), null, 'the other project has no dev script, so no dev button is shown');
});
