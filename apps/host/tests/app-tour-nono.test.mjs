// The tour's Nono is only the eyes: no frame, a pool of shade behind them and a
// shadow under them. While a line is written it uses the live face's own working
// state, the 3 × 3 × 3 amber lattice that twists and turns in place; the old
// crossed turn is gone, and the reduced-motion doors silence the twist.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const css = readFileSync(join(root, 'src', 'styles', 'app-tour.css'), 'utf8');
const nonoCss = readFileSync(join(root, 'src', 'styles', 'nono.css'), 'utf8');

/** The body of a rule or keyframes block, or null when it is gone. */
function block(pattern) {
  return pattern.exec(css)?.[1] ?? '';
}

const thinkingTwist = block(/\.apptour__nono\[data-mood='thinking'\] \.apptour__twist \{([\s\S]*?)\}/);
const twist = block(/\n\.apptour__twist \{([\s\S]*?)\}/);

test('while it thinks the tour Nono twists the live face\u2019s amber dot lattice', () => {
  const tour = readFileSync(join(root, 'src', 'components', 'AppTour.tsx'), 'utf8');
  assert.match(tour, /<NonoTwist className="apptour__twist" \/>/, 'the tour face carries the live face\u2019s lattice');
  assert.ok(twist, 'the lattice box has its rule');
  assert.match(twist, /width: 60px;/, 'the box is scaled for the tour stage');
  assert.match(twist, /height: 60px;/, 'the box is scaled for the tour stage');
  assert.match(twist, /--nono-step: 18px;/, 'the layers use the larger tour pitch');
  assert.match(twist, /--nono-dot: 3\.8px;/, 'the dots keep the reference proportion');
  assert.match(twist, /display: none;/, 'the lattice is hidden outside thinking');
  assert.doesNotMatch(twist, /background:|mask-image:|mask-size:/, 'the outer box paints nothing; the dots paint themselves');
  assert.match(thinkingTwist, /display: block;/, 'thinking shows the lattice');
  assert.match(css, /\.apptour__nono\[data-mood='thinking'\] \.nono__layer--back \{ animation: nono-twist-back 2\.73s linear infinite; \}/, 'the back layer loops the live face\u2019s own turn');
  assert.match(css, /\.apptour__nono\[data-mood='thinking'\] \.nono__layer--mid \{ animation: nono-twist-mid 2\.73s linear infinite; \}/, 'the mid layer loops the live face\u2019s own turn');
  assert.match(css, /\.apptour__nono\[data-mood='thinking'\] \.nono__layer--front \{ animation: nono-twist-front 2\.73s linear infinite; \}/, 'the front layer loops the live face\u2019s own turn');
  assert.match(css, /\.apptour__nono\[data-mood='thinking'\] \.nono__layer--back \.nono__dot \{ animation: nono-twist-face-back 2\.73s linear infinite; \}/, 'the back dots stay round');
  assert.match(css, /\.apptour__nono\[data-mood='thinking'\] \.nono__layer--front \.nono__dot \{ animation: nono-twist-face-front 2\.73s linear infinite; \}/, 'the front dots stay round');
  assert.match(nonoCss, /@keyframes nono-twist-back \{/, 'the keyframes are shared with the live face');
  assert.match(nonoCss, /@keyframes nono-twist-face-front \{/, 'including the dots\u2019 counter-turn');
  assert.doesNotMatch(css, /apptour-think/, 'the old crossed turn is gone');
  assert.doesNotMatch(css, /apptour-breathe/, 'and the pool no longer breathes beside it');
  assert.doesNotMatch(css, /\.apptour__nono\[data-mood='thinking'\] \.apptour__eyes i:first-child \{ translate: 14px 0; rotate: 45deg; \}/, 'the eyes no longer cross');
});

test('the thinking pose hides the eyes behind the lattice', () => {
  assert.match(css, /\.apptour__nono\[data-mood='thinking'\] \.apptour__eyes i \{ opacity: 0; animation: none; \}/, 'the eyes turn transparent and stop blinking while the lattice works');
  assert.match(css, /\.apptour__eyes i \{[\s\S]*?clip-path: none;/, 'every other pose stays a square bar');
  assert.match(css, /\.apptour__nono\[data-mood='thinking'\] \.apptour__eyes \{ animation: none; \}/, 'the pair itself no longer floats or turns');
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

test('reduced motion still silences the twist', () => {
  const system = block(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/);
  assert.match(system, /\.apptour__twist,/, 'the system door names the lattice box');
  assert.match(system, /\.apptour__twist \.nono__layer,/, 'and its layers');
  assert.match(system, /\.apptour__twist \.nono__dot,/, 'and its dots');
  assert.match(system, /animation: none !important;/, 'and stops them');
  const app = block(/(:root\[data-motion='reduced'\] \.apptour__eyes,[\s\S]*?\{[\s\S]*?\})/);
  assert.match(app, /\.apptour__twist,/, 'the app\u2019s Motion switch names the lattice box too');
  assert.match(app, /\.apptour__twist \.nono__layer,/, 'and its layers');
  assert.match(app, /\.apptour__twist \.nono__dot,/, 'and its dots');
  assert.match(app, /animation: none !important;/, 'and stops them');
});
