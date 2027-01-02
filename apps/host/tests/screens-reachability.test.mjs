// A screen that nothing renders is invisible work: the Engine safety cue was written into src/screens/Tuning.tsx, whose
// route (#/tuning) renders the Model screen instead, and every test passed. This walks the import graph from the router
// and fails when a screen or component file is not reached, so a feature cannot land on a screen nobody sees again.
// The walk only sees imports: a file imported by a dead branch still looks reached, which is why the branch itself has
// to go when it stops being mounted (the legacy Model screen branch was removed on 30 November 2026 for this reason).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';

const SRC = resolve(import.meta.dirname, '..', 'src');
const ENTRY = join(SRC, 'app', 'App.tsx');

/** Files that nothing in the router's graph imports. Each one says why, and the list has to match the tree exactly:
 *  deleting one or wiring it up fails this test until the line goes with it. */
const KNOWN_UNREACHED = {
  'components/NativeMonitor.tsx': 'Nothing imports it in this build (found 30 November 2026, when this walk was widened to components/). Not part of the Model branch this test was written for.',
  'components/GeneralAudit.tsx': 'The composer audit button starts an ordinary project audit turn; the old app-state audit dialog stays for its existing tests and API callers (P6.5 decision).',
};


function specifiers(file) {
  const text = readFileSync(file, 'utf8');
  const found = new Set();
  for (const match of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g)) found.add(match[1]);
  return [...found];
}

function resolveModule(from, specifier) {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(from), specifier);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (!existsSync(candidate) || !statSync(candidate).isFile()) continue;
    if (['.ts', '.tsx'].includes(extname(candidate))) return candidate;
  }
  return null;
}

function reachableFrom(entry) {
  const seen = new Set();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const specifier of specifiers(file)) {
      const target = resolveModule(file, specifier);
      if (target && !seen.has(target)) queue.push(target);
    }
  }
  return seen;
}

const reached = reachableFrom(ENTRY);
const owners = ['screens', 'components'];
const owned = owners.flatMap(folder => readdirSync(join(SRC, folder), { recursive: true })
  .filter(name => ['.ts', '.tsx'].includes(extname(name)))
  .map(name => `${folder}/${String(name).split(sep).join('/')}`)).sort();
const unreached = owned.filter(file => !reached.has(join(SRC, file)));

test('the walk reaches the router and the screens it mounts', () => {
  assert.ok(reached.has(ENTRY), 'the entry file exists');
  for (const screen of ['screens/Chat.tsx', 'screens/Monitor.tsx', 'screens/Settings.tsx', 'screens/Setup.tsx', 'screens/Skills.tsx', 'screens/Tasks.tsx', 'screens/Serving.tsx'])
    assert.ok(reached.has(join(SRC, screen)), `${screen} is reached from App.tsx`);
  assert.ok(reached.size > 100, `the walk followed the imports (${reached.size} files)`);
});

test('no screen or component file is left without an importer', () => {
  assert.deepEqual(unreached, Object.keys(KNOWN_UNREACHED).sort());
});

test('every known-unreached file still exists, so the list cannot outlive it', () => {
  for (const [file, reason] of Object.entries(KNOWN_UNREACHED)) {
    assert.ok(existsSync(join(SRC, file)), `${file} is gone: remove its line`);
    assert.ok(reason.trim(), `${file} says why nothing imports it`);
  }
});

test('Settings → Models mounts only the native screens, and the old Models screen is gone', () => {
  const page = readFileSync(join(SRC, 'screens/Settings.tsx'), 'utf8');
  assert.match(page, /<NativeModels /, 'the local models tab uses the native screen');
  assert.match(page, /<NativeLocalModel\/>/, 'the local GGUF sub-view uses its native screen');
  assert.doesNotMatch(page, /LegacyModelRunScreen|RunPreview|RunExpertEditor/, 'the removed legacy screen stays out');
  assert.equal(existsSync(join(SRC, 'screens/ModelRun.tsx')), false, 'the retired Models screen file is gone');
});
