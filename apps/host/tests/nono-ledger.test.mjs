// Nono's local notice ledger: which notices were used, put off or closed, and how
// often. Kept in this browser only, with no telemetry, and used to order the tip
// rotation and prune notices that have not changed for a long time.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const source = (name) => readFileSync(resolve(root, name), 'utf8').replace(/\r\n/g, '\n');
const bundled = await build({
  stdin: { contents: "export * from './src/lib/nono-ledger';", resolveDir: root },
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const led = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const { LEDGER_KEY, LEDGER_MAX, LEDGER_MAX_AGE, LEDGER_TIRED, LEDGER_REST, readLedger, recordNotice, clearLedger, pruneLedger, noticeRank, noticeWeight, noticeResting } = led;

const memoryStore = () => {
  const map = new Map();
  return { map, getItem: (key) => map.get(key) ?? null, setItem: (key, value) => { map.set(key, String(value)); }, removeItem: (key) => { map.delete(key); } };
};

test('the ledger counts shown, used, put off and closed notices by their own key', () => {
  const store = memoryStore();
  assert.equal(LEDGER_KEY, 'nostroma.nono.ledger.v1');
  assert.deepEqual(readLedger(store), {});
  recordNotice({ key: 'A tip', kind: 'tip', action: 'shown', at: 1000 }, store, 1000);
  recordNotice({ key: 'A tip', kind: 'tip', action: 'shown', at: 2000 }, store, 2000);
  recordNotice({ key: 'A tip', kind: 'tip', action: 'used', at: 3000 }, store, 3000);
  recordNotice({ key: 'problem', kind: 'cue', action: 'snoozed', at: 4000 }, store, 4000);
  recordNotice({ key: 'problem', kind: 'cue', action: 'dismissed', at: 5000 }, store, 5000);
  recordNotice({ key: 'offer:checks', kind: 'offer', action: 'shown', at: 6000 }, store, 6000);
  const ledger = readLedger(store);
  assert.deepEqual(ledger['A tip'], { key: 'A tip', kind: 'tip', shown: 2, used: 1, snoozed: 0, hidden: 0, dismissed: 0, lastAt: 3000, lastAction: 'used' });
  assert.equal(ledger.problem.snoozed, 1);
  assert.equal(ledger.problem.dismissed, 1);
  assert.equal(ledger.problem.shown, 0);
  assert.equal(ledger['offer:checks'].kind, 'offer');
  assert.equal(Object.keys(ledger).length, 3);
  assert.deepEqual(recordNotice({ key: '', kind: 'tip', action: 'shown' }, store).pruned, [], 'a missing key records nothing');
  assert.deepEqual(Object.keys(readLedger(store)), ['A tip', 'problem', 'offer:checks'], 'and writes nothing');
});

test('a hand-edited blob keeps only real entries, and missing storage never crashes', () => {
  const store = memoryStore();
  store.map.set(LEDGER_KEY, JSON.stringify({
    good: { key: 'good', kind: 'tip', shown: '7', used: -2, snoozed: 1.9, hidden: 0, dismissed: 0, lastAt: 10, lastAction: 'snoozed' },
    badKind: { key: 'badKind', kind: 'other', shown: 1, used: 0, snoozed: 0, hidden: 0, dismissed: 0, lastAt: 10, lastAction: 'shown' },
    badTime: { key: 'badTime', kind: 'tip', lastAt: 'soon', lastAction: 'shown' },
    badAction: { key: 'badAction', kind: 'tip', lastAt: 5, lastAction: 'sneezed' },
  }));
  const ledger = readLedger(store);
  assert.deepEqual(Object.keys(ledger), ['good']);
  assert.equal(ledger.good.shown, 0, 'a non-number count is zero');
  assert.equal(ledger.good.used, 0, 'a negative count is zero');
  assert.equal(ledger.good.snoozed, 1, 'counts are whole');
  store.map.set(LEDGER_KEY, '{not json');
  assert.deepEqual(readLedger(store), {});
  assert.deepEqual(readLedger(null), {}, 'no browser storage, no ledger, no crash');
});

test('rank rewards use, lowers put-off or closed notices, and a notice rests after two without use', () => {
  const base = { key: 'k', kind: 'tip', shown: 0, used: 0, snoozed: 0, hidden: 0, dismissed: 0, lastAt: 0, lastAction: 'shown' };
  assert.equal(noticeRank(undefined), 0);
  assert.ok(noticeRank({ ...base, used: 1 }) > 0);
  assert.ok(noticeRank({ ...base, snoozed: 1 }) < 0);
  assert.ok(noticeWeight({ ...base, used: 2 }) > noticeWeight(undefined), 'a used notice comes sooner');
  assert.ok(noticeWeight({ ...base, dismissed: 2 }) < noticeWeight(undefined), 'a put-off notice comes later');
  assert.ok(noticeWeight({ ...base, snoozed: 9 }) >= 0.25, 'a weight never drops to zero');
  assert.equal(noticeResting(undefined, 1000), false);
  assert.equal(noticeResting({ ...base, snoozed: LEDGER_TIRED, lastAt: 1000 }, 2000), true);
  assert.equal(noticeResting({ ...base, snoozed: LEDGER_TIRED, lastAt: 1000 }, 1000 + LEDGER_REST), false, 'the rest ends');
  assert.equal(noticeResting({ ...base, dismissed: 1, hidden: 1, lastAt: 1000 }, 2000), true, 'closing counts with put off');
  assert.equal(noticeResting({ ...base, snoozed: 5, used: 1, lastAt: 1000 }, 2000), false, 'a used notice is not resting');
});

test('entries that did not change for 90 days are pruned, and the cap keeps the newest', () => {
  const day = 24 * 60 * 60 * 1000;
  const entry = (key, lastAt) => ({ key, kind: 'tip', shown: 1, used: 0, snoozed: 0, hidden: 0, dismissed: 0, lastAt, lastAction: 'shown' });
  const pruned = pruneLedger({ old: entry('old', 1000), fresh: entry('fresh', 1000 + LEDGER_MAX_AGE) }, 1000 + LEDGER_MAX_AGE + day);
  assert.deepEqual(pruned.pruned, ['old']);
  assert.deepEqual(Object.keys(pruned.ledger), ['fresh']);
  const store = memoryStore();
  recordNotice({ key: 'old', kind: 'tip', action: 'shown', at: 1 }, store, 1);
  const grew = recordNotice({ key: 'new', kind: 'tip', action: 'shown', at: 1000 + LEDGER_MAX_AGE + day }, store, 1000 + LEDGER_MAX_AGE + day);
  assert.ok(grew.pruned.includes('old'), 'recording prunes what aged out');
  assert.deepEqual(Object.keys(readLedger(store)), ['new']);
  const many = {};
  for (let i = 0; i < LEDGER_MAX + 5; i += 1) many[`k${i}`] = entry(`k${i}`, i);
  const capped = pruneLedger(many, LEDGER_MAX + 5);
  assert.equal(Object.keys(capped.ledger).length, LEDGER_MAX);
  assert.ok(!('k0' in capped.ledger), 'the oldest goes first');
  assert.equal(capped.pruned.length, 5);
  clearLedger(store);
  assert.deepEqual(readLedger(store), {}, 'Clear forgets the whole log');
});

test('the ledger is local only: no network call of any kind', () => {
  const code = source('src/lib/nono-ledger.ts');
  assert.doesNotMatch(code, /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|navigator\.sendBeacon/);
  assert.match(code, /nostroma\.nono\.ledger\.v1/);
});

test('Nono records events only with the log switch on, and the settings list and clear it', () => {
  const nono = source('src/components/Nono.tsx');
  const settings = source('src/components/NonoSettings.tsx');
  const prefs = source('src/lib/nono-prefs.ts');
  assert.match(prefs, /noticeLog: false/, 'the switch is off in the defaults: opt-in');
  assert.match(nono, /const logNotice = [\s\S]*?if \(!prefs\.noticeLog\) return;[\s\S]*?recordNotice\(\{ key, kind, action \}\)/, 'every recorded event passes the switch');
  assert.match(nono, /noticeResting\(ledger\[usable\[i\]\.key\], at\)/, 'the rotation lets a put-off tip rest');
  assert.match(nono, /prefs\.noticeLog \? \(i\) => noticeWeight\(ledger\[usable\[i\]\.key\]\) : undefined/, 'and weighs the draw by the ledger only when it is on');
  assert.match(nono, /logNotice\(next\.key, 'tip', 'shown'\);/, 'a tip shown is counted');
  assert.match(nono, /if \(shown\.kind === 'cue'\) logNotice\(shown\.cueId, 'cue', 'used'\);/, 'a cue action is counted as used');
  assert.match(nono, /logNotice\(id, 'cue', 'snoozed'\);/, 'Later counts as put off');
  assert.match(nono, /logNotice\(shown\.key \?\? shown\.text, 'tip', 'hidden'\)/, 'Hide this tip counts as closed');
  assert.match(nono, /for \(const key of \[SHIFT_KEY, SHIFT_CORNER_KEY, TIPS_KEY, SAID_KEY, SNOOZED_KEY, WEB_LOG_KEY, MEMORY_KEY, ADVISORY_CACHE_KEY, LEDGER_KEY\]\) localStorage\.removeItem\(key\);/, 'Reset Nono forgets the log');
  assert.match(nono, /diagnosis: false, noticeLog: false \}\);/, 'and turns the switch off');
  assert.match(settings, /aria-checked=\{prefs\.noticeLog\} aria-label=\{tr\('Keep a local notice log'\)\}/, 'the settings carry the switch');
  assert.match(settings, /clearLedger\(\); setLedger\(\{\}\);\s*\}\}>\{tr\('Clear'\)\}/, 'the log has a Clear button');
  assert.match(settings, /\{tr\('Notice log'\)\}/, 'and a heading');
});
