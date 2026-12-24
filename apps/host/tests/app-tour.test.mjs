/**
 * The first-run tour: twelve stops, ten areas with three points each, and every
 * sentence Nono says has a catalog entry. The replay flag is kept in localStorage
 * beside the other interface preferences, so a reload does not open the tour again.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const dir = mkdtempSync(join(tmpdir(), 'nostroma-app-tour-'));
test.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } });

const stubs = new Map([
  ['./ui', 'import React from "react";\nexport const Icon = () => null;\nexport const Btn = () => null;\nexport const Dialog = () => null;'],
  ['../lib/i18n', 'export const tr = (text, values) => {\n  if (!values) return text;\n  return String(text).replace(/\\{(\\d+)\\}/g, (_, n) => String(values[Number(n)] ?? ""));\n};'],
  ['../lib/store', 'export const go = () => {}; export const setSettingsSection = () => {};'],
]);
const entry = [
  'export { TOUR_STOPS } from "./src/components/AppTour.tsx";',
  'export { tourDone, markTourDone } from "./src/lib/app-tour.ts";',
].join('\n');
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /.*/ }, args => stubs.has(args.path) ? { path: args.path, namespace: 'test-stub' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'test-stub' }, args => ({ contents: stubs.get(args.path), resolveDir: root }));
  } }],
});
const file = join(dir, 'tour.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
const { TOUR_STOPS, tourDone, markTourDone } = createRequire(import.meta.url)(file);
const english = createRequire(import.meta.url)(join(root, 'src/locales/en.json'));

test('the tour visits ten areas with three plain points each', () => {
  assert.equal(TOUR_STOPS.length, 12, 'twelve stops: welcome, ten areas, ready');
  assert.equal(TOUR_STOPS.filter((stop) => stop.overview).length, 1, 'one map');
  assert.equal(TOUR_STOPS.filter((stop) => stop.finish).length, 1, 'one finish');
  assert.equal(TOUR_STOPS.at(-1).finish, true, 'the finish is last');
  for (const stop of TOUR_STOPS.slice(1, -1)) {
    assert.equal(stop.points?.length, 3, `${stop.title}: three points`);
  }
});

test('every sentence the tour can say has an English catalog entry', () => {
  const require = createRequire(import.meta.url);
  const known = new Set(Object.values(english));
  for (const name of ['tune', 'tools', 'fix', 'gh', 'ui', 'engine', 'pick', 'df2', 'upd', 'r3', 'pic', 'gui', 'sav', 'net', 'workbench', 'chat', 'plan']) {
    for (const text of Object.values(require(join(root, `src/locales/${name}-en.json`)))) known.add(text);
  }
  for (const stop of TOUR_STOPS) {
    assert.ok(known.has(stop.say), `missing say: ${stop.say}`);
    assert.ok(known.has(stop.title), `missing title: ${stop.title}`);
    if (stop.intro) assert.ok(known.has(stop.intro), `missing intro: ${stop.intro}`);
    for (const point of stop.points ?? []) assert.ok(known.has(point), `missing point: ${point}`);
  }
});

test('the Chat stop names Mission in the Mode point, in every language', () => {
  const point = TOUR_STOPS.find((stop) => stop.title === 'Chat')?.points?.find((text) => text.startsWith('Mode chooses'));
  assert.ok(point, 'the Chat stop has a Mode point');
  assert.match(point, /\bPlan\b.*\bMission\b.*\bBypass permissions\b/);
  const id = Object.entries(english).find(([, text]) => text === point)?.[0];
  assert.ok(id, 'the Mode point has an English catalog id');
  const names = { es: 'Misión', de: 'Mission', fr: 'Mission', pt: 'Missão', ru: 'Миссию', zh: '使命', ja: 'ミッション', ko: '미션' };
  for (const [language, name] of Object.entries(names)) {
    const catalog = JSON.parse(readFileSync(join(root, 'src', 'locales', `${language}.json`), 'utf8'));
    assert.ok(String(catalog[id] ?? '').includes(name), `${language} names ${name}`);
  }
});

test('the tour is remembered after it is finished or skipped', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => { store.set(key, String(value)); },
  };
  assert.equal(tourDone(), false, 'a fresh install has not seen it');
  markTourDone();
  assert.equal(tourDone(), true, 'the flag is written');
  assert.equal(store.get('nostroma.app-tour.v1'), 'done', 'the key is the tour one');
});
