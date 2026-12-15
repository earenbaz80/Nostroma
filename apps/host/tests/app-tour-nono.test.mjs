// The tour's Nono is only the eyes: no frame, a pool of shade behind them and a
// shadow under them. While a line is written the eyes cross into an X, and that
// X must turn; a still amber cross is the old bug, so the turn is read here from
// the stylesheet, keyframe by keyframe, and the three reduced-motion doors are
// checked to still silence it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const css = readFileSync(join(root, 'src', 'styles', 'app-tour.css'), 'utf8');

/** The body of a rule or keyframes block, or null when it is gone. */
function block(pattern) {
  return pattern.exec(css)?.[1] ?? '';
}

const thinkingEyes = block(/\.apptour__nono\[data-mood='thinking'\] \.apptour__eyes \{([\s\S]*?)\}/);
const turn = block(/@keyframes apptour-think \{([\s\S]*?)\n\}/);

test('the thinking X turns instead of standing still', () => {
  assert.match(thinkingEyes, /animation: apptour-think calc\(var\(--ns-t-choreo\) \* 6\) linear infinite/, 'the crossed pair owns a looping turn');
  assert.ok(turn, 'the turn has its own keyframes');
  const angles = [...turn.matchAll(/rotate\((-?[\d.]+)deg\)/g)].map((match) => Number(match[1]));
  assert.ok(angles.length >= 2, 'the turn names more than one angle');
  assert.notEqual(Math.max(...angles) - Math.min(...angles), 0, 'the angles differ, so the eyes move');
  assert.ok(Math.abs(Math.max(...angles) - Math.min(...angles)) >= 180, 'half a turn at least, so it reads as loading');
});

test('the thinking pose is still the crossed amber eyes', () => {
  assert.match(css, /\.apptour__nono\[data-mood='thinking'\] \.apptour__eyes i \{\s+background: var\(--ns-warn\);/, 'both eyes take the amber');
  assert.match(css, /\.apptour__nono\[data-mood='thinking'\] \.apptour__eyes i \{[\s\S]*?clip-path: inset\(0 round 8\.5px\);/, 'the turning eyes take the round cap, like the live face');
  assert.match(css, /\.apptour__eyes i \{[\s\S]*?clip-path: none;/, 'every other pose stays a square bar');
  assert.match(css, /\.apptour__nono\[data-mood='thinking'\] \.apptour__eyes i:first-child \{ translate: 14px 0; rotate: 45deg; \}/, 'the first eye crosses to the middle');
  assert.match(css, /\.apptour__nono\[data-mood='thinking'\] \.apptour__eyes i:last-child \{ translate: -14px 0; rotate: -45deg; \}/, 'and the last one crosses from the other side');
});

test('Nono has no frame, only the eyes and their shade', () => {
  const stage = block(/\.apptour__nono \{([\s\S]*?)\}/);
  assert.ok(stage, 'the stage exists');
  assert.doesNotMatch(stage, /border:/, 'no border around Nono');
  assert.doesNotMatch(stage, /background:/, 'no filled box behind Nono');
  const pool = block(/\.apptour__nono::before \{([\s\S]*?)\}/);
  assert.match(pool, /background: color-mix\(in srgb, var\(--ns-ink\) 12%, transparent\)/, 'a flat pool of shade sits behind the pair');
  assert.match(pool, /filter: blur\(/, 'and the pool stays soft');
  const shadow = block(/\.apptour__nono::after \{([\s\S]*?)\}/);
  assert.match(shadow, /background: color-mix\(in srgb, var\(--ns-ink\) 24%, transparent\)/, 'a flat shadow sits under it');
  assert.match(shadow, /filter: blur\(/, 'and the shadow stays soft');
});

test('reduced motion still silences the turn', () => {
  const system = block(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/);
  assert.match(system, /\.apptour__eyes,/, 'the system door names the pair');
  assert.match(system, /animation: none !important;/, 'and stops it');
  const app = block(/:root\[data-motion='reduced'\] \.apptour__eyes,[\s\S]*?\{([\s\S]*?)\}/);
  assert.match(app, /animation: none !important;/, "the app's Motion switch stops it too");
});
