// The Live pane cannot read its own frame: the frame is opaque. These tests cover
// the two halves of the answer — the address and state the pane builds and checks,
// and the bridge inside the page that reports them — because a silent mismatch
// between them loses the person's typing on every rewrite.
import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const built = await build({
  stdin: {
    contents: "export * from './src/lib/live-frame';\nexport { SANDBOX_BRIDGE } from './shared/sandbox-bridge.mjs';",
    resolveDir: root,
  },
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const { previewAddress, projectPath, sameDocument, liveState, isLivePlace, isLiveAnswer, LIVE_LIMIT, SANDBOX_BRIDGE } =
  await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);

test('a preview address lives at the project origin and encodes every segment', () => {
  assert.equal(previewAddress('http://127.0.0.1:8793', 'site/index.html', 12.6), 'http://127.0.0.1:8793/site/index.html?v=13');
  assert.equal(previewAddress('http://127.0.0.1:8793/', '/nested/a b.html', 0), 'http://127.0.0.1:8793/nested/a%20b.html?v=0');
  assert.equal(previewAddress('http://127.0.0.1:8793', 'a\\b.html', 1), 'http://127.0.0.1:8793/a/b.html?v=1', 'a Windows path still names a file');
});

test('the project path reads back from the address the frame is really on', () => {
  assert.equal(projectPath('http://127.0.0.1:8793/site/a%20b.html?v=13'), 'site/a b.html', 'the origin is not part of the project');
  assert.equal(projectPath('/site/?v=1'), 'site/index.html', 'a folder is served as its index');
  assert.equal(projectPath('/docs/page.html#top'), 'docs/page.html');
  assert.equal(projectPath('index.html'), 'index.html');
  assert.equal(projectPath('/api/preview/ws_a/site/x.html?v=1'), 'site/x.html', 'an address saved before the change still reads');
  assert.equal(projectPath(''), null);
  assert.equal(projectPath(null), null);
  assert.equal(projectPath(42), null);
});

test('two addresses name the same document only when they are the same file', () => {
  assert.equal(sameDocument('site/index.html', 'site/index.html'), true);
  assert.equal(sameDocument('/site/index.html', 'site/index.html'), true);
  assert.equal(sameDocument('site/index.html', 'site/about.html'), false);
  assert.equal(sameDocument('', 'site/index.html'), false);
});

test('a captured state is checked, bounded and never trusted as it arrives', () => {
  const good = liveState({
    path: 'http://127.0.0.1:8793/site/index.html?v=2',
    scrollX: 4.4,
    scrollY: 240,
    fields: [{ key: 'a', tag: 'input', id: 'a', name: '', type: 'text', value: 'hola' }],
  });
  assert.equal(good.scrollY, 240);
  assert.equal(good.fields[0].value, 'hola');
  assert.equal(liveState({ path: 'http://127.0.0.1:8793/x.html', scrollX: -5, scrollY: 'far' }).scrollY, 0, 'a negative or worded scroll is zero');
  assert.equal(liveState({ path: '' }), null, 'an address with no path names no document');
  assert.equal(liveState({}), null);
  assert.equal(liveState(null), null);
  assert.equal(liveState({ path: '/x.html', fields: 'nope' }).fields.length, 0);
  const many = Array.from({ length: LIVE_LIMIT + 50 }, () => ({ tag: 'input', value: '' }));
  assert.equal(liveState({ path: '/x.html', fields: many }).fields.length, LIVE_LIMIT);
  assert.equal(liveState({ path: '/x.html', fields: [{ tag: 'input', value: 7 }] }).fields[0].value, '', 'a value that is not text is empty');
});

test('only the frame that was asked, and only for the question in flight, answers', () => {
  assert.equal(isLivePlace({ source: 'nostroma-sandbox', kind: 'place', path: '/api/preview/ws/a.html' }), true);
  assert.equal(isLivePlace({ source: 'nostroma-sandbox', kind: 'place', path: 3 }), false);
  assert.equal(isLivePlace({ source: 'other', kind: 'place', path: '/x' }), false);
  assert.equal(isLiveAnswer({ source: 'nostroma-sandbox', kind: 'state', token: 7 }, 7), true);
  assert.equal(isLiveAnswer({ source: 'nostroma-sandbox', kind: 'state', token: 7 }, 8), false, 'a late answer to an older question is ignored');
  assert.equal(isLiveAnswer({ source: 'nostroma-sandbox', kind: 'state' }, 7), false);
});

/* jsdom delivers postMessage as a task, so a loaded runner can take longer than
   a fixed short sleep. Wait for the message or the effect, with a bound. */
async function waitFor(check, what) {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await new Promise((done) => setTimeout(done, 5));
  }
  throw new Error(`never happened: ${what}`);
}

/* The bridge inside the page: it says where it is, and hands back the scroll and
   the fields when asked, then puts them back. jsdom runs it the way a browser
   would, with `parent` being the window it posts to. */
async function bridgePage(html) {
  const jsdom = await import('jsdom');
  const { JSDOM } = jsdom.default ?? jsdom;
  const dom = new JSDOM(html, { url: 'http://127.0.0.1:8793/site/index.html?v=1', runScripts: 'outside-only' });
  const w = dom.window;
  const posted = [];
  w.addEventListener('message', (event) => posted.push(event.data));
  const scrolled = [];
  w.scrollTo = (x, y) => { scrolled.push([x, y]); };
  w.eval(SANDBOX_BRIDGE);
  await waitFor(() => posted.some((message) => message?.kind === 'place'), 'the place message');
  return { w, posted, scrolled };
}

test('the bridge says which document it is, before any question is asked', async () => {
  const { posted } = await bridgePage('<!doctype html><html><body></body></html>');
  const place = posted.find((message) => message?.kind === 'place');
  assert.ok(place, 'the pane could not otherwise know a link had moved the frame');
  assert.equal(place.path, '/site/index.html?v=1', 'the origin is not in the path the pane reads');
});

test('the bridge hands back the scroll and every field, typed or ticked', async () => {
  const page = '<!doctype html><html><body>'
    + '<input id="name" value="">'
    + '<textarea name="notes">already here</textarea>'
    + '<input type="checkbox" id="agree">'
    + '<select id="size"><option value="s">S</option><option value="l">L</option></select>'
    + '</body></html>';
  const { w, posted } = await bridgePage(page);
  w.document.getElementById('name').value = 'Ada';
  w.document.getElementById('agree').checked = true;
  w.document.getElementById('size').value = 'l';
  Object.defineProperty(w, 'scrollY', { value: 320, configurable: true });
  w.postMessage({ source: 'nostroma-live', ask: 'capture', token: 4 }, '*');
  await waitFor(() => posted.some((message) => message?.kind === 'state' && message.token === 4), 'the bridge answer');
  const answer = posted.find((message) => message?.kind === 'state' && message.token === 4);
  assert.ok(answer, 'the pane asked for the state and got nothing');
  assert.equal(answer.state.scrollY, 320);
  const byId = Object.fromEntries(answer.state.fields.map((field) => [field.id || field.name, field]));
  assert.equal(byId.name.value, 'Ada');
  assert.equal(byId.notes.value, 'already here');
  assert.equal(byId.agree.checked, true);
  assert.equal(byId.size.value, 'l');
});

test('the bridge puts the state back by id, by name, and only then by place', async () => {
  const page = '<!doctype html><html><body>'
    + '<input id="name" value="">'
    + '<textarea name="notes"></textarea>'
    + '<input type="checkbox" id="agree">'
    + '</body></html>';
  const { w, scrolled } = await bridgePage(page);
  w.postMessage({
    source: 'nostroma-live',
    ask: 'restore',
    state: {
      path: '/site/index.html?v=1',
      scrollX: 0,
      scrollY: 200,
      fields: [
        { key: 'n', tag: 'input', id: 'name', name: '', type: 'text', value: 'Ada' },
        { key: 't', tag: 'textarea', id: '', name: 'notes', type: 'textarea', value: 'written before the rewrite' },
        { key: 'c', tag: 'input', id: 'agree', name: '', type: 'checkbox', value: '', checked: true },
      ],
    },
  }, '*');
  await waitFor(() => w.document.getElementById('name').value === 'Ada', 'the restored fields');
  assert.equal(w.document.getElementById('name').value, 'Ada');
  assert.equal(w.document.querySelector('textarea').value, 'written before the rewrite');
  assert.equal(w.document.getElementById('agree').checked, true);
  assert.deepEqual(scrolled.at(-1), [0, 200]);
});
