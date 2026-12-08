// Settings -> Tools: the summary above the tool list only speaks for the
// workspace that is open. A tool enabled for another workspace must not appear
// as active here, and the summary must not offer to turn it off.
//
// The panel is mounted in jsdom with the same esbuild harness the other
// component tests use; the host's answers are replaced by the `preview` state.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };

/* React's event plugins reach for these by bare name, and in a Node process they
   only live on the jsdom window. */
const jsdom = await import('jsdom');
const { JSDOM } = jsdom.default ?? jsdom;
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
const w = dom.window;
const installed = ['Element', 'Node', 'HTMLElement', 'HTMLInputElement', 'Event', 'UIEvent', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'getComputedStyle'];
for (const name of installed) globalThis[name] = w[name];
globalThis.window = w;
globalThis.document = w.document;
globalThis.localStorage = w.localStorage;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/* act() opens a MessageChannel for every call and the open ports keep the
   process alive, so every port this file opened is closed when the tests end. */
const openPorts = [];
const RealChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class TrackedChannel extends RealChannel {
  constructor(...args) { super(...args); openPorts.push(this.port1, this.port2); }
};
test.after(() => {
  for (const port of openPorts) { try { port.close(); } catch { /* already closed */ } }
  w.close();
});

/* The panel only needs the pieces its summary touches. The store is read through
   a selector, so the test sets the workspace scope before rendering. */
const stubs = new Map([
  ['../lib/i18n', `export const tr = (text, values) => {
    if (!values) return text;
    return String(text).replace(/\\{(\\d+)\\}/g, (_, n) => String(values[Number(n)] ?? ''));
  };`],
  ['../lib/client', 'export const api = { get: async () => null, put: async () => null, post: async () => null, patch: async () => null, del: async () => null }; export const streamPost = async () => {};'],
  ['../lib/store', `export const useStore = selector => selector({
    workspaces: globalThis.__workspaces ?? [],
    activeWorkspace: globalThis.__activeWorkspace ?? null,
  });
  export const pushToast = () => {};`],
  ['./ui', `import React from 'react';
  export const Icon = () => null;
  export const Btn = ({ children, onClick, disabled, type = 'button' }) =>
    React.createElement('button', { type, onClick, disabled }, children);
  export const Dialog = ({ open, children }) => open ? React.createElement('div', null, children) : null;
  export const ErrorNotice = () => null;
  export const Field = ({ children }) => React.createElement('div', null, children);
  export const Select = () => null;`],
  ['./Help', 'export const Help = () => null;'],
  ['../lib/discover-catalog', 'export const DISCOVER_SERVERS = [];'],
]);
const entry = [
  "import React from 'react';",
  "import { act } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { SettingsTools } from './src/components/SettingsTools.tsx';",
  "export const element = props => React.createElement(SettingsTools, props);",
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
const dir = mkdtempSync(join(tmpdir(), 'nostroma-settings-tools-'));
test.after(() => removeScratch(dir));
const file = join(dir, 'panel.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
const { element, mount, flush } = createRequire(import.meta.url)(file);

const HERE = { id: 'here', name: 'Here', archived: false };
const OTHER = { id: 'other', name: 'Other', archived: false };
/* The only enabled group is narrowed to OTHER, so the open workspace can use none of it. */
const state = {
  groups: [{ id: 'shell', name: 'Terminal commands', about: 'Run commands on this computer.', area: 'computer', enabled: true, asks: true, onlyIn: OTHER.id }],
  search: { provider: 'builtin', keySet: false },
  webWithoutAsking: false,
  browser: { enabled: false, found: true, name: 'Chrome', onlyIn: null },
  custom: [],
};

test('Tools summary is empty and offers no sensitive-tool shutdown when the only active tool belongs to another workspace', async () => {
  globalThis.__workspaces = [HERE, OTHER];
  globalThis.__activeWorkspace = HERE.id;

  const host = globalThis.document.getElementById('root');
  host.innerHTML = '';
  const rootNode = mount(host);
  try {
    await flush(async () => { rootNode.render(element({ preview: state })); });

    /* The panel opens with the First run card; the summary is the section that
       says what the assistant can do now. */
    const summary = [...host.querySelectorAll('.settings-tools > .settings-section')]
      .find(section => section.querySelector('h2')?.textContent === 'What the assistant can do now');
    assert.ok(summary, 'the summary section is rendered');

    assert.match(summary.textContent, /No tools are on: the assistant can answer, but it cannot run commands, read files or search the web\./,
      'the open workspace shows the empty state, not the tool narrowed to another workspace');
    assert.doesNotMatch(summary.textContent, /Terminal commands/, 'the other workspace tool is not listed as active');
    assert.equal(summary.querySelectorAll('.st-badge').length, 0, 'there are no active-tool badges');

    assert.match(summary.textContent, /Sensitive tools are off/, 'the summary says there is nothing sensitive to stop');
    assert.ok(![...summary.querySelectorAll('button')].some(button => button.textContent.trim() === 'Turn off sensitive tools'),
      'it does not offer to turn off a sensitive tool from another workspace');
  } finally {
    await flush(async () => { rootNode.unmount(); });
  }
});
