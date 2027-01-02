// Nono's web lookup proposal: an unknown error, a newer version or a docs
// question may earn one offer, and the query it names is public words only.
// Nothing is searched here: the offer writes /research into the box and the
// person sends it, and the local log says what was proposed and taken.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const source = (name) => readFileSync(resolve(root, name), 'utf8').replace(/\r\n/g, '\n');
const bundled = await build({
  stdin: { contents: "export * from './src/lib/nono-web';", resolveDir: root },
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const web = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const { sanitizeWebQuery, proposeWebLookup, isNewerVersion, readWebLog, addWebLog, markWebLogUsed, clearWebLog, WEB_LOG_KEY, WEB_LOG_MAX } = web;

test('the query keeps public words and drops code, paths, addresses and private names', () => {
  const dirty = [
    'Fix `const token = user.secretToken;` in src/app/UserService.ts line 42.',
    '```js\nconst apiKey = "sk-123";\n```',
    'See https://internal.example/api?key=abc or mail ana.gomez@corp.example.',
    'Commit 9f3a2c1d7e touched getUser_by_id and threw TypeError in v1.2.3.',
  ].join('\n');
  const clean = sanitizeWebQuery(dirty);
  const words = clean.split(' ');
  for (const secret of ['user', 'secrettoken', 'secret', 'src', 'userservice', 'ts', 'apikey', 'sk-123', 'internal', 'corp', 'ana', 'getuser_by_id', '9f3a2c1d7e', '42', 'abc'])
    assert.ok(!words.includes(secret), `"${secret}" never reaches the query (${clean})`);
  assert.ok(!/[/\\@:=<>()[\]{}"'`]/.test(clean), `no path, address or quoted piece survives (${clean})`);
  assert.ok(words.includes('typeerror'), 'a standard error name is a public word and stays');
  assert.ok(words.includes('v1.2.3'), 'a version number stays');
  assert.equal(sanitizeWebQuery('error en `secretToken`'), '', 'a message with only private names leaves no query');
  assert.equal(sanitizeWebQuery('`"quoted secret"` y "otra cosa"'), '', 'quoted words are never trusted into a query');
  assert.ok(sanitizeWebQuery(Array.from({ length: 40 }, (_, i) => `word${String.fromCharCode(97 + (i % 26))}`).join(' ')).split(' ').length <= 10, 'the query is capped in words');
  assert.ok(sanitizeWebQuery(' '.repeat(20) + 'palabra '.repeat(60)).length <= 100, 'and in characters');
});

test('an unknown error earns a lookup from the failure, or from the message that names one', () => {
  const fromFailure = proposeWebLookup({ failure: 'TypeError: Cannot read properties of undefined in /home/ana/app/src/user.ts (getUserById)' });
  assert.equal(fromFailure.kind, 'error');
  assert.match(fromFailure.query, /^typeerror /);
  assert.match(fromFailure.query, / error$/);
  assert.doesNotMatch(fromFailure.query, /home|ana|user\.ts|getUserById|pages/);
  assert.deepEqual(proposeWebLookup({ text: 'Tengo un error: EACCES permission denied' }), { kind: 'error', query: 'eacces permission denied error' });
  assert.equal(proposeWebLookup({ text: 'error en `secretToken`' }), null, 'no public word, no offer');
  assert.equal(proposeWebLookup({ text: 'Hola, ¿qué tal?' }), null, 'a plain greeting asks nothing of the web');
  const failureFirst = proposeWebLookup({ text: '¿Cómo uso la API?', failure: 'Out of memory' });
  assert.deepEqual(failureFirst, { kind: 'error', query: 'memory error' }, 'the concrete failure wins over the question');
});

test('a newer version is a lookup with its release notes, and old versions are not', () => {
  assert.equal(isNewerVersion('0.2.18', '0.2.17'), true);
  assert.equal(isNewerVersion('0.2.17', '0.2.17'), false);
  assert.equal(isNewerVersion('0.2.16', '0.2.17'), false);
  assert.equal(isNewerVersion('1.0', '0.2.17'), true);
  assert.equal(isNewerVersion('0.2.18', 'dev'), false, 'a source checkout has no version to compare');
  assert.equal(isNewerVersion('0.2.18', ''), false);
  const newer = proposeWebLookup({ text: '¿Hay una versión nueva de Nostroma 0.2.18?', version: '0.2.17' });
  assert.deepEqual(newer, { kind: 'version', query: 'nostroma 0.2.18 release notes' });
  const asked = proposeWebLookup({ text: 'Node 22.5 is a new version', version: '0.2.17' });
  assert.equal(asked.kind, 'version');
  assert.match(asked.query, /^node 22\.5 release notes$/);
  const old = proposeWebLookup({ text: 'Uso la versión 0.2.17', version: '0.2.17' });
  assert.equal(old.kind, 'version');
  assert.equal(old.query, '0.2.17 release notes');
});

test('a how-to or documentation question earns a docs lookup with its topic words', () => {
  const docs = proposeWebLookup({ text: '¿Cómo uso la API de compresión? ¿Dónde está la documentación?' });
  assert.equal(docs.kind, 'docs');
  assert.match(docs.query, /compresion|api/);
  assert.match(docs.query, / documentation$/);
  assert.doesNotMatch(docs.query, /como|esta|documentacion|\?/);
  assert.equal(proposeWebLookup({ text: 'explain how to do it' }), null, 'no topic word, no query');
});

test('the local log records a proposal once, marks it sent and can be cleared', () => {
  const map = new Map();
  const store = { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => { map.set(key, String(value)); }, removeItem: (key) => { map.delete(key); } };
  assert.equal(WEB_LOG_KEY, 'nostroma.nono.weblog.v1');
  assert.deepEqual(readWebLog(store), [], 'nothing yet');
  addWebLog({ kind: 'error', query: 'out of memory error', at: 1000 }, store);
  addWebLog({ kind: 'error', query: 'out of memory error', at: 2000 }, store);
  addWebLog({ kind: 'docs', query: 'api documentation', at: 3000 }, store);
  const log = readWebLog(store);
  assert.deepEqual(log, [
    { at: 1000, kind: 'error', query: 'out of memory error', used: false },
    { at: 3000, kind: 'docs', query: 'api documentation', used: false },
  ], 'the same proposal is written once');
  markWebLogUsed('out of memory error', store);
  assert.equal(readWebLog(store)[0].used, true, 'taking the offer is remembered');
  assert.equal(readWebLog(store)[1].used, false);
  clearWebLog(store);
  assert.deepEqual(readWebLog(store), [], 'Clear forgets every lookup');
  map.set(WEB_LOG_KEY, JSON.stringify([{ junk: true }, { at: 5, kind: 'other', query: 'x' }, { at: 'soon', kind: 'docs', query: 'x' }, { at: 7, kind: 'docs', query: 'api documentation', used: true }]));
  assert.deepEqual(readWebLog(store), [{ at: 7, kind: 'docs', query: 'api documentation', used: true }], 'a hand-edited blob keeps only real entries');
  map.set(WEB_LOG_KEY, '{not json');
  assert.deepEqual(readWebLog(store), []);
  assert.deepEqual(readWebLog(null), [], 'no browser storage, no log, no crash');
  const many = Array.from({ length: WEB_LOG_MAX + 5 }, (_, i) => ({ kind: 'docs', query: `tema${i} documentation`, at: i }));
  map.set(WEB_LOG_KEY, JSON.stringify(many));
  assert.equal(readWebLog(store).length, WEB_LOG_MAX, 'the log is capped');
  assert.equal(readWebLog(store).at(-1).query, `tema${WEB_LOG_MAX + 4} documentation`, 'and keeps the newest');
});

test('Nono offers the lookup only with the switch on, and only the person sends it', () => {
  const nono = source('src/components/Nono.tsx');
  const chat = source('src/screens/Chat.tsx');
  const settings = source('src/components/NonoSettings.tsx');
  const prefs = source('src/lib/nono-prefs.ts');
  assert.match(prefs, /webLookup: false/, 'the switch is off in the defaults: opt-in');
  assert.match(nono, /!screen && !silent && prefs\.webLookup && !streaming\s*\? proposeWebLookup\(\{ text: lastUserText, failure: problem \? failure : '', version: runningVersion \}\)/, 'the offer is drawn only with the switch on, outside silence and streaming');
  assert.match(nono, /if \(state\.lookup\) return \{ id: 'lookup', action: 'websearch', detail: state\.lookup\.query \};/, 'the cue carries the exact query');
  assert.match(nono, /if \(which\.id === 'lookup' && which\.detail\) addWebLog\(\{ kind: signals\.current\.lookup\?\.kind \?\? 'error', query: which\.detail \}\);/, 'showing the offer writes it in the local log');
  assert.match(nono, /if \(shown\.kind === 'cue' && shown\.cueId === 'lookup'\) markWebLogUsed\(shown\.detail \?\? ''\);\s*setSpeech\(\{ \.\.\.shown, sentReady: true \}\);/, 'taking the offer marks it sent and waits for Send it');
  assert.match(nono, /\(shown\.kind === 'tip' \|\| shown\.kind === 'cue'\) && shown\.sentReady/, 'the cue keeps Send it like the command tips');
  assert.match(nono, /for \(const key of \[SHIFT_KEY, SHIFT_CORNER_KEY, TIPS_KEY, SAID_KEY, SNOOZED_KEY, WEB_LOG_KEY, MEMORY_KEY, ADVISORY_CACHE_KEY, LEDGER_KEY\]\) localStorage\.removeItem\(key\);/, 'Reset Nono forgets the lookup log');
  assert.match(chat, /else if \(action === 'websearch' && detail\) \{\s*\/\/ Nono's web lookup offer[\s\S]*?updateDraft\(`\/research \$\{detail\}`\);\s*requestAnimationFrame\(\(\) => textarea\.current\?\.focus\(\)\);/, 'the button writes /research with the public query into the box and focuses it');
  const branch = chat.slice(chat.indexOf("else if (action === 'websearch'"), chat.indexOf("else if (action === 'send')"));
  assert.ok(branch.length && !/sendMessage\(|nono-send|dispatchEvent/.test(branch), 'nothing is sent from that branch');
  assert.match(settings, /aria-checked=\{prefs\.webLookup\} aria-label=\{tr\('Look things up on the web'\)\}/, 'the settings carry the switch');
  assert.match(settings, /clearWebLog\(\); setLog\(\[\]\);\s*\}\}>\{tr\('Clear'\)\}/, 'the log has a Clear button');
});
