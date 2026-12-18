// The tour's Nono is only the eyes: no frame, a pool of shade behind them and a
// shadow under them. While a line is written it uses the live face's own working
// state, an amber grid of dots that twists in place; the old crossed turn is
// gone, and the reduced-motion doors silence the twist.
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

const thinkingTwist = block(/\.apptour__nono\[data-mood='thinking'\] \.apptour__twist \{([\s\S]*?)\}/);
const twist = block(/\n\.apptour__twist \{([\s\S]*?)\}/);

test('while it thinks the tour Nono twists the live face\u2019s amber dot grid', () => {
  const tour = readFileSync(join(root, 'src', 'components', 'AppTour.tsx'), 'utf8');
  assert.match(tour, /<span className="apptour__twist"\/>/, 'the tour face carries the dot grid');
  assert.ok(twist, 'the grid has its rule');
  assert.match(twist, /background: var\(--ns-warn\);/, 'the grid is amber, the working colour');
  assert.match(twist, /mask-image: radial-gradient\(circle, #000 2\.8px, transparent 3\.1px\);/, 'the dots are a stencil over one flat amber block');
  assert.match(twist, /mask-size: 12px 12px;/, 'the dots sit on a square pitch');
  assert.match(twist, /display: none;/, 'the grid is hidden outside thinking');
  assert.match(thinkingTwist, /display: block;/, 'thinking shows the grid');
  assert.match(thinkingTwist, /animation: nono-twist 1\.9s linear infinite/, 'and loops the live face\u2019s own twist, with no easing');
  assert.doesNotMatch(css, /apptour-think/, 'the old crossed turn is gone');
  assert.doesNotMatch(css, /apptour-breathe/, 'and the pool no longer breathes beside it');
  assert.doesNotMatch(css, /\.apptour__nono\[data-mood='thinking'\] \.apptour__eyes i:first-child \{ translate: 14px 0; rotate: 45deg; \}/, 'the eyes no longer cross');
});

test('the thinking pose hides the eyes behind the grid', () => {
  assert.match(css, /\.apptour__nono\[data-mood='thinking'\] \.apptour__eyes i \{ opacity: 0; animation: none; \}/, 'the eyes turn transparent and stop blinking while the grid works');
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
  assert.match(system, /\.apptour__twist,/, 'the system door names the grid');
  assert.match(system, /animation: none !important;/, 'and stops it');
  const app = block(/(:root\[data-motion='reduced'\] \.apptour__eyes,[\s\S]*?\{[\s\S]*?\})/);
  assert.match(app, /\.apptour__twist,/, 'the app\u2019s Motion switch names the grid too');
  assert.match(app, /animation: none !important;/, 'and stops it');
});
