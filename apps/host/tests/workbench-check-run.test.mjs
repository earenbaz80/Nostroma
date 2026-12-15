// The check offer crosses two trees: the conversation asks for a run, the dock's
// terminal hears it, runs it in the project's folder, and publishes how it ended
// so the chat can read it back. `nono-check-handoff.test.mjs` drives the modules
// that carry the message; this mounts the real Workbench, so the wiring between
// the event, the run and the published outcome is exercised too — a rename in
// either tree would fail here and not there.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const RUN_IN_TERMINAL = 'nostroma:run-in-terminal';

/* What the dock asks the host for, answered the way one project folder would:
   its terminal starts in /repo and its file list is empty. The runs are kept,
   because the folder the command is sent with is half of what this pins. */
const calls = { runs: [], gets: [] };
const mockClient = {
  name: 'mock-client',
  setup(b) {
    /* The app's own client, from either side of `lib/`, and never a bare
       specifier: `react-dom/client` ends the same way and taking it would
       replace the renderer. */
    b.onResolve({ filter: /(^|\/)client$/ }, (args) => (args.path.startsWith('.')
      ? { path: 'mock-client', namespace: 'mock-client' }
      : undefined));
    b.onLoad({ filter: /.*/, namespace: 'mock-client' }, () => ({
      loader: 'js',
      contents: `
        export class ApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
        export const api = {
          get: async (path) => {
            globalThis.__dockCalls.gets.push(path);
            if (path.startsWith('/api/terminal?')) return { cwd: '/repo' };
            if (path.startsWith('/api/workspace?')) return { path: '/repo', entries: [] };
            if (path.startsWith('/api/native')) return { instances: [], jobs: [], defaultId: null };
            return {};
          },
          post: async (path, body) => globalThis.__dockCalls.gets.push('post ' + path) && { id: 'ws_1', name: 'repo', path: body.path },
          put: async () => ({}), patch: async () => ({}), del: async () => ({}), delete: async () => ({}),
        };
        export function onEvent() { return () => {}; }
        export async function streamPost() {}
        export async function getBytes() { return new Blob(); }
        export function postStream(path, body, onEvent) {
          globalThis.__dockCalls.runs.push({ path, body });
          onEvent({ type: 'out', text: 'all green\\n' });
          onEvent({ type: 'done', ok: true, exitCode: 0 });
          return Promise.resolve();
        }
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
      "import { checkRunOf, subscribeCheckRun } from './src/lib/check-run.ts';",
      "import * as store from './src/lib/store.ts';",
      'export { React, act, Workbench, checkRunOf, subscribeCheckRun, store };',
    ].join('\n'),
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  loader: { '.json': 'json' },
  plugins: [mockClient],
});
const dir = mkdtempSync(join(tmpdir(), 'nostroma-workbench-checks-'));
/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = path => { try { rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };
after(() => removeScratch(dir));
const file = join(dir, 'dock.cjs');
writeFileSync(file, bundle.outputFiles[0].text);

globalThis.__dockCalls = calls;

const jsdom = await import('jsdom');
const { JSDOM } = jsdom.default ?? jsdom;
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost/',
  /* The dock asks for an animation frame to re-clamp its width, and that is
     missing unless the window paints. */
  pretendToBeVisual: true,
});
const w = dom.window;

/* The dock opens on its terminal, in a session with a name this test can read
   back, and does not follow the project's page: only the hand-off is on trial. */
w.localStorage.setItem('nostroma.workbench.v1', JSON.stringify({ open: true, tab: 'terminal' }));
w.localStorage.setItem('nostroma.workbench.terminal.v1', 'sess-1');
w.localStorage.setItem('nostroma.workbench.live.v1', JSON.stringify({ follow: false }));
w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });

/* act() opens a MessageChannel per call and the open ports would keep the
   process alive, so the harness closes the ones it saw on the way out — the
   same guard the Nono tests use around the same renderer. */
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

/* React's plugins and the dock's own listeners reach for these by bare name, and
   in a Node process they only live on the jsdom window. */
const copied = ['HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MouseEvent', 'FocusEvent', 'KeyboardEvent',
  'PointerEvent', 'MutationObserver', 'getComputedStyle', 'localStorage', 'matchMedia', 'requestAnimationFrame', 'cancelAnimationFrame'];
const had = { window: globalThis.window, document: globalThis.document };
const hadCopied = {};
for (const name of copied) {
  hadCopied[name] = Object.prototype.hasOwnProperty.call(globalThis, name) ? globalThis[name] : undefined;
  if (w[name] === undefined) continue;
  /* Some of these are getter-only in the Node process, and the window's own is
     the one the renderer has to find. */
  try { globalThis[name] = w[name]; } catch { /* the process keeps its own */ }
}
globalThis.window = w;
globalThis.document = w.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
if (globalThis.crypto?.randomUUID === undefined && w.crypto) globalThis.crypto = w.crypto;

const { React, act, mount, Workbench, checkRunOf, subscribeCheckRun, store } = createRequire(import.meta.url)(file);

/* The dock is a panel of the app it lives in: it reads the active project from
   the real store, so the folder the offer names has a project to belong to. */
store.setActiveWorkspace((await store.addWorkspace('/repo'))?.id ?? null);

/** Lets React finish a render, an effect and the promise the dock awaits. */
const flush = async (fn) => {
  await act(async () => {
    fn?.();
    await new Promise((done) => setTimeout(done, 0));
  });
  await new Promise((done) => setTimeout(done, 0));
};

test('a check the chat offers runs in the project folder, and its outcome is published', async (t) => {
  assert.equal(store.getState().activeWorkspace, 'ws_1', 'the dock has a project to work in');

  const element = w.document.getElementById('root');
  const seen = [];
  let react;
  let stop = () => {};
  await flush(() => { react = mount(element); react.render(React.createElement(Workbench)); });

  /* One hook, in one order: the dock comes down while the window is still the
     one it rendered in, and only then are the globals put back. */
  t.after(async () => {
    stop();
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

  assert.ok(w.document.querySelector('.workbench'), 'the dock is on screen before the offer arrives');
  stop = subscribeCheckRun(() => seen.push(checkRunOf()));

  await flush(() => {
    w.dispatchEvent(new w.CustomEvent(RUN_IN_TERMINAL, {
      detail: { command: 'npm test', cwd: '/repo', source: 'checks' },
    }));
  });

  assert.equal(calls.runs.length, 1, 'the chat asking for the run is what starts one');
  assert.equal(calls.runs[0].path, '/api/terminal/run');
  assert.deepEqual(calls.runs[0].body, { sessionId: 'sess-1', command: 'npm test', cwd: '/repo' },
    'the command runs in the folder the offer named, not in whatever the terminal was last in');

  const run = checkRunOf();
  assert.ok(run, 'how the run ended is published for the chat');
  assert.equal(run.command, 'npm test');
  assert.equal(run.ok, true);
  assert.equal(run.exitCode, 0);
  assert.equal(typeof run.at, 'number');
  assert.ok(run.at > 0, 'the outcome carries when it happened');
  assert.equal(run.root, '/repo', 'the folder the run happened in travels with the outcome, so another project cannot read it');
  assert.equal(run.tail, undefined, 'a run that passed keeps no output');
  assert.deepEqual(seen.at(-1), run, 'the chat hears the same outcome that is kept');

  /* A command typed by hand, or a block run from an answer, is not a check: it
     runs where the terminal already is and reports nothing back. */
  const before = seen.length;
  await flush(() => {
    w.dispatchEvent(new w.CustomEvent(RUN_IN_TERMINAL, { detail: { command: 'ls' } }));
  });

  assert.equal(calls.runs.length, 2);
  assert.deepEqual(calls.runs[1].body, { sessionId: 'sess-1', command: 'ls' }, 'no cwd is sent when none was given');
  assert.equal(seen.length, before, 'a run that is not a check publishes nothing');
});
