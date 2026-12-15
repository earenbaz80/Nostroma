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

test('a probe waits on the page, not on a number it wrote down', () => {
  /* The deadlines this file used to allow: a two-second race for a transition,
     a three-second one for a wink, a five-second wait for an attribute. A
     number is a guess at how fast the page is, and it is wrong in both
     directions — it reads a slow frame as a failure and charges a fast run the
     time of the slowest. Every wait now comes from what the page declares (the
     mood's loop, the transition, the wink's keyframes), so the gate watches the
     two shapes a written deadline takes: a `setTimeout` given a literal time,
     and a literal `timeout:` in a wait. Four digits or fewer is a guess at the
     page's own pace; the library ceilings above them (15 s and more) stay, since
     they bound a wait for something to appear, never a measurement of how long
     it takes. */
  for (const name of PROBES) {
    const text = read(`scripts/${name}.mjs`);
    assert.doesNotMatch(text, /setTimeout\([^;]*?,\s*[\d_]+\)/, `${name} still passes a written time to setTimeout`);
    assert.doesNotMatch(text, /timeout:\s*\d{1,4}\b/, `${name} still waits on a written deadline`);
  }
});

test('a wait that expires is a finding, not a silence', () => {
  /* The gallery used to discard a wait's rejection with an empty catch: the
     reading after it then fell back to the resting pose, and a gesture that
     never came was reported as one that did, or as nothing at all. An expired
     wait has to be a line with the gesture in it. */
  for (const name of PROBES) {
    const text = read(`scripts/${name}.mjs`);
    assert.doesNotMatch(text, /waitFor(?:Function|Selector|AnimationTime)\([^;]*?\.catch\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/,
      `${name} discards an expired wait`);
  }
  assert.match(read('scripts/nono-gallery.mjs'), /waitOrFail\(/, 'the gallery reports an expired wait with the gesture named');
});

test('a declared time is never defaulted to a zero', () => {
  /* A zero handed to Playwright is no timeout at all, so a fallback like
     `declared(...) ?? 0` turns "the page said nothing" into a wait that never
     ends. The read fails instead (see scripts/declarations.mjs). */
  for (const name of PROBES) {
    const text = read(`scripts/${name}.mjs`);
    assert.doesNotMatch(text, /declared(?:Soon)?\([^;]*?\)\s*(\?\?|\|\|)\s*0\b/, `${name} substitutes a zero for a declaration`);
  }
});

test('a probe that finds fewer things fails instead of passing', () => {
  /* The floors are what stop "measured nothing" from reading as a pass: the
     empty loop prints no line and exits 0 without one. Each probe compares what
     it found against the count a real run gives. */
  const floors = {
    contrast: /judged < FLOOR/,
    luminance: /surveyed < FLOOR/,
    measure: /rows\.length < FLOOR/,
    'nono-gallery': /declaredReads < FLOOR\.declarations/,
  };
  for (const [name, compared] of Object.entries(floors)) {
    const text = read(`scripts/${name}.mjs`);
    assert.match(text, /(const )?FLOOR\b/, `${name} has no floor`);
    assert.match(text, compared, `${name} does not compare what it found against its floor`);
    assert.match(text, /process\.exit\((?:failures \? 1 : 0|1)\)/, `${name} does not fail on a shortfall`);
  }
  assert.match(read('scripts/measure.mjs'), /if \(!m\)/, 'and a row it could not measure fails instead of being skipped');
});
