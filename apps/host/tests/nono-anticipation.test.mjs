// Nono's anticipation: a context window about to fill, changed files with no
// check run since, a public security notice for a dependency and a wait left
// behind in another chat. Opt-in, local except the advisory lookup through the
// host, which sends a public package name and exact version and nothing else.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { advisoryRequest, parseAdvisories, queryAdvisory, OSV_QUERY_URL } from '../server/nono-advisory.mjs';

const root = resolve(import.meta.dirname, '..');
const source = (name) => readFileSync(resolve(root, name), 'utf8').replace(/\r\n/g, '\n');
const bundled = await build({
  stdin: { contents: "export * from './src/lib/nono-anticipation';", resolveDir: root },
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const antic = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const {
  contextPressure, dependencyVersions, readAdvisoryCache, checkAdvisories, advisoryKey, advisoryQuery, abandonedWait,
  ADVISORY_CACHE_KEY, ADVISORY_CACHE_MS, ADVISORY_MAX_DEPS, CONTEXT_WARN, ABANDONED_WAIT_MS,
} = antic;

const HOUR = 60 * 60 * 1000;
const makeStore = () => {
  const map = new Map();
  return { map, getItem: (key) => map.get(key) ?? null, setItem: (key, value) => { map.set(key, String(value)); } };
};
const ADVISORY = { id: 'GHSA-abcd-1234-efgh', summary: 'Prototype pollution', url: 'https://osv.dev/vulnerability/GHSA-abcd-1234-efgh' };

test('the context warns from 75% full and stays silent below it', () => {
  assert.equal(CONTEXT_WARN, 0.75);
  assert.equal(contextPressure(0, 1000), null);
  assert.equal(contextPressure(749, 1000), null);
  assert.equal(contextPressure(750, 1000), 75);
  assert.equal(contextPressure(900, 1000), 90);
  assert.equal(contextPressure(2000, 1000), 100, 'capped at 100');
  assert.equal(contextPressure(undefined, 1000), null);
  assert.equal(contextPressure(500, 0), null);
});

test('only public package names with a concrete version are asked', () => {
  const pkg = JSON.stringify({
    name: 'private-app',
    version: '1.0.0',
    dependencies: {
      lodash: '^4.17.20', '@scope/pkg': '~1.2.3', 'bad name': '1.0.0', linked: 'file:../x',
      ws: 'workspace:*', range: '>=1.0.0 <2', tag: 'latest', git: 'git+https://x', star: '*',
    },
    devDependencies: { lodash: '^4.17.20', vitest: '=2.1.0', UPPER: 'v3.0.0', notes: 'this is a private path /home/ana/app' },
  });
  const deps = dependencyVersions(pkg);
  assert.deepEqual(deps, [
    { name: 'lodash', version: '4.17.20' },
    { name: '@scope/pkg', version: '1.2.3' },
    { name: 'vitest', version: '2.1.0' },
    { name: 'upper', version: '3.0.0' },
  ]);
  assert.equal(dependencyVersions('{not json').length, 0);
  assert.equal(dependencyVersions(null).length, 0);
  const many = { dependencies: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`pkg${i}`, '1.0.0'])) };
  assert.equal(dependencyVersions(JSON.stringify(many)).length, ADVISORY_MAX_DEPS);
});

test('an advisory is cached for a day, told once per package and version, and failures are never shown', async () => {
  const store = makeStore();
  const now = 1_700_000_000_000;
  const calls = [];
  const first = await checkAdvisories({
    deps: [{ name: 'lodash', version: '4.17.20' }, { name: 'safe', version: '1.0.0' }],
    fetchAdvisory: async (name, version) => { calls.push(`${name}@${version}`); return name === 'lodash' ? [ADVISORY] : []; },
    now, store,
  });
  assert.deepEqual(calls, ['lodash@4.17.20', 'safe@1.0.0']);
  assert.equal(first.length, 1);
  assert.deepEqual(first[0].advisories, [ADVISORY]);
  assert.equal(advisoryKey(first[0]), 'lodash@4.17.20');
  assert.equal(advisoryQuery(first[0]), 'lodash 4.17.20 security advisory GHSA-abcd-1234-efgh');
  assert.ok(store.map.has(ADVISORY_CACHE_KEY), 'the answer is cached in this browser');

  calls.length = 0;
  const second = await checkAdvisories({
    deps: [{ name: 'lodash', version: '4.17.20' }],
    fetchAdvisory: async () => { calls.push('again'); return null; },
    now: now + HOUR, store,
  });
  assert.deepEqual(calls, [], 'the fresh cache answers without a request');
  assert.equal(second.length, 1);

  calls.length = 0;
  await checkAdvisories({
    deps: [{ name: 'lodash', version: '4.17.20' }],
    fetchAdvisory: async () => { calls.push('later'); return [ADVISORY]; },
    now: now + ADVISORY_CACHE_MS + 1, store,
  });
  assert.deepEqual(calls, ['later'], 'a day later it is asked again');

  const fail = await checkAdvisories({
    deps: [{ name: 'broken', version: '1.0.0' }],
    fetchAdvisory: async () => { throw new Error('offline'); },
    now, store,
  });
  assert.deepEqual(fail, [], 'an offline lookup says nothing');
  const retry = await checkAdvisories({
    deps: [{ name: 'broken', version: '1.0.0' }],
    fetchAdvisory: async () => [{ id: 'OSV-2024-1', summary: 'Bug', url: 'https://osv.dev/vulnerability/OSV-2024-1' }],
    now, store,
  });
  assert.equal(retry.length, 1, 'a failure was not cached, so the next try can answer');

  store.map.set(ADVISORY_CACHE_KEY, JSON.stringify({
    'x@1.0.0': { at: now, advisories: [{ id: 'GHSA-aaaa-bbbb-cccc', url: 'https://evil.example/x' }, { id: 'bad id', url: 'https://osv.dev/vulnerability/bad id' }] },
  }));
  assert.deepEqual(readAdvisoryCache(store)['x@1.0.0'].advisories, [], 'a cache entry with a foreign address is dropped');
  store.map.set(ADVISORY_CACHE_KEY, '{oops');
  assert.deepEqual(readAdvisoryCache(store), {});
  assert.deepEqual(readAdvisoryCache(null), {}, 'no browser storage, no cache, no crash');
});

test('a wait left behind is the oldest one older than a day in another chat', () => {
  const now = 1_800_000_000_000;
  const old = new Date(now - ABANDONED_WAIT_MS - 1000).toISOString();
  const older = new Date(now - ABANDONED_WAIT_MS - 5000).toISOString();
  const fresh = new Date(now - HOUR).toISOString();
  const sessions = [
    { id: 'active', title: 'Here', updatedAt: older, messages: [{ tools: [{ state: 'proposed' }] }] },
    { id: 'fresh', title: 'Fresh', updatedAt: fresh, messages: [{ tools: [{ state: 'proposed' }] }] },
    { id: 'archived', title: 'Archived', updatedAt: older, archived: true, messages: [{ tools: [{ state: 'proposed' }] }] },
    { id: 'done', title: 'Done', updatedAt: older, messages: [{ tools: [{ state: 'done' }] }] },
    { id: 'newer', title: 'Newer', updatedAt: old, messages: [{ tools: [{ state: 'proposed' }] }] },
    { id: 'oldest', updatedAt: older, messages: [{ tools: [{ state: 'proposed' }] }] },
    { id: 'question', title: 'Question', updatedAt: old, messages: [{ tools: [{ state: 'done' }] }] },
  ];
  const asks = { question: [{ callId: 'c1' }] };
  assert.deepEqual(abandonedWait(sessions, 'active', asks, now), { id: 'oldest', title: 'oldest', key: `oldest:${Date.parse(older)}` }, 'the oldest waiting chat with no title uses its id');
  const next = abandonedWait(sessions.filter((one) => one.id !== 'oldest'), 'active', asks, now);
  assert.equal(next.title, 'Newer', 'a proposed card older than a day is the next one named');
  const onlyAsk = sessions.filter((one) => one.id === 'question' || one.id === 'active');
  assert.equal(abandonedWait(onlyAsk, 'active', asks, now)?.title, 'Question', 'a helper question older than a day counts');
  assert.equal(abandonedWait(onlyAsk, 'active', {}, now), null, 'without the question it is not waiting');
  assert.equal(abandonedWait([{ id: 'x', updatedAt: fresh, messages: [{ tools: [{ state: 'proposed' }] }] }], null, undefined, now), null, 'a fresh wait is still waiting, not left behind');
  assert.equal(abandonedWait([{ id: 'x', messages: [{ tools: [{ state: 'proposed' }] }] }], null, undefined, now), null, 'no timestamp is no proof of age');
  assert.equal(abandonedWait(undefined, null, undefined, now), null);
});

test('the advisory lookup sends a package name and exact version only, and answers safely', async () => {
  assert.equal(advisoryRequest({ name: 'lodash', version: '4.17.20' }).name, 'lodash');
  assert.equal(advisoryRequest({ name: '@scope/pkg', version: '1.2.3-beta.1' }).version, '1.2.3-beta.1');
  assert.equal(advisoryRequest({ name: '../etc/passwd', version: '1.0.0' }), null);
  assert.equal(advisoryRequest({ name: 'lodash', version: '^4.17.20' }), null);
  assert.equal(advisoryRequest({ name: 'lodash', version: 'latest' }), null);
  assert.equal(advisoryRequest({ name: '', version: '1.0.0' }), null);

  let seen = null;
  const found = await queryAdvisory({
    name: 'Lodash', version: '4.17.20',
    fetchImpl: async (url, init) => {
      seen = { url, body: JSON.parse(init.body) };
      return { ok: true, json: async () => ({ vulns: [{ id: 'GHSA-abcd-1234-efgh', summary: 'Prototype pollution  in lodash', database_specific: { severity: 'HIGH' } }] }) };
    },
  });
  assert.equal(seen.url, OSV_QUERY_URL);
  assert.deepEqual(seen.body, { package: { name: 'lodash', ecosystem: 'npm' }, version: '4.17.20' }, 'nothing but the public package and version goes out');
  assert.deepEqual(found.advisories, [{ ...ADVISORY, summary: 'Prototype pollution in lodash', severity: 'HIGH' }]);

  assert.deepEqual((await queryAdvisory({ name: 'lodash', version: '4.17.20', fetchImpl: async () => ({ ok: false, json: async () => ({}) }) })).advisories, [], 'a refused answer says nothing');
  assert.deepEqual((await queryAdvisory({ name: 'lodash', version: '4.17.20', fetchImpl: async () => { throw new Error('offline'); } })).advisories, [], 'an offline lookup says nothing');
  assert.deepEqual((await queryAdvisory({ name: 'lodash', version: 'latest', fetchImpl: async () => { throw new Error('should not be called'); } })).advisories, [], 'an invalid request never reaches OSV');
  assert.deepEqual(parseAdvisories(null), []);
  assert.ok(parseAdvisories({ vulns: Array.from({ length: 10 }, (_, i) => ({ id: `GHSA-test-000${i}`, summary: 'x' })) }).length <= 3, 'the answer is capped');
});

test('Nono anticipates only with the switch on, and the person still sends the question', () => {
  const nono = source('src/components/Nono.tsx');
  const settings = source('src/components/NonoSettings.tsx');
  const prefs = source('src/lib/nono-prefs.ts');
  const server = source('server/index.mjs');
  const docs = readFileSync(resolve(root, '../../docs/NONO.md'), 'utf8');
  assert.match(prefs, /anticipation: false/, 'the switch is off in the defaults: opt-in');
  assert.match(prefs, /anticipation: value\?\.anticipation === true/, 'only a real on counts for anticipation');
  assert.match(nono, /if \(screen \|\| silent \|\| !prefs\.anticipation\) return null;[\s\S]*?return contextPressure\(last\?\.contextUsed, last\?\.contextMax\);/, 'the context warning is built only with the switch on, outside silence and other screens');
  assert.match(nono, /const unrun = !screen && !silent && prefs\.anticipation && !streaming && checks && lastReplyFiles > 0 && !checkRun \? checks : null;/, 'the unrun cue is only built with the switch on, outside streaming, and only when no run exists to repeat');
  assert.match(nono, /const advisoryOn = !screen && !silent && prefs\.anticipation;/, 'nothing advisory is read while the switch is off');
  assert.match(nono, /if \(!advisoryOn \|\| !workspace\) \{ setAdvisoryHit\(null\); return; \}/, 'no lookup is made without the switch or a project');
  assert.match(nono, /\/api\/nono\/advisory\?name=\$\{encodeURIComponent\(name\)\}&version=\$\{encodeURIComponent\(version\)\}/, 'the lookup sends only the package and exact version');
  assert.match(nono, /if \(state\.changes > 0\) return \{ id: 'changes', action: 'show', count: state\.changes \};[\s\S]*?if \(state\.unrun\) return \{ id: 'unrun', action: 'checks', detail: state\.unrun \};[\s\S]*?if \(state\.contextfull\) return \{ id: 'contextfull', action: 'compact', detail: String\(state\.contextfull\) \};[\s\S]*?if \(state\.advisory\) return \{ id: 'advisory', action: 'websearch', detail: advisoryQuery\(state\.advisory\) \};[\s\S]*?if \(state\.stale\) return \{ id: 'stale', action: 'chat', detail: state\.stale\.id \};[\s\S]*?if \(state\.long\) return \{ id: 'long', action: 'copy' \};/, 'anticipation sits after changed files and before a long answer');
  assert.match(nono, /case 'unrun': rest\.unrun = null; break;\s*case 'advisory': rest\.advisory = null; break;\s*case 'stale': rest\.stale = null; break;/, 'each anticipation cue is listed once');
  assert.match(nono, /if \(shown\.kind === 'cue' && shown\.cueId === 'advisory' && signals\.current\.advisory\) remember\(\{ advisory: advisoryKey\(signals\.current\.advisory\) \}\);\s*if \(shown\.kind === 'cue' && shown\.cueId === 'stale' && signals\.current\.stale\) remember\(\{ stale: signals\.current\.stale\.key \}\);/, 'acting on a notice or a wait remembers it');
  assert.match(nono, /shown\.kind === 'cue' && shown\.cueId === 'advisory'\)\) \{/, 'the advisory cue keeps Send it like the command tips');
  assert.match(nono, /for \(const key of \[SHIFT_KEY, SHIFT_CORNER_KEY, TIPS_KEY, SAID_KEY, SNOOZED_KEY, WEB_LOG_KEY, MEMORY_KEY, ADVISORY_CACHE_KEY, LEDGER_KEY\]\) localStorage\.removeItem\(key\);/, 'Reset Nono forgets the cache and what it said');
  assert.match(nono, /anticipation: false, webLookup: false, projectMemory: false, diagnosis: false, noticeLog: false \}\);/, 'Reset Nono turns the switch off');
  assert.match(settings, /aria-checked=\{prefs\.anticipation\} aria-label=\{tr\('Anticipate problems'\)\}/, 'the settings carry the switch');
  assert.match(server, /if \(path === '\/api\/nono\/advisory' && method === 'GET'\) \{\s*return json\(res, 200, await queryAdvisory\(\{ name: url\.searchParams\.get\('name'\) \?\? '', version: url\.searchParams\.get\('version'\) \?\? '' \}\)\);/, 'the host exposes the advisory route');
  assert.match(docs, /## Anticipation[\s\S]*?off by default: turn on \*\*Anticipate problems\*\*/, 'the guide documents the feature as opt-in');
});
