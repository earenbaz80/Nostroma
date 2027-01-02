// "Delete chats…" belongs to a project that has chats: with none there is nothing to pick, and the item would open an
// empty dialog. The sidebar is mounted for real (jsdom, the harness other panel tests use) with the store, the router and
// the native bridge stubbed, and the menu is opened the way a person opens it: by pressing the project's ⋯.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');

/* The sidebar is mounted in jsdom: React's event plugins reach for these by bare name, and in a Node process they only
   live on the jsdom window. */
const jsdom = await import('jsdom');
const { JSDOM } = jsdom.default ?? jsdom;
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
const w = dom.window;
const installed = ['Element', 'Node', 'HTMLElement', 'HTMLInputElement', 'Event', 'UIEvent', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'getComputedStyle'];
for (const name of installed) globalThis[name] = w[name];
globalThis.window = w;
globalThis.document = w.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
/* What the browser has and jsdom does not: a media query answer, a frame, and a resize observer the sidebar only uses
   when it exists (it checks, so leaving it out is fine — the frame is not checked). */
w.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
globalThis.matchMedia = w.matchMedia;
w.requestAnimationFrame ??= callback => setTimeout(() => callback(Date.now()), 0);
w.cancelAnimationFrame ??= id => clearTimeout(id);
globalThis.requestAnimationFrame = w.requestAnimationFrame;
globalThis.cancelAnimationFrame = w.cancelAnimationFrame;

/* act() opens a MessageChannel for every call and the open ports keep the process alive. */
const openPorts = [];
const RealChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class TrackedChannel extends RealChannel {
  constructor(...args) { super(...args); openPorts.push(this.port1, this.port2); }
};
const removeScratch = folder => { try { rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };
test.after(() => {
  for (const port of openPorts) { try { port.close(); } catch { /* already closed */ } }
  w.close();
});

/* Everything the sidebar reaches outside itself, replaced by the smallest thing that answers the questions it asks. The
   store is a plain object the test writes: the workspace list and the chats are what this test is about. */
const stubs = new Map([
  ['lib/store', `
    // One object for the whole bundle: every file that imports the store gets its own copy of this stub module.
    export const __state = (globalThis.__sidebarTestState ??= { rail: false, navOpen: true, sessions: [], library: null,
      monitor: null, workspaces: [], activeWorkspace: 'root', activeSession: null, liveChats: 0, settingsSection: 'General',
      folders: {}, setup: null, toastHistory: [] });
    export const __set = (patch) => Object.assign(__state, patch);
    export const useStore = (selector) => selector(__state);
    // A chat answers while its id is in this list, and has news while it is in that one: the last test writes them.
    export const liveChatIds = () => globalThis.__sidebarTestLive ?? [];
    export const isUnread = (session) => (globalThis.__sidebarTestUnread ?? []).includes(session.id);
    export const pickWorkspace = async () => null;
    export const workspaceGit = async () => ({});
    export const shareWorkspace = async () => {};
    export const connectWorkspaceGit = async () => {};
    export const startChatInWorkspace = () => {};
    export const addWorkspace = () => {};
    export const removeWorkspace = () => {};
    export const renameWorkspace = () => {};
    export const updateWorkspace = () => {};
    export const renameSession = () => {};
    export const deleteSession = () => {};
    export const deleteSessions = () => 0;
    // The rail's Stop of a chat that is answering: the test reads the id it was asked to stop.
    export const stopChat = (id) => { globalThis.__sidebarTestStopped = id; };
    // Eject from the model chip: count the legacy unloads.
    export const unloadModel = async () => { globalThis.__sidebarTestUnload = (globalThis.__sidebarTestUnload ?? 0) + 1; return true; };
    export const loadVariant = async () => true;
    export const selectRemoteModel = (remote) => { globalThis.__sidebarTestRemote = remote; };
    export const openModelsSettings = (tab) => { globalThis.__sidebarTestOpenModels = tab; };
    // When each turn was born, as the host says: the tile's tooltip turns it into "how long it has run".
    export const turnStartedAt = (id) => (globalThis.__sidebarTestSince ?? {})[id] ?? null;
    export const selectSession = () => {};
    export const setActiveWorkspace = () => {};
    export const setNavOpen = () => {};
    export const setSettingsSection = () => {};
    export const toggleArchive = () => {};
    export const togglePin = () => {};
    export const toggleRail = () => {};
    export const dismissToast = () => {};
    export const clearToastHistory = () => {};
    export const pushToast = () => {};
    export const go = () => {};
    export const themeScheme = () => 'dark';
    export const dismissActionError = () => {};
    export const holdToast = () => {};
    export const releaseToast = () => {};
  `],
  ['lib/native', `
    export const useNative = () => globalThis.__sidebarTestNative ?? null;
    export const nativeAction = async (path) => { globalThis.__sidebarTestNativePath = path; };
  `],
  ['lib/app-mode', 'export const useAppMode = () => ({ canQuit: false });'],
  ['lib/router', `
    export const useLocation = () => ({ route: 'chat', sessionId: null, query: new URLSearchParams() });
    export const href = (route, id) => '#' + route + (id ? '/' + id : '');
    export const navigate = () => {};
  `],
  ['lib/commands', 'export const MOD = "mod";\nexport const runCommand = () => {};'],
  ['lib/profiles', `
    export const PROFILE_CHANGED = 'nostroma:profile-changed';
    export const profileState = async () => ({ profiles: [], running: 'default', name: 'Default' });
  `],
  ['./TaskTree', 'export const TaskTree = () => null;'],
  ['components/QuitNostroma', 'export const QuitNostromaDialog = () => null;'],
]);
const stubOf = (path) => { for (const [key, contents] of stubs) if (path === key || path.endsWith('/' + key) || path.endsWith(key)) return contents; return undefined; };

const entry = [
  "import React from 'react';",
  "import { act } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { Sidebar } from './src/app/Sidebar.tsx';",
  "export { __state, __set } from './src/lib/store';",
  "export const element = () => React.createElement(Sidebar, { containerRef: { current: null } });",
  "export const mount = el => createRoot(el);",
  "export const flush = act;",
].join('\n');
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /.*/ }, args => (stubOf(args.path) !== undefined ? { path: args.path, namespace: 'test-stub' } : undefined));
    b.onLoad({ filter: /.*/, namespace: 'test-stub' }, args => ({ contents: stubOf(args.path), resolveDir: root, loader: 'ts' }));
  } }],
});
const dir = mkdtempSync(join(tmpdir(), 'nostroma-sidebar-delete-'));
test.after(() => removeScratch(dir));
const file = join(dir, 'sidebar.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
const { element, mount, flush, __set } = createRequire(import.meta.url)(file);

const chat = (id, title, workspace) => ({
  id, title, workspace, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  messages: [], tokensIn: 0, tokensOut: 0,
});
__set({
  workspaces: [
    { id: 'root', name: 'Sin chats', path: 'G:/sin-chats' },
    { id: 'con', name: 'Con chats', path: 'G:/con-chats' },
  ],
  activeWorkspace: 'root',
  sessions: [chat('s_1', 'Uno', 'G:/con-chats'), chat('s_2', 'Dos', 'G:/con-chats')],
});

const host = document.getElementById('root');
const root_ = mount(host);
await flush(async () => { root_.render(element()); });

/** The menu items on screen, as the words a person reads. */
const items = () => [...document.querySelectorAll('[role="menuitem"]')].map(node => node.textContent.replace(/\s+/g, ' ').trim());

/** Open one project's ⋯ menu, the way the sidebar itself does it (the button carries the project's name). */
async function openMenu(name) {
  const button = [...document.querySelectorAll('.ws__more')].find(node => node.getAttribute('aria-label') === `Actions for ${name}`);
  assert.ok(button, `the sidebar draws a ⋯ for ${name}`);
  await flush(async () => { button.click(); });
}

test('each chat actions button says it opens a menu and whether that menu is open', async () => {
  const buttons = [...document.querySelectorAll('.ws__session .session-overflow')];
  assert.ok(buttons.length >= 2, 'the sidebar lists the chats');
  for (const button of buttons) {
    assert.equal(button.getAttribute('aria-haspopup'), 'menu', 'each button says it opens a menu');
    assert.equal(button.getAttribute('aria-expanded'), 'false', 'each menu starts closed');
  }

  const button = buttons.find(node => (node.getAttribute('aria-label') ?? '').includes('Uno'));
  assert.ok(button, 'Uno has an actions button');
  await flush(async () => { button.click(); });
  assert.equal(button.getAttribute('aria-expanded'), 'true', 'the open menu is announced');
  const other = buttons.find(node => node !== button);
  assert.ok(other, 'the sidebar has another chat');
  assert.equal(other.getAttribute('aria-expanded'), 'false', 'opening one chat leaves the others closed');

  const menu = document.querySelector('.menu[role="menu"]');
  assert.ok(menu, 'the menu opened');
  await flush(async () => { menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  assert.equal(button.getAttribute('aria-expanded'), 'false', 'the closed menu is announced');
  assert.equal(document.querySelector('.menu[role="menu"]'), null, 'Escape removes the menu');
});

test('a project with no chats does not offer "Delete chats…", and a project with chats does', async () => {
  await openMenu('Sin chats');
  assert.ok(items().length > 0, 'the menu opened');
  assert.equal(items().some(text => text.startsWith('Delete chats…')), false, 'nothing to delete, so the item is not offered');

  await openMenu('Con chats');
  assert.equal(items().some(text => text.startsWith('Delete chats…')), true, 'the project has a chat, so the item is there');
});

/* The button's label counts what is ticked, and a count of one is said in the singular in every language, so the words
   come from their own catalog entry rather than from the plural one with a 1 in it. */
const surface = () => document.querySelector('.dialog-surface[role="dialog"]');
const confirmLabel = () => [...surface().querySelectorAll('.dialog-actions button')]
  .map(button => button.textContent.trim()).find(text => text.startsWith('Delete'));
const tick = async (title) => {
  const label = [...surface().querySelectorAll('.bulk-chats label')].find(node => node.textContent.includes(title));
  assert.ok(label, `the dialog lists ${title}`);
  const box = label.querySelector('input[type="checkbox"]');
  assert.ok(box, `${title} has a checkbox`);
  await flush(async () => { box.click(); });
};

test('one chat ticked reads "Delete 1 chat", and two read "Delete 2 chats"', async () => {
  await openMenu('Con chats');
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(node => node.textContent.trim().startsWith('Delete chats'));
  assert.ok(item, 'the menu offers the item');
  await flush(async () => { item.click(); });
  assert.ok(surface(), 'the dialog opened');
  assert.equal(confirmLabel(), 'Delete 0 chats', 'nothing ticked yet');

  await tick('Uno');
  assert.equal(confirmLabel(), 'Delete 1 chat', 'one chat is singular');

  await tick('Dos');
  assert.equal(confirmLabel(), 'Delete 2 chats', 'two chats are plural');

  /* Close the dialog before the next case: its focus effect has an 80 ms fallback,
     and leaving it open lets that fallback take focus from the next case's tile. */
  const cancel = [...surface().querySelectorAll('.dialog-actions button')]
    .find(button => button.textContent.trim() === 'Cancel');
  assert.ok(cancel, 'the dialog can be closed');
  await flush(async () => { cancel.click(); });
  assert.equal(surface(), null, 'closing the dialog removes it');
});

/* Collapsed, the sidebar lists a chat as a tile and says whether it has news. A chat that is answering is the one
   exception: its reply is the news, and the dot comes back when the turn ends. The expanded list hides its dot behind a
   working ring for the same reason, and this walks the tile through the two states. */
const tile = (title) => [...document.querySelectorAll('.nav-recent__chat')]
  .find(node => (node.getAttribute('aria-label') ?? '').startsWith(title));

test('a chat that is answering draws no unread dot and says only its name, and gets both back when the turn ends', async () => {
  __set({
    rail: true,
    activeSession: 's_a',
    liveChats: 1,
    sessions: [chat('s_b', 'Beta', 'G:/con-chats'), chat('s_a', 'Alfa', 'G:/con-chats')],
  });
  globalThis.__sidebarTestLive = ['s_b'];
  globalThis.__sidebarTestUnread = ['s_b'];
  // The host says this turn was born four minutes ago, so a window opened in the middle of it can say that.
  globalThis.__sidebarTestSince = { s_b: Date.now() - 4 * 60_000 };
  await flush(async () => { root_.render(element()); });

  const answering = tile('Beta');
  assert.ok(answering, 'the collapsed sidebar lists Beta');
  assert.equal(answering.querySelector('.nav-chat-unread'), null, 'while it answers there is no dot');
  assert.ok(answering.querySelector('.navsession__working'), 'while it answers the tile draws the same ring the expanded list does');
  assert.equal(answering.getAttribute('aria-label'), 'Beta (working)', 'while it answers the label says so, instead of "(unread)"');

  // A turn this window did not start can be stopped from the rail, like the board's "Stop chat".
  const stop = answering.parentElement.querySelector('.nav-chat-stop');
  assert.ok(stop, 'while it answers the tile offers Stop');
  assert.equal(stop.getAttribute('aria-label'), 'Stop chat', 'the button says what it does');
  await flush(async () => { stop.click(); });
  assert.equal(globalThis.__sidebarTestStopped, 's_b', 'the rail stops that chat, not another one');

  // The tooltip says how long the turn has been running, from the host's own start time.
  await flush(async () => { answering.focus(); });
  const tooltip = document.querySelector('.nav-chat-tooltip');
  assert.ok(tooltip, 'focusing the tile opens its tooltip');
  assert.match(tooltip.textContent ?? '', /Working · 4 min/, 'the tooltip says the turn has run 4 min: ' + (tooltip.textContent ?? ''));
  await flush(async () => { answering.blur(); });

  __set({ liveChats: 0 });
  globalThis.__sidebarTestLive = [];
  await flush(async () => { root_.render(element()); });

  const done = tile('Beta');
  assert.equal(done.querySelector('.navsession__working'), null, 'the turn ended, so the ring is gone');
  assert.equal(done.parentElement.querySelector('.nav-chat-stop'), null, 'and the Stop is gone with it');
  assert.ok(done.querySelector('.nav-chat-unread'), 'the turn ended, so the dot is back');
  assert.equal(done.getAttribute('aria-label'), 'Beta (unread)', 'the turn ended, so the label says unread');
  assert.equal(tile('Alfa').querySelector('.nav-chat-unread'), null, 'a chat with no news has no dot');
  assert.equal(tile('Alfa').getAttribute('aria-label'), 'Alfa', 'a chat with no news says only its name');
});



/* The model chip under the projects says what has the model busy: the chat's title when one chat is working, a count when

   more than one. A turn another window runs is in the same list, and the chat in front of the person is not counted (it is

   not away: its own screen shows the answer). */

const chip = () => document.querySelector('.enginechip');

const chipLine = () => chip()?.querySelector('.enginechip__sub')?.textContent.trim();



test('the chip says "Working · {0}" for a turn the host reports, and "{0} chats working" for two', async () => {

  __set({

    rail: false,

    activeSession: 's_a',

    liveChats: 1,

    sessions: [chat('s_b', 'Beta', 'G:/con-chats'), chat('s_a', 'Alfa', 'G:/con-chats'), chat('s_c', 'Gamma', 'G:/con-chats')],

  });

  globalThis.__sidebarTestLive = ['s_b'];

  globalThis.__sidebarTestUnread = [];

  await flush(async () => { root_.render(element()); });



  assert.ok(chip(), 'the sidebar draws the model chip');

  assert.equal(chipLine(), 'Working · Beta', 'one chat is answering, so the chip names it');

  assert.ok((chip().getAttribute('title') ?? '').includes('Working · Beta'), 'the tooltip names it too: ' + chip().getAttribute('title'));



  __set({ liveChats: 2 });

  globalThis.__sidebarTestLive = ['s_b', 's_c'];

  await flush(async () => { root_.render(element()); });

  assert.equal(chipLine(), '2 chats working', 'two chats answering are counted, not named');



  // Two chats answering, but one of them is the one on screen: only the other is away, so it is named.

  __set({ activeSession: 's_b' });

  await flush(async () => { root_.render(element()); });

  assert.equal(chipLine(), 'Working · Gamma', 'the chat in front is not counted as away');



  // The turns end: the chip goes back to what it says with the model idle (there is no model here, so the version line).

  __set({ liveChats: 0, activeSession: 's_a' });

  globalThis.__sidebarTestLive = [];

  await flush(async () => { root_.render(element()); });

  assert.equal(chipLine(), 'View model versions', 'with no turn the chip says nothing about chats');

});

/* The eject button beside the model chip frees the loaded model from memory: it is shown only while a model is loaded
   and stays disabled while a turn is running or an unload is already in flight. */
const eject = () => document.querySelector('.enginechip__eject');

test('the eject button unloads the loaded library model and is hidden when none is loaded', async () => {
  globalThis.__sidebarTestNative = null;
  globalThis.__sidebarTestUnload = 0;
  __set({
    liveChats: 0,
    streaming: false,
    busy: {},
    activeSession: 's_a',
    library: {
      mode: 'real', current: 'v1', loaded: 'v1',
      variants: [{ id: 'v1', name: 'Local uno', family: 'qwen', label: 'Qwen', quant: 'Q4', state: 'loaded' }],
      downloads: { active: 0, queued: 0, totalGbToday: 0 },
      disk: { modelsDir: '', usedGb: 0, freeGb: 0 },
    },
  });
  await flush(async () => { root_.render(element()); });
  const button = eject();
  assert.ok(button, 'a loaded model has an eject button');
  assert.equal(button.getAttribute('aria-label'), 'Unload model', 'the button names what it does');
  await flush(async () => { button.click(); });
  assert.equal(globalThis.__sidebarTestUnload, 1, 'pressing it unloads the library model');

  __set({ streaming: true });
  await flush(async () => { root_.render(element()); });
  assert.equal(eject().disabled, true, 'a running answer keeps the eject button disabled');
  await flush(async () => { eject().click(); });
  assert.equal(globalThis.__sidebarTestUnload, 1, 'a disabled button sends no unload');

  __set({ library: null, streaming: false });
  await flush(async () => { root_.render(element()); });
  assert.equal(eject(), null, 'no loaded model means no eject button');
});

test('the eject button unloads the default native instance', async () => {
  globalThis.__sidebarTestNativePath = null;
  globalThis.__sidebarTestNative = {
    defaultId: 'n1',
    instances: [{ id: 'n1', label: 'Nativo uno', model: 'qwen', status: 'ready', phase: 'idle', gpus: [], metrics: null }],
  };
  __set({ liveChats: 0, streaming: false, busy: {}, library: null });
  await flush(async () => { root_.render(element()); });
  const button = eject();
  assert.ok(button, 'a loaded native model has an eject button');
  await flush(async () => { button.click(); });
  assert.equal(globalThis.__sidebarTestNativePath, 'instances/n1/unload', 'pressing it unloads the native instance');
  __set({ streaming: true });
  await flush(async () => { root_.render(element()); });
  assert.equal(eject().disabled, true, 'a running answer keeps the native eject button disabled');
  globalThis.__sidebarTestNative = null;
});

test('the model chip opens a quick selector that switches models and links to Settings → Models', async () => {
  globalThis.__sidebarTestNativePath = null;
  globalThis.__sidebarTestRemote = undefined;
  globalThis.__sidebarTestOpenModels = undefined;
  globalThis.__sidebarTestNative = {
    defaultId: 'n1',
    installed: { models: [{ model: 'n3', model_name: 'Downloaded three', ready: true }] },
    instances: [
      { id: 'n1', label: 'Nativo uno', model: 'qwen', status: 'ready', phase: 'idle', gpus: [0], metrics: null },
      { id: 'n2', label: 'Nativo dos', model: 'qwen2', status: 'ready', phase: 'idle', gpus: [], metrics: null },
    ],
  };
  __set({
    rail: false, streaming: false, busy: {}, library: null, liveChats: 0, remoteModel: null,
    providers: { catalog: [], connections: [{ id: 'c1', name: 'Mock', models: [{ id: 'm1', name: 'API uno' }] }] },
  });
  await flush(async () => { root_.render(element()); });
  assert.equal([...document.querySelectorAll('.nav .navitem')].some(link => link.textContent.trim() === 'Models'), false, 'Models is no longer a fixed destination');

  await flush(async () => { chip().click(); });
  let menu = document.querySelector('.menu[role="menu"]');
  assert.ok(menu, 'the chip opens its quick selector');
  assert.equal(chip().getAttribute('aria-expanded'), 'true');
  const labels = [...menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')].map(node => node.textContent.replace(/\s+/g, ' ').trim());
  assert.ok(labels.some(text => text.includes('Nativo uno')), 'the loaded local models are listed');
  assert.ok(labels.some(text => text.includes('Nativo dos')), 'another ready local model can be switched to');
  assert.ok(labels.some(text => text.includes('Downloaded three') && text.includes('Open Settings → Models to load it.')), 'a downloaded model points to Settings → Models');
  assert.ok(labels.some(text => text.includes('API uno')), 'the API models are listed');
  assert.ok(labels.includes('Model settings'));
  assert.ok(labels.includes('API providers'));

  const second = [...menu.querySelectorAll('[role="menuitemradio"]')].find(node => node.textContent.includes('Nativo dos'));
  await flush(async () => { second.click(); await new Promise(done => setTimeout(done, 0)); });
  assert.equal(globalThis.__sidebarTestNativePath, 'instances/n2/default', 'choosing a local model switches the default instance');
  assert.equal(document.querySelector('.menu[role="menu"]'), null, 'the quick selector closes after the choice');

  await flush(async () => { chip().click(); });
  menu = document.querySelector('.menu[role="menu"]');
  const api = [...menu.querySelectorAll('[role="menuitemradio"]')].find(node => node.textContent.includes('API uno'));
  await flush(async () => { api.click(); });
  assert.deepEqual(globalThis.__sidebarTestRemote, { connectionId: 'c1', modelId: 'm1' }, 'choosing an API model selects it for the chat');

  await flush(async () => { chip().click(); });
  menu = document.querySelector('.menu[role="menu"]');
  const settings = [...menu.querySelectorAll('[role="menuitem"]')].find(node => node.textContent.trim() === 'Model settings');
  await flush(async () => { settings.click(); });
  assert.equal(globalThis.__sidebarTestOpenModels, 'computer', 'Model settings opens Settings → Models on This computer');

  await flush(async () => { chip().click(); });
  menu = document.querySelector('.menu[role="menu"]');
  const apiProviders = [...menu.querySelectorAll('[role="menuitem"]')].find(node => node.textContent.trim() === 'API providers');
  await flush(async () => { apiProviders.click(); });
  assert.equal(globalThis.__sidebarTestOpenModels, 'api', 'API providers opens the API tab directly');
  globalThis.__sidebarTestNative = null;
});

