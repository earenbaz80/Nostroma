// A screen that nothing renders is invisible work: the Engine safety cue was written into src/screens/Tuning.tsx, whose
// route (#/tuning) renders the Model screen instead, and every test passed. This walks the import graph from the router
// and fails when a screen file is not reached, so a feature cannot land on a screen nobody sees again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';

const SRC = resolve(import.meta.dirname, '..', 'src');
const ENTRY = join(SRC, 'app', 'App.tsx');

/** Screens that are not reached from the router. Each one says why, and the list has to match the tree exactly: deleting
 *  or routing the file fails this test until the line goes with it. */
const KNOWN_UNROUTED = {
  'screens/Tuning.tsx': 'the Engine screen was folded into the Model screen on 14 October 2026 (history/apps/host/docs/plans/09-multiple-models.md); nothing imports this file',
};

const key = file => relative(SRC, file).split(sep).join('/');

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
const screens = readdirSync(join(SRC, 'screens')).filter(name => name.endsWith('.tsx')).map(name => `screens/${name}`);
const unrouted = screens.filter(screen => !reached.has(join(SRC, screen))).sort();

test('the walk reaches the router and the screens it mounts', () => {
  assert.ok(reached.has(ENTRY), 'the entry file exists');
  for (const screen of ['screens/Chat.tsx', 'screens/ModelRun.tsx', 'screens/Monitor.tsx', 'screens/Settings.tsx', 'screens/Setup.tsx', 'screens/Skills.tsx', 'screens/Tasks.tsx', 'screens/Models.tsx', 'screens/Serving.tsx'])
    assert.ok(reached.has(join(SRC, screen)), `${screen} is reached from App.tsx`);
  assert.ok(reached.size > 100, `the walk followed the imports (${reached.size} files)`);
});

test('no screen file is left without a route', () => {
  assert.deepEqual(unrouted, Object.keys(KNOWN_UNROUTED).sort());
});

test('every known-unrouted screen still exists, so the list cannot outlive it', () => {
  for (const [screen, reason] of Object.entries(KNOWN_UNROUTED)) {
    assert.ok(existsSync(join(SRC, screen)), `${screen} is gone: remove its line`);
    assert.ok(reason.trim(), `${screen} says why it is not routed`);
  }
});
