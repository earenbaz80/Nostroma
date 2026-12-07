// The bubble probe measures the text the app drew, so every wait in it has to be
// a condition the page reports. A page that drew before its language arrived
// measured the first tip in English and then again translated — one tip counted
// twice in the pool — and a render that never came left a 20 s timeout behind it
// with no reason. These are the three places that changed.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const page = readFileSync(resolve(root, 'src/dev/nono-bubble.tsx'), 'utf8');
const probe = readFileSync(resolve(root, 'scripts/nono-bubble.mjs'), 'utf8');

test('the measurement page draws in the language it was asked for', () => {
  assert.match(page, /await i18n\.setTranslationLanguage\(lang\)/,
    'the strings of a language arrive after a fetch: drawing first measures English on every other language');
  assert.match(page, /const \[nono, i18n, store, react\] = await Promise\.all/);
});

test('the page says when it has painted, and when it could not', () => {
  assert.match(page, /dataset\.ready = 'bubble'/, 'the probe waits on this, not on a clock');
  assert.match(page, /dataset\.ready = 'error'/);
  assert.match(page, /void boot\(\)\.catch/);
});

test('the probe waits on the page, on the fonts and on each click, never on a clock', () => {
  assert.doesNotMatch(probe, /waitForTimeout/, 'a sleep is a guess at how fast the page is');
  /* The conditions themselves live in scripts/waits.mjs, shared with the other
     probes; tests/probe-waits.test.mjs holds their text. */
  assert.match(probe, /waitForReady\(page/);
  assert.match(probe, /waitForFonts\(page\)/);
  assert.match(probe, /waitForTextChange\(page/);
});

test('a tip counted twice fails the pass instead of moving the count', () => {
  assert.match(probe, /const rotations = new Map\(\)/);
  assert.match(probe, /rotations\.set\(where, seen\.size\)/);
  assert.match(probe, /different pages showed/);
});
