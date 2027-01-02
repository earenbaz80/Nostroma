// The card at the top of an empty chat and the three numbers under it. The card
// names the machine and offers a model when there is none; 1, 2 and 3 run the
// three ways in, unless a dialog is open or the person is typing.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const removeScratch = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };

const root = resolve(import.meta.dirname, '..');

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

/* A keydown listener is only useful once: the test counts what the screen adds
   and takes away, so a render cannot quietly stack another one. */
const listenerLog = [];
const realAdd = w.addEventListener.bind(w);
const realRemove = w.removeEventListener.bind(w);
w.addEventListener = (type, listener, options) => { if (type === 'keydown') listenerLog.push(['add', listener]); return realAdd(type, listener, options); };
w.removeEventListener = (type, listener, options) => { if (type === 'keydown') listenerLog.push(['remove', listener]); return realRemove(type, listener, options); };
const addedListeners = () => listenerLog.filter(([action]) => action === 'add').length;
const activeListeners = () => {
  const live = new Set();
  for (const [action, listener] of listenerLog) action === 'add' ? live.add(listener) : live.delete(listener);
  return live.size;
};

const openPorts = [];
const RealChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class TrackedChannel extends RealChannel {
  constructor(...args) { super(...args); openPorts.push(this.port1, this.port2); }
};
test.after(() => {
  for (const port of openPorts) { try { port.close(); } catch { /* already closed */ } }
  w.close();
  removeScratch(dir);
});

/* Every module StartScreen reads is stood in: the test asks what the card draws
   and what a number does, not how the store or the host answer. The counters
   are the calls a person's key press would make. */
const stubs = new Map([
  ['./ui', 'import React from "react";\nexport const Icon = () => null;\nexport const Btn = ({ children, onClick }) => React.createElement("button", { onClick }, children);'],
  ['../lib/i18n', 'export const tr = (text) => text;'],
  ['../lib/model-icons', 'export const modelFamilyIcon = () => "models";'],
  ['../lib/store', [
    'const state = { sessions: {}, library: undefined, monitor: undefined, remoteModel: undefined, liveChats: undefined };',
    'export const useStore = (selector) => selector(state);',
    'export const go = (name) => { globalThis.__go = name; };',
    'export const openModelsSettings = (tab) => { globalThis.__openModels = tab; };',
    'export const pickWorkspace = () => { globalThis.__pick = (globalThis.__pick ?? 0) + 1; return Promise.resolve(null); };',
    'export const addWorkspaceAndActivate = () => {};',
    'export const selectSession = () => {};',
    'export const liveChatIds = () => [];',
    'export const turnStartedAt = () => 0;',
  ].join('\n')],
  ['../lib/native', 'export const useNative = () => undefined;'],
  ['../lib/recent-chats', 'export const recentChats = () => [];\nexport const recentChatDescription = () => "";'],
  ['../lib/session-title', 'export const sessionTitle = () => "";'],
  ['../lib/chat-metrics', 'export const compactTokens = (n) => String(n);'],
  ['../lib/format', 'export const relTime = () => "";'],
  ['../lib/working-time', 'export const sinceWords = () => "";'],
  ['../lib/live-clock', 'export const useLiveNow = () => 0;'],
]);
const entry = [
  'import React from "react";',
  'import { act } from "react";',
  'import { createRoot } from "react-dom/client";',
  'import { StartScreen } from "./src/components/StartScreen.tsx";',
  'export const element = (props) => React.createElement(StartScreen, props);',
  'export const mount = (el) => createRoot(el);',
  'export const flush = act;',
].join('\n');
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /.*/ }, args => stubs.has(args.path) ? { path: args.path, namespace: 'test-stub' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'test-stub' }, args => ({ contents: stubs.get(args.path), resolveDir: root }));
  } }],
});
const dir = mkdtempSync(join(tmpdir(), 'nostroma-start-screen-'));
const file = join(dir, 'start.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
const { element, mount, flush } = createRequire(import.meta.url)(file);

const card = () => w.document.querySelector('.start__machine');
const verbs = () => [...w.document.querySelectorAll('.start__verb')];
const cta = () => card()?.querySelector('button');
const verbTitle = (button) => button.querySelector('.start__verb-title')?.textContent.trim();

test.beforeEach(() => {
  globalThis.__go = undefined;
  globalThis.__openModels = undefined;
  globalThis.__pick = undefined;
});

/** Mounts the start screen the way the chat does, with two recording callbacks. */
async function openStart() {
  const host = w.document.getElementById('root');
  host.innerHTML = '';
  w.document.querySelectorAll('[role="dialog"]').forEach((node) => node.remove());
  const asked = [];
  const missions = [];
  const rootNode = mount(host);
  const props = { onAsk: () => asked.push('ask'), onMission: () => missions.push('mission') };
  await flush(async () => { rootNode.render(element(props)); });
  return {
    asked,
    missions,
    /* The chat draws the card again with the same callbacks; nothing about the keys changed. */
    redraw: () => flush(async () => { rootNode.render(element(props)); }),
    close: () => flush(async () => { rootNode.unmount(); }),
  };
}

/** The user's key press on the page, not on a field. */
async function press(key, options = {}) {
  const target = options.target ?? w.document.body;
  await flush(async () => {
    target.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options.init }));
    await new Promise((done) => setTimeout(done, 0));
  });
}

test('the card keeps only engine state and context, and offers a model when none is loaded', async () => {
  const screen = await openStart();
  try {
    assert.equal(card()?.getAttribute('role'), 'group', 'the card is a group, so the label reaches a screen reader');
    assert.equal(card()?.getAttribute('aria-label'), 'Model summary');
    assert.equal(card()?.querySelector('.start__machine-name'), null, 'the composer picker names the model, not this card');
    assert.equal(card()?.querySelector('.start__machine-context strong')?.textContent.trim(), 'Not reported');
    assert.equal(card()?.querySelector('.start__machine-state')?.getAttribute('aria-label'), 'State: Idle');
    assert.equal(card()?.querySelector('.start__machine-chip')?.textContent.trim(), 'No engine');

    const button = cta();
    assert.equal(button?.textContent.trim(), 'Choose a model', 'the empty card offers the way to a model');
    await flush(async () => { button.click(); await new Promise((done) => setTimeout(done, 0)); });
    assert.equal(globalThis.__openModels, 'computer', 'the offer opens Settings → Models on This computer');
  } finally {
    await screen.close();
  }
});

test('the three shortcuts run the three ways in, and the buttons show no key labels', async () => {
  const screen = await openStart();
  try {
    assert.deepEqual(verbs().map(verbTitle), ['Ask something', 'Open a folder', 'Start a mission']);
    assert.deepEqual(verbs().map((button) => button.querySelector('kbd')), [null, null, null]);

    await press('1');
    await press('2');
    await press('3');
    assert.deepEqual(screen.asked, ['ask'], '1 asks for a chat');
    assert.equal(globalThis.__pick, 1, '2 opens the folder picker');
    assert.deepEqual(screen.missions, ['mission'], '3 starts a mission');
  } finally {
    await screen.close();
  }
});

test('a key pressed while a dialog is open runs nothing', async () => {
  const screen = await openStart();
  const dialog = w.document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', 'Settings');
  w.document.body.append(dialog);
  try {
    for (const key of ['1', '2', '3']) {
      await press(key, { target: dialog });
      await press(key);
    }
    assert.deepEqual(screen.asked, [], 'no chat is asked for');
    assert.equal(globalThis.__pick, undefined, 'the folder picker stays closed');
    assert.deepEqual(screen.missions, [], 'no mission starts');
    assert.equal(screen.asked.length + screen.missions.length, 0);

    dialog.remove();
    await press('1');
    assert.deepEqual(screen.asked, ['ask'], 'the number works again once the dialog closes');
  } finally {
    await screen.close();
  }
});

test('a dialog left in the page but closed does not take the keys', async () => {
  const screen = await openStart();
  const hidden = w.document.createElement('div');
  hidden.setAttribute('role', 'dialog');
  hidden.setAttribute('hidden', '');
  const covered = w.document.createElement('div');
  covered.setAttribute('role', 'dialog');
  covered.setAttribute('aria-hidden', 'true');
  const wrapper = w.document.createElement('div');
  wrapper.setAttribute('hidden', '');
  wrapper.append(covered);
  w.document.body.append(hidden, wrapper);
  try {
    await press('1');
    await press('2');
    await press('3');
    assert.deepEqual(screen.asked, ['ask'], 'a hidden dialog does not block the chat key');
    assert.equal(globalThis.__pick, 1, 'nor the folder key');
    assert.deepEqual(screen.missions, ['mission'], 'nor the mission key');
  } finally {
    hidden.remove();
    wrapper.remove();
    await screen.close();
  }
});

test('the key listener is added once and removed when the card goes', async () => {
  listenerLog.length = 0;
  const screen = await openStart();
  try {
    assert.equal(activeListeners(), 1, 'the card has one keydown listener');
    assert.equal(addedListeners(), 1, 'and it added it once');
    await screen.redraw();
    await screen.redraw();
    assert.equal(addedListeners(), 1, 'a redraw does not add another listener');
    assert.equal(activeListeners(), 1, 'and the page still has one');

    await press('1');
    assert.deepEqual(screen.asked, ['ask'], 'the one listener still works after the redraws');
  } finally {
    await screen.close();
  }
  assert.equal(activeListeners(), 0, 'unmounting takes the listener away');
});

test('a key pressed while typing, or with a modifier, runs nothing', async () => {
  const screen = await openStart();
  try {
    const field = w.document.createElement('textarea');
    w.document.body.append(field);
    await press('1', { target: field });
    await press('2', { target: field });
    await press('3', { target: field });
    field.remove();

    await press('1', { init: { ctrlKey: true } });
    await press('3', { init: { metaKey: true } });
    await press('2', { init: { altKey: true } });

    assert.deepEqual(screen.asked, []);
    assert.deepEqual(screen.missions, []);
    assert.equal(globalThis.__pick, undefined);
  } finally {
    await screen.close();
  }
});
