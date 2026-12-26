// The palette's Recent group (plan 11, item 3): the screens the person opened, newest first, shown at the top only
// while nothing is typed. The history is this window's, kept in memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

// a Windows checkout with core.autocrlf (GitHub's runners) has CRLF line ends: the source checks below match LF
const src = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
// Bundled, not transformed: the module imports react, and a data: URL resolves no bare specifier.
const load = async name => {
  const built = await build({ stdin: { contents: `export * from './src/${name}';`, resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm', platform: 'node' });
  return import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);
};

test('the history is newest first, has no repeats, and stops at five screens', async () => {
  const { pushRecent, RECENTS_MAX } = await load('lib/palette-recents.ts');
  assert.equal(RECENTS_MAX, 5);
  assert.deepEqual(pushRecent([], 'monitor'), ['monitor']);
  assert.deepEqual(pushRecent(['monitor'], 'models'), ['models', 'monitor']);
  assert.deepEqual(pushRecent(['monitor', 'models'], 'monitor'), ['monitor', 'models'], 'opening a screen again moves it, not copies it');
  let list = [];
  for (const route of ['chat', 'monitor', 'models', 'tasks', 'skills', 'settings']) list = pushRecent(list, route);
  assert.deepEqual(list, ['settings', 'skills', 'tasks', 'models', 'monitor']);
});

test('a history that does not change keeps its identity, so the palette is not redrawn for nothing', async () => {
  const { pushRecent } = await load('lib/palette-recents.ts');
  const list = ['monitor', 'models'];
  assert.equal(pushRecent(list, 'monitor'), list);
  assert.equal(pushRecent(list, ''), list);
});

test('opening a screen records it, and the palette shows the group at the top only while the query is empty', () => {
  const store = src('lib/store.ts');
  assert.match(store, /export function go\(route: Route, param\?: string\) \{\n {2}noteRecent\(route\);/);
  assert.match(store, /import \{ noteRecent \} from '\.\/palette-recents';/);
  const page = src('app/CommandPalette.tsx');
  assert.match(page, /import \{ useRecents \} from '\.\.\/lib\/palette-recents';/);
  assert.match(page, /const recents = useRecents\(\);/);
  assert.match(page, /\{ \.\.\.c, group: 'Recent' as const \}/);
  assert.match(page, /const pool = !query\.trim\(\) \? \[\.\.\.new Map\(\[\.\.\.recentCommands, /, 'Recent comes first, and only with no query');
  assert.match(page, /group: 'Recent' \| 'Go to'/);
});

test('the group label exists in every language, translated', () => {
  const read = language => JSON.parse(readFileSync(new URL(`../src/locales/${language}.json`, import.meta.url), 'utf8'));
  for (const language of ['en', 'zh', 'ja', 'de', 'es', 'ru', 'pt', 'ko', 'fr']) {
    const label = read(language).s9272;
    assert.equal(typeof label, 'string', language);
    assert.ok(label.trim(), `${language} is empty`);
    if (language === 'en') assert.equal(label, 'Recent');
    else assert.notEqual(label, 'Recent', `${language} is still English`);
  }
});
