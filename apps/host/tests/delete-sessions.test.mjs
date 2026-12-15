// Deleting several chats at once (the project menu's "Delete chats…"): the batch goes in one pass, the tabs of those
// chats go with them, and the chat on screen moves to the first chat that survives.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };

/* The store reads the browser for its chats and its tabs; it is loaded here the same way it is under the page, with the
   chats this test is about already in the browser's storage. */
globalThis.window ??= globalThis;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
globalThis.document ??= { documentElement: { dataset: {} }, addEventListener() {}, removeEventListener() {} };
const memory = new Map();
const writes = [];
globalThis.localStorage ??= {
  getItem: key => memory.get(key) ?? null,
  setItem: (key, value) => { memory.set(key, value); writes.push(key); },
  removeItem: key => memory.delete(key),
  key: () => null,
};
globalThis.navigator ??= { language: 'en' };

const TABS_KEY = 'nostroma.tabs.v1';
const chat = (id, minutesAgo) => ({
  id,
  title: id.toUpperCase(),
  workspace: 'G:/nowhere',
  createdAt: new Date(Date.now() - 60_000 * (minutesAgo + 10)).toISOString(),
  updatedAt: new Date(Date.now() - 60_000 * minutesAgo).toISOString(),
  messages: [],
  tokensIn: 0,
  tokensOut: 0,
});
memory.set('nostroma.sessions.v1', JSON.stringify([chat('s_a', 0), chat('s_b', 1), chat('s_c', 2), chat('s_d', 3)]));
memory.set(TABS_KEY, JSON.stringify(['s_b', 's_a', 's_c']));

const root = resolve(import.meta.dirname, '..');
const bundle = await build({
  stdin: {
    contents: "import { getState, selectSession, deleteSession, deleteSessions } from './src/lib/store.ts';\n"
      + 'export { getState, selectSession, deleteSession, deleteSessions };',
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
});
const dir = mkdtempSync(join(tmpdir(), 'nostroma-delete-sessions-'));
after(() => removeScratch(dir));
const file = join(dir, 'store.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
const { getState, selectSession, deleteSession, deleteSessions } = createRequire(import.meta.url)(file);
const ids = () => getState().sessions.map(s => s.id);
const tabs = () => getState().tabs;
const tabWrites = () => writes.filter(key => key === TABS_KEY).length;

test('a batch deletes every chat it names, takes their tabs, and leaves the first survivor on screen', () => {
  selectSession('s_b');
  assert.equal(getState().activeSession, 's_b', 'the chat being deleted is the one on screen');
  const before = tabWrites();
  assert.equal(deleteSessions(['s_b', 's_c']), 2, 'the batch reports how many chats it was given');
  assert.deepEqual(ids(), ['s_a', 's_d'], 'only the chats it did not name stay');
  assert.deepEqual(tabs(), ['s_a'], 'the tabs of the deleted chats went with them');
  assert.equal(getState().activeSession, 's_a', 'the chat on screen moves to the first chat that survives');
  assert.equal(tabWrites() - before, 1, 'the whole batch writes the tabs once, not once per chat');
  assert.deepEqual(JSON.parse(memory.get(TABS_KEY)), ['s_a'], 'the tabs are remembered for the next start');
});

test('deleting a chat that is not on screen leaves the chat on screen alone', () => {
  selectSession('s_a');
  assert.equal(deleteSessions(['s_d']), 1);
  assert.deepEqual(ids(), ['s_a']);
  assert.equal(getState().activeSession, 's_a');
});

test('an empty list changes nothing, and the single delete still goes through the batch', () => {
  assert.equal(deleteSessions([]), 0);
  assert.deepEqual(ids(), ['s_a'], 'nothing was asked for, so nothing went');

  deleteSession('s_a');
  assert.deepEqual(ids(), [], 'the single delete removes its one chat');
  assert.deepEqual(tabs(), []);
  assert.equal(getState().activeSession, null, 'nothing survives, so no chat is on screen');
});
