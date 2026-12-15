/**
 * The 5 s fallback against a host that sends no `turn` event, with no chats in the profile: the timer asks nothing, because
 * there is nothing to mark. Start-up still reads once; the timer is the part that stays quiet.
 *
 * The store is bundled for real (esbuild), with the client module replaced by a stand-in that counts the reads.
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
/* An empty profile: the host has no chats, so there is nothing for the timer to mark. */
globalThis.fetch = async (url) => {
  const path = String(url).replace(/^https?:\/\/[^/]+/, '');
  if (path === '/api/chats') return new Response(JSON.stringify({ v: 1, chats: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  return new Response(JSON.stringify({ error: 'offline' }), { status: 503 });
};
globalThis.__activeReads = 0;
globalThis.__handler = null;
/* No `turnEvents`: this is a host from before the event, the one the timer exists for. */
globalThis.__activeAnswer = { turns: [] };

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

test('a host that sends no turn event is not asked on the timer when the profile has no chats', async () => {
  store.bootOnce();
  const stopWatch = store.startActiveChatsWatch();
  await until(() => typeof globalThis.__handler === 'function', 'the store to subscribe to the event stream');
  await until(() => globalThis.__activeReads >= 1, 'the one read of the list at start-up');
  assert.equal(globalThis.__activeReads, 1, 'start-up asks once');
  assert.deepEqual(store.getState().sessions, [], 'and the profile is empty, which is what this test is about');

  // Two ticks' worth of waiting: not one ask.
  await new Promise(r => setTimeout(r, store.FALLBACK_ACTIVE_POLL_MS * 2 + 500));
  assert.equal(globalThis.__activeReads, 1, 'the timer asks nothing with no chats to mark');
  assert.deepEqual(store.liveChatIds(), [], 'and nothing is marked');

  stopWatch();
});
