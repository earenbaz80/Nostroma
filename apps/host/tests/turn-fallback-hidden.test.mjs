/**
 * The 5 s fallback against a host that sends no `turn` event, with the window hidden: nothing is asked, although the
 * profile has a chat. A return to the window asks once, and the timer works again from there.
 *
 * The store is bundled for real (esbuild), with the client module replaced by a stand-in that counts the reads. The
 * visibility listener is kept, so the test hides and shows the window the way the browser does.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

/* What the store touches on `document` and `window` while it loads and boots. */
const listeners = new Map();
const view = { visibilityState: 'hidden' };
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
/* One chat in the profile: the timer has something it could mark, so only the hidden window can keep it quiet. */
const at = new Date(Date.now() - 60_000).toISOString();
globalThis.fetch = async (url) => {
  const path = String(url).replace(/^https?:\/\/[^/]+/, '');
  const send = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  if (path === '/api/chats') return send({ v: 1, chats: [{ id: 'chat-one', rev: 1 }] });
  if (path === '/api/chats/chat-one') return send({ rev: 1, session: { id: 'chat-one', title: 'One', defaultTitle: false, workspace: 'root', createdAt: at, updatedAt: at, messages: [{ id: 'm1', role: 'user', content: 'Hola', at }] } });
  return new Response(JSON.stringify({ error: 'offline' }), { status: 503 });
};
globalThis.__activeReads = 0;
globalThis.__handler = null;
/* No `turnEvents`: this is a host from before the event, the one the timer exists for. The chat is answering there. */
globalThis.__activeAnswer = { turns: [{ chatId: 'chat-one', sessionId: 'sess-1', requestId: 'req-1' }] };

const mockClient = {
  name: 'mock-client',
  setup(b) {
    b.onResolve({ filter: /\/client$/ }, () => ({ path: 'mock-client', namespace: 'mock' }));
    b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ loader: 'js', contents: `
      export class ApiError extends Error { constructor(m, status, body) { super(m); this.status = status; this.body = body; } }
      const offline = async () => { throw new Error('offline'); };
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

const until = async (check, what, tries = 2000) => {
  for (let i = 0; i < tries; i++) { if (check()) return; await new Promise(r => setTimeout(r, 10)); }
  assert.fail('timed out waiting for ' + what);
};

test('a hidden window against a host that sends no turn event asks nothing on the timer, and asks once when it returns', async () => {
  store.bootOnce();
  const stopWatch = store.startActiveChatsWatch();
  await until(() => typeof globalThis.__handler === 'function', 'the store to subscribe to the event stream');
  await until(() => globalThis.__activeReads >= 1, 'the one read of the list at start-up');
  assert.equal(globalThis.__activeReads, 1, 'start-up asks once, even while hidden');
  assert.deepEqual(store.liveChatIds(), ['chat-one'], 'and that answer marks the chat');
  assert.equal(store.getState().sessions.length, 1, 'the profile has a chat, so the timer could ask');

  // Two ticks while hidden: the window cannot be seen, so nothing is asked and the mark from start-up stays.
  await new Promise(r => setTimeout(r, store.FALLBACK_ACTIVE_POLL_MS * 2 + 500));
  assert.equal(globalThis.__activeReads, 1, 'a hidden window asks nothing on the timer');
  assert.deepEqual(store.liveChatIds(), ['chat-one'], 'and the mark stays as it was');

  // Coming back asks once at once, and the timer works again from there.
  globalThis.__activeAnswer = { turns: [] };
  fire('visible');
  await until(() => store.liveChatIds().length === 0, 'the read of the return to clear the mark');
  assert.equal(globalThis.__activeReads, 2, 'one read for the return');
  await until(() => globalThis.__activeReads >= 3, 'the next tick after the return');
  assert.deepEqual(store.liveChatIds(), [], 'the ticks keep the marks as the host answers them');

  stopWatch();
});
