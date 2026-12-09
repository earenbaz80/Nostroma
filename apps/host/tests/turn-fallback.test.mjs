/**
 * The page against a host that does not send the `turn` event (an older one). Its answer to `/api/chat/active` carries no
 * `turnEvents` flag, and only then does the page ask again on a slow timer, so a turn in another window still shows while it
 * runs. Once the host says it sends the event, the asking stops: the frames carry it from there.
 *
 * The store is bundled for real (esbuild), with the client module replaced by a stand-in that counts the reads and answers
 * with whatever the test sets.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

/* What the store touches on `document` and `window` while it loads and boots. */
globalThis.window ??= globalThis;
globalThis.document ??= {
  addEventListener() {}, removeEventListener() {}, hasFocus: () => true, visibilityState: 'visible',
  documentElement: { dataset: {}, style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' }, classList: { toggle() {}, add() {}, remove() {}, contains: () => false } },
  body: { appendChild() {}, classList: { toggle() {}, add() {}, remove() {}, contains: () => false } },
  querySelector: () => null, querySelectorAll: () => [],
  createElement: () => ({ style: { setProperty() {}, removeProperty() {} }, classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, appendChild() {}, setAttribute() {}, remove() {} }),
};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.navigator ??= { language: 'en' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
/* The chat list is read through `fetch`, not through the client: the boot only reaches the turn read once the chats are in.
   One chat is in the profile, because the fallback timer only asks while there is a chat to mark. */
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
/* No `turnEvents`: this is a host from before the event. */
globalThis.__activeAnswer = { turns: [{ chatId: 'chat-late', sessionId: 'sess-1', requestId: 'req-1' }] };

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

const until = async (check, what, tries = 400) => {
  for (let i = 0; i < tries; i++) { if (check()) return; await new Promise(r => setTimeout(r, 10)); }
  assert.fail('timed out waiting for ' + what);
};

test('a host that sends no turn event is asked again on a slow timer, and the asking stops once it says it sends it', async () => {
  store.bootOnce();
  // The page starts this watch on its first render (startActiveChatsWatch in App.tsx): it owns the fallback timer.
  const stopWatch = store.startActiveChatsWatch();
  await until(() => typeof globalThis.__handler === 'function', 'the store to subscribe to the event stream');
  await until(() => globalThis.__activeReads >= 1, 'the one read of the list at start-up');
  assert.equal(globalThis.__activeReads, 1, 'start-up asks once, even with no event to wait for');
  assert.deepEqual(store.liveChatIds(), ['chat-late'], 'and the answer marks the chat the host is answering');

  // No flag in the answer: the only way to see a turn start is to ask again, so a tick has to come.
  const before = globalThis.__activeReads;
  await until(() => globalThis.__activeReads > before, 'the fallback read', 1500);
  assert.ok(globalThis.__activeReads - before <= 2, 'one ask per tick, not a burst: ' + globalThis.__activeReads);
  assert.deepEqual(store.liveChatIds(), ['chat-late'], 'the mark survives the second answer');
  assert.equal(store.getState().liveChats, 1);

  // From now on the host says it sends the event. The next answer carries the flag, and the timer must go quiet.
  globalThis.__activeAnswer = { turns: [{ chatId: 'chat-late', sessionId: 'sess-1', requestId: 'req-1' }], turnEvents: true };
  await until(() => globalThis.__activeReads > before + 1, 'the read that learns the flag', 1500);
  const settled = globalThis.__activeReads;
  await new Promise(r => setTimeout(r, 6500));
  assert.equal(globalThis.__activeReads, settled, 'a host that sends the event is not asked on a timer');

  // The frames own the mark again: no read, and the end clears it.
  globalThis.__handler({ event: 'turn', data: { chatId: 'chat-late', state: 'ended' } });
  assert.deepEqual(store.liveChatIds(), [], 'the ended frame clears the chat');
  assert.equal(globalThis.__activeReads, settled, 'and the frame needed no read');
  stopWatch();
});
