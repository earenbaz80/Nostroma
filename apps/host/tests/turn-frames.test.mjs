/**
 * The page side of the `turn` event: one frame through the store's own stream handler, and the chat is marked while the turn
 * runs and cleared when it ends. Nothing asks the host for that list: the frames carry it, so the count of
 * `/api/chat/active` reads must not move.
 *
 * The store is bundled for real (esbuild), with the client module replaced by a stand-in that hands the test its event
 * handler. No browser and no Harness: this is about the store's own bookkeeping.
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
          // The host says it sends the event, so the page must not fall back to asking on a timer.
          if (path === '/api/chat/active') { globalThis.__activeReads++; return { turns: [], turnEvents: true }; }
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

test('a turn frame marks the chat while it runs and clears it when it ends, and the host is not asked', async () => {
  store.bootOnce();
  // The page starts this watch on its first render (startActiveChatsWatch in App.tsx), so a test about timers starts it too.
  store.startActiveChatsWatch();
  await until(() => typeof globalThis.__handler === 'function', 'the store to subscribe to the event stream');
  const handler = globalThis.__handler;

  // Whatever the boot needed is done with; from here on the frames are the only source.
  const readsAtStart = globalThis.__activeReads;
  assert.deepEqual(store.liveChatIds(), [], 'nothing is marked before a turn exists');

  handler({ event: 'turn', data: { chatId: 'chat-turn', state: 'running', startedAt: 1_700_000_000_000 } });
  assert.deepEqual(store.liveChatIds(), ['chat-turn'], 'the chat is marked when the turn starts');
  assert.equal(store.getState().liveChats, 1, 'the count the views read follows');
  assert.equal(store.turnStartedAt('chat-turn'), 1_700_000_000_000, 'the frame says when the turn was born, so any window can say how long it has run');

  handler({ event: 'turn', data: { chatId: 'chat-turn', state: 'ended' } });
  assert.deepEqual(store.liveChatIds(), [], 'the chat is cleared when the turn ends');
  assert.equal(store.turnStartedAt('chat-turn'), null, 'and the time goes with the mark');
  assert.equal(store.getState().liveChats, 0, 'and the count is back to zero');

  // A repeated end and a frame with no chat are ignored, not turned into a marked chat.
  handler({ event: 'turn', data: { chatId: 'chat-turn', state: 'ended' } });
  handler({ event: 'turn', data: { state: 'running' } });
  assert.deepEqual(store.liveChatIds(), [], 'a repeated end and a nameless frame mark nothing');

  // Two chats answering at once, each cleared by its own frame, is how many the count has to say.
  handler({ event: 'turn', data: { chatId: 'chat-a', state: 'running' } });
  handler({ event: 'turn', data: { chatId: 'chat-b', state: 'running' } });
  assert.deepEqual(store.liveChatIds().sort(), ['chat-a', 'chat-b']);
  assert.equal(store.getState().liveChats, 2);
  handler({ event: 'turn', data: { chatId: 'chat-a', state: 'ended' } });
  assert.deepEqual(store.liveChatIds(), ['chat-b']);

  // Nothing above asked the host, and nothing asks later on a timer: the wait is longer than the fallback's own tick, or
  // a host with no flag would look the same as one that sends the event.
  assert.equal(globalThis.__activeReads, readsAtStart, 'no /api/chat/active read after the frames');
  await new Promise(r => setTimeout(r, store.FALLBACK_ACTIVE_POLL_MS + 1500));
  assert.equal(globalThis.__activeReads, readsAtStart, 'no timer asks the host while nothing happens');
});
