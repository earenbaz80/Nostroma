// The switch that is on fills its track with the skin's --st-accent; the knob
// colour is whichever rule wins in the cascade (liquid.css loads last). This
// resolves both from the sheets, per palette and theme, and fails below 3:1:
// the non-text minimum for a control's state indicator. A palette edit and a
// rule edit are both caught here.
//
// 30 Nov 2026: the knob was the surface colour (the ink in dark), which read
// 1.52:1 on the shipped dark theme's amber and 1.69:1 on the kit's dark green.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(import.meta.dirname, '..', 'src');
// Cascade order, the same list styles/sheets.ts loads for these five.
const SHEETS = ['styles/kit/tokens.css', 'styles/app.css', 'styles/annotation-fixes.css', 'styles/liquid.css', 'styles/nostroma-crt.css'];
const MIN = 3;

const blocks = SHEETS.flatMap(file => {
  const css = readFileSync(resolve(SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) =>
    selectors.split(',').map(selector => ({ file, selector: selector.trim(), body })));
});

/** Whether one compound selector applies to a state: a root, the dark attribute
 *  and a skin attribute are the only parts the palettes use. */
function partApplies(part, state) {
  if (part === ':root' || part.startsWith('.st-toggle')) return true;
  if (part.includes(':not([data-theme=\'dark\'])') && state.dark) return false;
  if (/\[data-theme=['"]?dark['"]?\]/.test(part) && !state.dark) return false;
  const skin = part.match(/\[data-skin=['"]?([a-z0-9-]+)['"]?\]/)?.[1];
  if (skin && skin !== state.skin) return false;
  return part.includes(':root') || skin !== undefined || part.includes('[data-theme');
}

/** Whether a rule paints something for this state. Descendant rules that reach
 *  one element (a class after a palettes selector) are not part of the palette. */
function applies(selector, state) {
  if (!selector) return false;
  if (/\.(?!st-toggle)/.test(selector.replace(/::?[a-z-]+/g, ''))) return false;
  return selector.split(/\s+/).every(part => partApplies(part, state));
}

function declared(body, property) {
  const found = body.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+);`));
  return found ? found[1].trim() : null;
}

/** A token's value in a state, last declaration winning. */
function token(state, name) {
  let value = null;
  for (const { selector, body } of blocks) {
    if (!applies(selector, state)) continue;
    const next = declared(body, name);
    if (next) value = next;
  }
  return value;
}

/** The background that paints `.st-toggle[aria-checked='true']::after` in this
 *  state: the last matching toggle rule wins, and a var() is resolved. */
function knob(state) {
  let value = null;
  for (const { selector, body } of blocks) {
    if (!selector.includes('.st-toggle') || !selector.includes('::after')) continue;
    if (selector.includes(':not([aria-checked=\'true\'])')) continue;   // the off state
    if (!selector.includes('[aria-checked=\'true\']') && !/\.st-toggle(::after)?$/.test(selector.trim())) continue;
    if (!applies(selector, state)) continue;
    const next = declared(body, 'background');
    if (next) value = next;
  }
  if (!value) return null;
  const ref = value.match(/^var\((--[a-z0-9-]+)\)$/);
  return ref ? token(state, ref[1]) : value;
}

function rgb(text) {
  const hex = text?.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map(c => c + c).join('') : hex[1];
    return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
  }
  const fn = text?.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+[\d.]+)?\s*\)$/i);
  return fn ? [1, 2, 3].map(i => Number(fn[i])) : null;
}

const linear = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const STATES = [null, 'matrix', 'solarized', 'commander', 'eink']
  .flatMap(skin => [false, true].map(dark => ({ name: `${skin ?? 'amber'} ${dark ? 'dark' : 'light'}`, skin, dark })));

test('the on switch knob clears 3:1 against its track in every palette and theme', () => {
  const failures = [];
  const lines = [];
  for (const state of STATES) {
    const accent = token(state, '--st-accent');
    const knobColor = knob(state);
    assert.ok(accent, `${state.name}: --st-accent is defined`);
    assert.ok(knobColor, `${state.name}: a rule paints the on knob`);
    const ratio = contrast(rgb(knobColor), rgb(accent));
    lines.push(`${state.name.padEnd(20)} knob ${knobColor} on ${accent}: ${ratio.toFixed(2)}:1`);
    if (ratio < MIN) failures.push(`${state.name}: ${ratio.toFixed(2)}:1 (knob ${knobColor} on ${accent})`);
  }
  assert.deepEqual(failures, [], `below ${MIN}:1\n${lines.join('\n')}`);
  console.log(lines.join('\n'));
});

test('the on switch uses the accent ink for its knob, and the dark override skips the on state', () => {
  const liquid = readFileSync(resolve(SRC, 'styles/liquid.css'), 'utf8');
  assert.match(liquid, /\.st-toggle\[aria-checked='true'\]::after\s*\{[^}]*background:\s*var\(--st-accent-ink\)/,
    'the on knob takes --st-accent-ink');
  assert.match(liquid, /\[data-theme='dark'\]\s*\.st-toggle:not\(\[aria-checked='true'\]\)::after/,
    'the dark knob override stays on the off state');
});
