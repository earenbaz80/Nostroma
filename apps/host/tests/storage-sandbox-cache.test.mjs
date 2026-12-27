// Settings → Storage: the Windows AppContainer toolchain cache card, its confirmation, the host route and the nine locale catalogs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { build } from 'esbuild';
import { ROOMY_HOST } from './helpers/hardware.mjs';
import { waitForHost } from './helpers/host-ready.mjs';

const root = resolve(import.meta.dirname, '..');
const read = path => readFileSync(join(root, path), 'utf8');

/* React reaches for these through jsdom; the bundle replaces the UI layer and the client so a click is the only input. */
const jsdom = await import('jsdom');
const { JSDOM } = jsdom.default ?? jsdom;
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
const w = dom.window;
for (const name of ['Element', 'Node', 'HTMLElement', 'HTMLInputElement', 'Event', 'UIEvent', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'getComputedStyle']) globalThis[name] = w[name];
globalThis.window = w;
globalThis.document = w.document;
globalThis.localStorage = w.localStorage;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const openPorts = [];
const RealChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class TrackedChannel extends RealChannel {
  constructor(...args) { super(...args); openPorts.push(this.port1, this.port2); }
};
const scratch = mkdtempSync(join(tmpdir(), 'nostroma-cache-ui-'));
test.after(() => {
  for (const port of openPorts) { try { port.close(); } catch { /* already closed */ } }
  try { rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ }
  w.close();
});

const stubs = new Map([
  ['../lib/i18n', 'export const tr = (text, values) => typeof text === "string" && values ? text.replace(/\\{(\\d+)\\}/g, (_, n) => String(values[Number(n)] ?? "")) : text;\nexport const localeTag = () => "en";'],
  ['../lib/client', 'export const api = { get: (...args) => globalThis.__cacheApi.get(...args), post: (...args) => globalThis.__cacheApi.post(...args) };'],
  ['./ui', `import React from "react";
export const Icon = () => null;
export const Btn = ({ children, disabled, onClick, variant, type = "button" }) => React.createElement("button", { type, disabled, onClick, "data-variant": variant }, children);
export const ErrorNotice = ({ message }) => React.createElement("div", { role: "alert" }, message);
export const Dialog = ({ open, title, children, actions }) => open ? React.createElement("div", { role: "dialog" }, React.createElement("h2", null, title), React.createElement("div", null, children), React.createElement("footer", null, actions)) : null;`],
]);
const bundle = await build({
  stdin: {
    contents: [
      'import React from "react";',
      'import { act } from "react";',
      'import { createRoot } from "react-dom/client";',
      'import { StorageSandboxCache } from "./src/components/StorageSandboxCache.tsx";',
      'export const element = () => React.createElement(StorageSandboxCache);',
      'export const mount = el => createRoot(el);',
      'export const flush = act;',
    ].join('\n'),
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /.*/ }, args => stubs.has(args.path) ? { path: args.path, namespace: 'test-stub' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'test-stub' }, args => ({ contents: stubs.get(args.path), resolveDir: root }));
  } }],
});
const file = join(scratch, 'cache-ui.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
const { element, mount, flush } = createRequire(import.meta.url)(file);

const click = async button => {
  await flush(async () => {
    button.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
    await new Promise(done => setTimeout(done, 0));
  });
};
const buttonByText = (scope, text) => [...scope.querySelectorAll('button')].find(button => button.textContent.trim() === text);
async function mountCache() {
  const host = w.document.getElementById('root');
  host.innerHTML = '';
  const node = mount(host);
  await flush(async () => { node.render(element()); await new Promise(done => setTimeout(done, 0)); });
  return { host, unmount: () => flush(async () => { node.unmount(); }) };
}

test('all nine languages carry the AppContainer cache strings with the same slots', () => {
  const languages = ['en', 'zh', 'ja', 'de', 'es', 'ru', 'pt', 'ko', 'fr'];
  const catalogs = Object.fromEntries(languages.map(language => [language, JSON.parse(read(`src/locales/sbx-${language}.json`))]));
  const keys = Object.keys(catalogs.en);
  assert.equal(keys.length, 15);
  for (const language of languages) {
    assert.deepEqual(Object.keys(catalogs[language]), keys, language);
    for (const key of keys) {
      const text = catalogs[language][key];
      assert.ok(text.trim(), `${language} ${key} is empty`);
      assert.deepEqual([...text.matchAll(/\{\d+\}/g)].map(match => match[0]).sort(), [...catalogs.en[key].matchAll(/\{\d+\}/g)].map(match => match[0]).sort(), `${language} ${key} slots`);
      if (language !== 'en') assert.notEqual(text, catalogs.en[key], `${language} ${key} is still English`);
    }
  }
  assert.match(read('src/lib/i18n.ts'), /\.\.\.sbx_en\b/);
  for (const language of languages.filter(item => item !== 'en'))
    assert.match(read(`src/lib/catalog-${language}.ts`), new RegExp(`from '\\.\\./locales/sbx-${language}\\.json'`));
});

test('Storage mounts the cache card and App guide documents its controls', () => {
  assert.match(read('src/components/SettingsStorage.tsx'), /<StorageSandboxCache\s*\/>/);
  const guide = read('src/components/AppGuide.tsx');
  const row = guide.split('\n').find(line => line.includes("name: 'AppContainer toolchain cache'"));
  assert.ok(row, 'the App guide has the cache row');
  assert.match(row, /Check cache/);
  assert.match(row, /Clear cache/);
  assert.match(row, /confirmation/);
});

test('the cache card shows its size, asks for confirmation and clears only after it', async () => {
  let getCalls = 0;
  let postCalls = 0;
  const info = { available: true, dir: 'C:\\Users\\Public\\NostromaSandbox\\nostroma-win-sandbox-cache', exists: true, bytes: 402200000, files: 10861 };
  globalThis.__cacheApi = {
    get: async () => { getCalls += 1; return info; },
    post: async () => { postCalls += 1; return { available: true, ...info, exists: false, bytes: 0, files: 0 }; },
  };
  const view = await mountCache();
  try {
    assert.equal(getCalls, 1);
    assert.match(view.host.textContent, /AppContainer toolchain cache/);
    assert.match(view.host.textContent, /402\.2 MB in 10,861 files/);
    assert.match(view.host.textContent, /NostromaSandbox/);

    await click(buttonByText(view.host, 'Clear cache'));
    assert.equal(postCalls, 0, 'opening the confirmation does not clear');
    const dialog = w.document.querySelector('[role="dialog"]');
    assert.ok(dialog, 'the confirmation opens');
    assert.match(dialog.textContent, /Clear the AppContainer toolchain cache\?/);
    assert.match(dialog.textContent, /This removes 402\.2 MB in 10,861 files\./);
    await click(buttonByText(dialog, 'Keep cache'));
    assert.equal(w.document.querySelector('[role="dialog"]'), null);
    assert.equal(postCalls, 0, 'Keep cache leaves the cache alone');

    await click(buttonByText(view.host, 'Clear cache'));
    const confirmDialog = w.document.querySelector('[role="dialog"]');
    assert.ok(confirmDialog, 'the confirmation opens again');
    await click(buttonByText(confirmDialog, 'Clear cache'));
    assert.equal(postCalls, 1);
    assert.equal(w.document.querySelector('[role="dialog"]'), null);
    assert.match(view.host.textContent, /Cache cleared\. It is rebuilt on the next sandboxed command\./);
    assert.match(view.host.textContent, /No cache yet\. It is created on the first sandboxed command\./);
    assert.equal(buttonByText(view.host, 'Clear cache')?.disabled, true);

    await click(buttonByText(view.host, 'Check cache'));
    assert.equal(getCalls, 2);
  } finally {
    await view.unmount();
  }
});

test('the cache card stays hidden when the host does not offer it', async () => {
  globalThis.__cacheApi = { get: async () => ({ available: false }), post: async () => { throw new Error('must not be called'); } };
  const view = await mountCache();
  try {
    assert.equal(view.host.querySelector('#storage-cache-title'), null);
  } finally {
    await view.unmount();
  }
});

async function freePort() {
  const server = createServer();
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const port = server.address().port;
  await new Promise(done => server.close(done));
  return port;
}

test('the host route reports and clears the Windows cache without touching mirrors', { timeout: 60_000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'nostroma-cache-route-'));
  t.after(() => { try { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left to the OS */ } });
  const publicDir = join(home, 'Public');
  const cacheDir = join(publicDir, 'NostromaSandbox', 'nostroma-win-sandbox-cache');
  mkdirSync(join(cacheDir, 'node'), { recursive: true });
  writeFileSync(join(cacheDir, 'node', 'node.exe'), 'node-copy');
  mkdirSync(join(publicDir, 'NostromaSandbox', 'run-active'), { recursive: true });
  writeFileSync(join(publicDir, 'NostromaSandbox', 'run-active', 'keep.txt'), 'keep this mirror');
  mkdirSync(join(home, 'models'));
  mkdirSync(join(home, 'data'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const host = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: {
      ...process.env, NOSTROMA_HOME: home, NOSTROMA_MODELS_DIR: join(home, 'models'), NOSTROMA_REAL_ENGINE: '0',
      NOSTROMA_TEST_HARDWARE: ROOMY_HOST, NOSTROMA_AGENT: 'off', NOSTROMA_NO_ACQUIRE: '1', NOSTROMA_PORT: String(port),
      NOSTROMA_BIND: '127.0.0.1', PUBLIC: publicDir,
    },
    stdio: 'ignore',
  });
  async function call(path, body) {
    const response = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }
  try {
    await waitForHost({ probe: async () => (await call('/api/runtime')).status === 200, child: host, log: null, what: `${base}/api/runtime` });
    const info = await call('/api/storage/sandbox-cache');
    assert.equal(info.status, 200);
    if (process.platform === 'win32') {
      assert.equal(info.body.available, true);
      assert.equal(info.body.exists, true);
      assert.equal(info.body.files, 1);
      assert.equal(info.body.dir, cacheDir);
      const cleared = await call('/api/storage/sandbox-cache', {});
      assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
      assert.equal(cleared.body.available, true);
      assert.equal(cleared.body.removed, true);
      assert.equal(cleared.body.exists, false);
      assert.equal(existsSync(cacheDir), false);
      assert.equal(readFileSync(join(publicDir, 'NostromaSandbox', 'run-active', 'keep.txt'), 'utf8'), 'keep this mirror');
    } else {
      assert.equal(info.body.available, false);
      assert.equal((await call('/api/storage/sandbox-cache', {})).status, 400);
    }
  } finally {
    host.kill('SIGTERM');
    await new Promise(done => host.once('exit', done));
  }
});
