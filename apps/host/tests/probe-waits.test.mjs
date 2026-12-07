// The four measurement probes used to pace themselves with sleeps: 900 ms for a
// theme to apply, 1400 for a screen, 6200 for a reply that a machine with no
// model never draws. A sleep is a guess at how fast the page is, and it is wrong
// in both directions — it measured a Spanish page mid-translation once, and it
// charged every fast run the time of the slowest. These are the conditions that
// replaced them, all signs the app already gives.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');
const waits = read('scripts/waits.mjs');
/* The probes `npm run check` gates. A seventh one is found by its own import of
   the waits, so it is under this test the day it is written. */
const PROBES = ['nono-bubble', 'contrast', 'measure', 'luminance', 'motion', 'nono-gallery'];

test('the shared waits are conditions the page reports', () => {
  assert.match(waits, /dataset\.ready/, 'a dev page says when it booted, and why not');
  assert.match(waits, /document\.fonts\.ready/, 'text is measured, so it is measured in the fonts in use');
  assert.match(waits, /requestAnimationFrame\(\(\) => requestAnimationFrame/,
    'a DOM change and the frame that shows it are different events');
  assert.match(waits, /text !== prev/, 'a click is answered when another text is on screen');
  assert.match(waits, /const \{ theme, skin \} = document\.documentElement\.dataset/,
    'a theme is in place when the document says so');
  assert.match(waits, /\.boot/, 'the boot cover leaving is the app saying the window is drawn');
});

test('no measurement probe paces itself with a clock', () => {
  const scripts = readdirSync(resolve(root, 'scripts')).filter((name) => name.endsWith('.mjs'));
  const sharing = scripts.filter((name) => /from '\.\/waits\.mjs'/.test(read(`scripts/${name}`)));
  for (const name of new Set([...PROBES.map((one) => `${one}.mjs`), ...sharing])) {
    assert.doesNotMatch(read(`scripts/${name}`), /waitForTimeout/, `${name} still waits on a sleep`);
  }
  /* Why the list is not enough on its own: a probe that drops the import and
     keeps its sleeps would leave the found set and pass by absence. */
  for (const one of PROBES) assert.ok(sharing.includes(`${one}.mjs`), `${one} no longer shares the waits`);
});

test('each probe goes through the shared waits', () => {
  for (const name of PROBES) {
    assert.match(read(`scripts/${name}.mjs`), /from '\.\/waits\.mjs'/, `${name} does not import scripts/waits.mjs`);
  }
});
