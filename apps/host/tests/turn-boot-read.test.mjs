/**
 * Start-up reads `/api/chat/active` once, and that one answer is what marks the chats the host is answering. Two readers
 * used to ask: the list every view draws from and the one that takes a running turn over again. The mark must survive the
 * boot, so a chat the host reports as running is marked with no frame and no second read.
 *
 * The store is bundled for real (esbuild), with the client module replaced by a stand-in that counts the reads. No browser
 * and no Harness: this is about the store asking once.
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
/* The chat list is read through `fetch`, not through the client: the boot only reaches the turn read once the chats are in. */
globalThis.fetch = async (url) => {
  const path = String(url).replace(/^https?:\/\/[^/]+/, '');
  if (path === '/api/chats') return new Response(JSON.stringify({ v: 1, chats: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  return new Response(JSON.stringify({ error: 'offline' }), { status: 503 });
};
globalThis.__activeReads = 0;
globalThis.__activePaths = [];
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
          if (path === '/api/chat/active') {
            globalThis.__activeReads++;
            globalThis.__activePaths.push(path);
            // The host says it sends the event, so nothing here falls back to a timer.
            return { turns: [{ chatId: 'chat-boot', sessionId: 'sess-1', requestId: 'req-1', startedAt: 1_700_000_000_000 }], turnEvents: true };
          }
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

test('start-up reads /api/chat/active once, and that answer marks the chat the host is answering', async () => {
  store.bootOnce();
  // The page starts this watch on its first render (startActiveChatsWatch in App.tsx), so a test about timers starts it too.
  store.startActiveChatsWatch();
  await until(() => typeof globalThis.__handler === 'function', 'the store to subscribe to the event stream');
  await until(() => globalThis.__activeReads >= 1, 'the one read of the list at start-up');

  assert.equal(globalThis.__activeReads, 1, 'the page asked the host once, not once per reader');
  assert.deepEqual(globalThis.__activePaths, ['/api/chat/active'], 'and nothing else asked for it');
  assert.deepEqual(store.liveChatIds(), ['chat-boot'], 'the chat the host reported as running is marked');
  assert.equal(store.getState().liveChats, 1, 'the count the rail, the board and the start screen read follows');
  // A window that opened in the middle of the turn reads when it was born, and can say how long it has been running.
  assert.equal(store.turnStartedAt('chat-boot'), 1_700_000_000_000, 'the record carries the turn\'s own start time');

  // Nothing asked again while the page sits there: no timer, and no second reader that lost the boot answer. The wait is
  // longer than the fallback's own tick, or a host with no flag would look the same as one that sends the event.
  await new Promise(r => setTimeout(r, store.FALLBACK_ACTIVE_POLL_MS + 1500));
  assert.equal(globalThis.__activeReads, 1, 'no read follows the boot');

  // The stream still owns the mark from here: the end clears what the boot read set.
  globalThis.__handler({ event: 'turn', data: { chatId: 'chat-boot', state: 'ended' } });
  assert.deepEqual(store.liveChatIds(), [], 'the ended frame clears the chat the boot read marked');
  assert.equal(store.turnStartedAt('chat-boot'), null, 'and its start time goes with it');
  assert.equal(globalThis.__activeReads, 1, 'and the frame needed no read');
});
