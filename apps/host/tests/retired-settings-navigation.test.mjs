// Navigating inside the app to a retired route (#/skills, #/serving, #/models or
// #/tuning) must open Settings on the section that now holds it, even when several
// components watch the hash. The shell registers its useLocation listener after the
// child screens' effects, so a URL rewrite during hashchange must not eat that section.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const jsdom = await import('jsdom');
const { JSDOM } = jsdom.default ?? jsdom;
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/#/chat' });
const w = dom.window;
for (const name of ['Element', 'Node', 'HTMLElement', 'Event', 'HashChangeEvent', 'getComputedStyle'])
  if (w[name]) globalThis[name] = w[name];
globalThis.window = w;
globalThis.document = w.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/* act() opens a MessageChannel for every call; close the ports at the end so
   the test process exits. */
const openPorts = [];
const RealChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class TrackedChannel extends RealChannel {
  constructor(...args) { super(...args); openPorts.push(this.port1, this.port2); }
};

const entry = [
  "import React from 'react';",
  "import { act } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { useLocation } from './src/lib/router.ts';",
  'const read = (loc) => `${loc.route}|${loc.settingsSection ?? ""}|${loc.settingsTab ?? ""}|${loc.query.get("settings") ?? ""}`;',
  'function Child({ parent }) {',
  '  const child = useLocation();',
  '  return React.createElement("output", { id: "read" }, `${read(parent)};${read(child)}`);',
  '}',
  'function Probe() {',
  '  const parent = useLocation();',
  '  return React.createElement("div", { id: "probe" }, React.createElement(Child, { parent }));',
  '}',
  'export const element = () => React.createElement(Probe);',
  'export const mount = (el) => createRoot(el);',
  'export const flush = act;',
].join('\n');
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
});
const dir = mkdtempSync(join(tmpdir(), 'nostroma-retired-nav-'));
const file = join(dir, 'probe.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
const { element, mount, flush } = createRequire(import.meta.url)(file);

test.after(() => {
  for (const port of openPorts) { try { port.close(); } catch { /* already closed */ } }
  w.close();
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ }
});

test('an in-app jump to a retired route keeps its Settings section for every location consumer', async () => {
  const host = w.document.getElementById('root');
  const rootNode = mount(host);
  const read = () => host.querySelector('#read')?.textContent ?? '';
  const navigate = (hash) => flush(async () => {
    w.location.hash = hash;
    await new Promise((done) => setTimeout(done, 20));
  });
  try {
    await flush(async () => { rootNode.render(element()); });
    assert.equal(read(), 'chat|||;chat|||', 'starts on Chat with Settings closed');

    await navigate('#/skills');
    assert.equal(read(), 'chat|Skills||1;chat|Skills||1', 'parent and child both see Settings → Skills');
    assert.equal(w.location.hash, '#/chat?settings=1', 'the retired route settles to the Settings URL');

    await navigate('#/serving');
    assert.equal(read(), 'chat|Server||1;chat|Server||1', 'parent and child both see Settings → Server');
    assert.equal(w.location.hash, '#/chat?settings=1', 'the retired route settles to the Settings URL');

    await navigate('#/models');
    assert.equal(read(), 'chat|Models|computer|1;chat|Models|computer|1', 'parent and child both see Settings → Models');
    assert.equal(w.location.hash, '#/chat?settings=1', 'the old Models page settles to the Settings URL');

    await navigate('#/tuning');
    assert.equal(read(), 'chat|Models|computer|1;chat|Models|computer|1', 'the old tuning page opens Settings → Models too');
    assert.equal(w.location.hash, '#/chat?settings=1', 'the retired tuning route settles to the Settings URL');

    await navigate('#/models/local');
    assert.equal(read(), 'chat|Models|local|1;chat|Models|local|1', 'the local GGUF route opens its view for every hook');
    assert.equal(w.location.hash, '#/chat?settings=1', 'the retired local route settles to the Settings URL');
  } finally {
    await flush(async () => { rootNode.unmount(); });
  }
});
