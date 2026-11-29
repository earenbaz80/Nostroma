// The dock opens itself when a page appears in the project, and only then: not for
// a page that was already there when the app started, not twice for the same
// page, and not for a rewrite — an editor that saves by renaming takes the file
// away for a moment, so a page that comes back is not a new one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const src = f => fileURLToPath(new URL(`../src/${f}`, import.meta.url));
const storage = new Map();
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) };

const built = await build({ entryPoints: [src('lib/live-open.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' });
const { firstLook, followsProject, watchPage, LIVE_KEY } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);

test('a page that was already in the project when the app started does not open the dock', () => {
  const first = watchPage(firstLook, 'index.html');
  assert.equal(first.open, false, 'the first look only records what is there');
  assert.equal(first.watch.looked, true);
  const again = watchPage(first.watch, 'index.html');
  assert.equal(again.open, false, 'and the look after it, on the same page, opens nothing');
});

test('a page that appears after an empty project opens the dock, once', () => {
  const empty = watchPage(firstLook, null);
  assert.equal(empty.open, false);
  const appeared = watchPage(empty.watch, 'index.html');
  assert.equal(appeared.open, true);
  assert.deepEqual(appeared.watch.seen, ['index.html']);
  assert.equal(watchPage(appeared.watch, 'index.html').open, false, 'the same page never opens it again');
});

test('rewriting the page does not open the dock again', () => {
  const watch = { looked: true, seen: ['index.html'] };
  assert.equal(watchPage(watch, 'index.html').open, false, 'the stamp changes, the address does not');
  /* An editor that saves by renaming makes the page vanish for a beat. */
  const vanished = watchPage(watch, null);
  assert.equal(vanished.open, false);
  assert.equal(watchPage(vanished.watch, 'index.html').open, false, 'coming back after a rename is not a new page');
});

test('a different page is news again', () => {
  const watch = { looked: true, seen: ['index.html'] };
  const other = watchPage(watch, 'other.html');
  assert.equal(other.open, true);
  assert.deepEqual(other.watch.seen, ['index.html', 'other.html']);
});

test('the project is followed unless the switch was turned off', () => {
  storage.clear();
  assert.equal(followsProject(), true, 'nothing saved: following');
  storage.set(LIVE_KEY, JSON.stringify({ split: 43, follow: true }));
  assert.equal(followsProject(), true);
  storage.set(LIVE_KEY, JSON.stringify({ follow: false }));
  assert.equal(followsProject(), false, 'turning it off keeps the dock shut');
  storage.set(LIVE_KEY, 'not json');
  assert.equal(followsProject(), true, 'a broken preference falls back to following');
});

test('the dock opens on Live without taking the focus', async () => {
  const source = await readFile(src('components/Workbench.tsx'), 'utf8');
  const watcher = source.slice(source.indexOf('const look = async ()'), source.indexOf('if (!stopped) beat = window.setTimeout(look, 2500);'));
  assert.match(watcher, /setTab\('live'\);/);
  assert.match(watcher, /setOpen\(true\);/);
  assert.doesNotMatch(watcher, /\.focus\(/, 'nothing in this path takes the focus');
  assert.match(source, /if \(open \|\| hidden \|\| !followsProject\(\)\) return;/, 'closed dock, nothing hidden, following on');
  assert.match(source, /watchPage\(watched\.current, source\.path \?\? null\)/);
});
