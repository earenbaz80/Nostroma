// The Nostroma base is the app's base, not a skin that can be unplugged. It loads after
// the shared Nostroma layer and liquid.css, it paints the amber palette, the faces and the square corners,
// nothing loaded after it re-declares those tokens, and the file no longer carries a note
// telling anyone how to remove it. If any of that goes, the app falls back to the layer's
// white page, green accent and rounded corners, and this fails before a screenshot shows it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const crt = read('../src/styles/nostroma-crt.css');
const sheets = read('../src/styles/sheets.ts');
const layer = read('../src/styles/nostroma/tokens.css');

/* Every flat rule of a sheet, so a token can be read from the block that sets it and
   not from anywhere in the file. Comments are stripped first: the layer's header says
   `<html data-theme="dark">`, and that text landed in the first selector, which made
   the light block read as the dark one. Both sheets use both quote styles for the
   attribute, hence the loose match. */
const rules = (css) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+){([^{}]*)}/g)]
  .map(m => ({ selector: m[1].trim(), body: m[2] }));

/** The value a sheet gives a token in one theme, from the block that sets it. */
const value = (css, token, theme) => {
  const dark = theme === 'dark';
  const isDark = (rule) => /data-theme\s*=\s*['"]?dark/.test(rule.selector);
  const sets = (rule) => new RegExp(`${token}\\s*:`).test(rule.body);
  const found = rules(css).filter(sets).find(rule => (dark ? isDark(rule) : !isDark(rule)));
  assert.ok(found, `${token} is set in the ${theme} theme`);
  const declaration = found.body.match(new RegExp(`${token}\\s*:\\s*([^;]+);`));
  assert.ok(declaration, `${token} is declared in the ${theme} theme`);
  return declaration[1].trim();
};

const imported = () => [...sheets.matchAll(/^import '\.\/([\w./-]+)\.css';/gm)].map(m => m[1]);

test('the shared layer loads first, from src/styles/nostroma', () => {
  const order = imported();
  assert.equal(order[0], 'nostroma/tokens', 'the Nostroma layer tokens load first');
  assert.equal(order[1], 'nostroma/components', 'the Nostroma layer components load second');
  assert.ok(!order.some((path) => path.startsWith('kit/')), 'no sheet comes from the retired kit folder');
});

test('the base ships after the shared layer and liquid.css, and nothing invites removing it', () => {
  // Anchored at the line start, so a commented-out import does not count as shipped.
  const order = imported();
  assert.ok(order.includes('nostroma-crt'), 'sheets.ts imports nostroma-crt.css');
  assert.ok(order.indexOf('nostroma-crt') > order.indexOf('liquid'), 'the base loads after liquid.css');
  assert.ok(order.indexOf('nostroma-crt') > order.indexOf('app'), 'the base loads after app.css');
  assert.doesNotMatch(crt, /delete that one import line/i, 'the file no longer says how to go back to the kit');
  assert.doesNotMatch(crt, /\bskin\b[^.]*\boptional/i, 'the base is not described as optional');
  assert.doesNotMatch(crt, /skin on top of the (kit|layer)/i, 'the base is not described as a skin over the shared layer');
});

test('no sheet loaded after the base takes its palette, corners or faces back', () => {
  const order = imported();
  const base = order.indexOf('nostroma-crt');
  assert.ok(base >= 0, 'sheets.ts imports nostroma-crt.css');
  const OWNED = [
    '--ns-bg', '--ns-surface', '--ns-surface-2', '--ns-line', '--ns-ink',
    '--ns-accent', '--ns-focus', '--ns-font', '--ns-font-mono',
    '--ns-r-sm', '--ns-r-md', '--ns-r-lg', '--ns-r-xl', '--ns-r-pill',
  ];
  for (const sheet of order.slice(base + 1)) {
    const css = read(`../src/styles/${sheet}.css`).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const token of OWNED) {
      assert.ok(!new RegExp(`${token}\\s*:`).test(css), `${sheet}.css loads after the base and re-declares ${token}`);
    }
  }
});

/* The tones are not written down here on purpose: a tone can change on purpose, and
   the test should survive that. What it holds is the relation — in each theme the
   base gives every tone a value of its own, and never the shared layer's. If the base stops
   overriding the palette, the two values meet and this fails. */
const TONES = ['--ns-bg', '--ns-surface', '--ns-line', '--ns-ink', '--ns-accent'];
const CORNERS = ['--ns-r-sm', '--ns-r-md', '--ns-r-lg', '--ns-r-xl', '--ns-r-pill'];

test('the base gives each theme its own tone, never the shared layer\'s', () => {
  for (const theme of ['light', 'dark']) {
    for (const token of TONES) {
      const own = value(crt, token, theme);
      const fromLayer = value(layer, token, theme);
      assert.notEqual(own, fromLayer, `${token} in the ${theme} theme comes from the base, not the shared layer`);
    }
  }
});

test('the corners are the base\'s own, and all one geometry', () => {
  const corners = CORNERS.map(token => value(crt, token, 'light'));
  for (const [index, token] of CORNERS.entries()) {
    assert.notEqual(corners[index], value(layer, token, 'light'), `${token} comes from the base, not the shared layer`);
  }
  assert.equal(new Set(corners).size, 1, `every corner is the same (${corners.join(', ')}), so nothing is half rounded`);
});
