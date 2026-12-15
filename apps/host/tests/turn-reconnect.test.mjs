/**
 * The page side of a stream reconnect: the frames missed while the stream was down are made up with one read of
 * `/api/chat/active`, and that read is the only one. The marks end up as the host's answer says, not as the frames left them.
 *
 * The store is bundled for real (esbuild), with the client module replaced by a stand-in that hands the test its event
 * handler and its connection-status callback. No browser and no Harness.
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
globalThis.__activeReads = 0;
globalThis.__activeAnswer = { turns: [], turnEvents: true };
globalThis.__handler = null;
globalThis.__status = null;

/* The chats read at start does not go through `api`: it goes through the chat transport's own `fetch`. An empty host answer
   lets the boot finish, which is what reaches its one read of the answering chats. */
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url) => {
  const path = String(url).replace(/^[a-z]+:\/\/[^/]+/i, '');
  if (path === '/api/chats') return json({ chats: [] });
  if (path === '/api/chats/import') return json({ imported: [], skipped: [], failed: [] });
  throw new Error('offline');
};

const mockClient = {
  name: 'mock-client',
  setup(b) {
    b.onResolve({ filter: /\/client$/ }, () => ({ path: 'mock-client', namespace: 'mock' }));
    b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ loader: 'js', contents: `
      export class ApiError extends Error { constructor(m, status, body) { super(m); this.status = status; this.body = body; } }
      const offline = async () => { throw new Error('offline'); };
      // Only what the boot and the reconnect read; everything else is this page being offline.
      const boot = {
        '/api/setup': { complete: true, dismissed: true, flowVersion: 2, step: 4 },
        '/api/models': { variants: [], loaded: null },
        '/api/serving': { status: 'idle', requests: [] },
        '/api/workspaces': { workspaces: [] },
      };
      export const api = {
        get: async (path) => {
          // The host says it sends the event, so the page must not fall back to asking on a timer. The answer is the
          // test's, so a read can say what the frames missed.
          if (path === '/api/chat/active') { globalThis.__activeReads++; return globalThis.__activeAnswer; }
          if (boot[path]) return boot[path];
          throw new Error('offline');
        },
        post: offline, put: offline, patch: offline, del: offline, delete: offline,
      };
      export function onEvent(handler, onStatus) { globalThis.__handler = handler; globalThis.__status = onStatus; return () => { globalThis.__handler = null; globalThis.__status = null; }; }
      export async function streamPost() { throw new Error('offline'); }` }));
  },
};

const result = await build({
  entryPoints: [here('../src/lib/store.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
  alias: { react: here('./helpers/react-stub.mjs') }, loader: { '.json': 'json' }, plugins: [mockClient],
});
const store = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);

const until = async (check, what) => {
  for (let i = 0; i < 600; i++) { if (check()) return; await new Promise(r => setTimeout(r, 10)); }
  assert.fail('timed out waiting for ' + what);
};

test('the first connection reads nothing, a reconnected stream reads /api/chat/active once, and the marks follow that answer', async () => {
  store.bootOnce();
  store.startActiveChatsWatch();
  await until(() => typeof globalThis.__handler === 'function', 'the store to subscribe to the event stream');
  await until(() => typeof globalThis.__status === 'function', 'the store to keep the connection status');
  const handler = globalThis.__handler;
  const status = globalThis.__status;

  // The stream opens for the first time. Start-up has its own single read (turn-boot-read), so this one must add nothing:
  // nothing was missed before it.
  await until(() => globalThis.__activeReads === 1, 'the start-up read of the answering chats');
  status('live');
  await new Promise(r => setTimeout(r, 300));
  assert.equal(globalThis.__activeReads, 1, 'the first connection asks nothing on top of start-up');
  assert.equal(store.getState().connection, 'live', 'and the page says it is connected');

  // A turn is marked from its frame, then the stream drops: the end of that turn never arrives.
  handler({ event: 'turn', data: { chatId: 'chat-gone', state: 'running' } });
  assert.deepEqual(store.liveChatIds(), ['chat-gone'], 'the frame marked the chat');
  const readsAtBoot = globalThis.__activeReads;
  assert.equal(readsAtBoot, 1, 'start-up read once, and the frames did not ask');

  // The host, meanwhile, runs another chat: that is what the read after the reconnect has to say.
  globalThis.__activeAnswer = { turns: [{ chatId: 'chat-now', sessionId: 's-now', requestId: 'r-now' }], turnEvents: true };
  status('offline');
  assert.equal(globalThis.__activeReads, readsAtBoot, 'the drop itself asks nothing');
  status('live');

  await until(() => store.liveChatIds().includes('chat-now'), 'the read after the reconnect to mark the running chat');
  // A little longer than the reads take: a second one, even a slow one, shows up here.
  await new Promise(r => setTimeout(r, 300));
  assert.equal(globalThis.__activeReads, readsAtBoot + 1, 'one read of /api/chat/active for the whole reconnect');
  assert.deepEqual(store.liveChatIds(), ['chat-now'], 'the marks are the host answer: the missed end cleared, the missed start marked');
  assert.equal(store.getState().liveChats, 1, 'the count the views read follows');
  assert.equal(store.getState().connection, 'live', 'and the page says it is connected again');

  // Nothing asks again on a timer or on a plain status: the host sends the event, so the fallback stays off.
  await new Promise(r => setTimeout(r, store.FALLBACK_ACTIVE_POLL_MS + 1500));
  assert.equal(globalThis.__activeReads, readsAtBoot + 1, 'no timer asks after the reconnect');
  status('live');
  await new Promise(r => setTimeout(r, 300));
  assert.equal(globalThis.__activeReads, readsAtBoot + 1, 'a live status with no drop before it reads nothing');

  // A second drop and return asks again, once each time: this is not a once-per-page read.
  globalThis.__activeAnswer = { turns: [], turnEvents: true };
  status('offline');
  status('live');
  await until(() => store.liveChatIds().length === 0, 'the second read to clear the marks');
  assert.equal(globalThis.__activeReads, readsAtBoot + 2, 'one more read for the second reconnect');
  assert.deepEqual(store.liveChatIds(), [], 'and no chat is left marked');
  assert.equal(store.getState().connection, 'live', 'the page is connected after the second return');
});
