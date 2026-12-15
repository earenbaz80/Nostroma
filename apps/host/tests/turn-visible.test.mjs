/**
 * Coming back to the window reads `/api/chat/active` once, and that answer is what the marks say. Frames were missed while
 * the window was hidden, so the marks cannot be trusted until the host answers; a page that is hidden asks nothing.
 *
 * The store is bundled for real (esbuild), with the client module replaced by a stand-in that counts the reads. No browser
 * and no Harness: this is about the store asking once per return.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

/* What the store touches on `document` and `window` while it loads and boots. The visibility listener is kept, so the test
   can fire it the way the browser does. */
const listeners = new Map();
const view = { visibilityState: 'visible' };
globalThis.window ??= globalThis;
globalThis.document = {
  addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) ?? []), fn]); },
  removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) ?? []).filter(f => f !== fn)); },
  hasFocus: () => true,
  get visibilityState() { return view.visibilityState; },
  documentElement: { dataset: {}, style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' }, classList: { toggle() {}, add() {}, remove() {}, contains: () => false } },
  body: { appendChild() {}, classList: { toggle() {}, add() {}, remove() {}, contains: () => false } },
  querySelector: () => null, querySelectorAll: () => [],
  createElement: () => ({ style: { setProperty() {}, removeProperty() {} }, classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, appendChild() {}, setAttribute() {}, remove() {} }),
};
const fire = (type) => { view.visibilityState = type; for (const fn of [...(listeners.get('visibilitychange') ?? [])]) fn(); };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.navigator ??= { language: 'en' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
/* The chat list is read through `fetch`, not through the client: the boot only reaches the turn read once the chats are in. */
globalThis.fetch = async (url) => {
  const path = String(url).replace(/^https?:\/\/[^/]+/, '');
  if (path === '/api/chats') return new Response(JSON.stringify({ v: 1, chats: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  return new Response(JSON.stringify({ error: 'offline' }), { status: 503 });
};
globalThis.__activeReads = 0;
globalThis.__activeAnswer = { turns: [{ chatId: 'chat-boot', sessionId: 'sess-1', requestId: 'req-1' }], turnEvents: true };
globalThis.__handler = null;

const mockClient = {
  name: 'mock-client',
  setup(b) {
    b.onResolve({ filter: /\/client$/ }, () => ({ path: 'mock-client', namespace: 'mock' }));
    b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ loader: 'js', contents: `
      export class ApiError extends Error { constructor(m, status, body) { super(m); this.status = status; this.body = body; } }
      const offline = async () => { throw new Error('offline'); };
      // Only what the boot reads before it subscribes to the stream; everything else is this page being offline.
      const boot = {
        '/api/setup': { complete: true, dismissed: true, flowVersion: 2, step: 4 },
        '/api/models': { variants: [], loaded: null },
        '/api/serving': { status: 'idle', requests: [] },
        '/api/workspaces': { workspaces: [] },
      };
      export const api = {
        get: async (path) => {
          if (path === '/api/chat/active') { globalThis.__activeReads++; return globalThis.__activeAnswer; }
          if (boot[path]) return boot[path];
          throw new Error('offline');
        },
        post: offline, put: offline, patch: offline, del: offline, delete: offline,
      };
      export function onEvent(handler) { globalThis.__handler = handler; return () => { globalThis.__handler = null; }; }
      export async function streamPost() { throw new Error('offline'); }` }));
  },
};

const result = await build({
  entryPoints: [here('../src/lib/store.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
  alias: { react: here('./helpers/react-stub.mjs') }, loader: { '.json': 'json' }, plugins: [mockClient],
});
const store = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);

const until = async (check, what) => {
  for (let i = 0; i < 400; i++) { if (check()) return; await new Promise(r => setTimeout(r, 10)); }
  assert.fail('timed out waiting for ' + what);
};

test('coming back to the window reads /api/chat/active once, a hidden window asks nothing, and the marks follow the answer', async () => {
  store.bootOnce();
  const stopWatch = store.startActiveChatsWatch();
  await until(() => typeof globalThis.__handler === 'function', 'the store to subscribe to the event stream');
  await until(() => globalThis.__activeReads >= 1, 'the one read of the list at start-up');
  assert.deepEqual(store.liveChatIds(), ['chat-boot'], 'the boot read marked the chat the host reported');

  // While the window is hidden the marks are all it has: frames missed there are not asked for.
  fire('hidden');
  await new Promise(r => setTimeout(r, 200));
  assert.equal(globalThis.__activeReads, 1, 'a hidden window asks nothing');
  assert.deepEqual(store.liveChatIds(), ['chat-boot'], 'and keeps the marks it had');

  // The host moved on while the window was away: its answer is now the truth.
  globalThis.__activeAnswer = { turns: [{ chatId: 'chat-now', sessionId: 'sess-2', requestId: 'req-2' }], turnEvents: true };
  fire('visible');
  await until(() => store.liveChatIds().includes('chat-now'), 'the read when the window comes back to mark the running chat');
  await new Promise(r => setTimeout(r, 300));
  assert.equal(globalThis.__activeReads, 2, 'one read for the return, and no other');
  assert.deepEqual(store.liveChatIds(), ['chat-now'], 'the marks are that answer: the missed end cleared, the missed start marked');
  assert.equal(store.getState().liveChats, 1, 'the count the views read follows');

  // Hiding again asks nothing, and the next return asks exactly once more.
  fire('hidden');
  await new Promise(r => setTimeout(r, 200));
  assert.equal(globalThis.__activeReads, 2, 'hiding asks nothing');
  globalThis.__activeAnswer = { turns: [], turnEvents: true };
  fire('visible');
  await until(() => store.liveChatIds().length === 0, 'the second return to clear the marks');
  await new Promise(r => setTimeout(r, 300));
  assert.equal(globalThis.__activeReads, 3, 'one more read for the second return');
  assert.deepEqual(store.liveChatIds(), [], 'no chat is left marked');

  // The watch the page starts is also stopped by the page: after that, a return asks nothing.
  stopWatch();
  globalThis.__activeAnswer = { turns: [{ chatId: 'chat-late', sessionId: 'sess-3', requestId: 'req-3' }], turnEvents: true };
  fire('visible');
  await new Promise(r => setTimeout(r, 300));
  assert.equal(globalThis.__activeReads, 3, 'a stopped watch asks nothing');
  assert.deepEqual(store.liveChatIds(), [], 'and changes no mark');
});
