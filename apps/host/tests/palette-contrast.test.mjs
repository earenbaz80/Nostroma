// The controls that take the skin's accent are only readable if their pair of
// colours is: the switch knob on its track, the label on a primary button, the
// status dots, the focus ring on what it is drawn over, the four badges
// (generating, reading, queued, error) and the five status pills (plain,
// accent, info, warn, danger), which are text on a tint in the same way. Each
// is measured in every palette the app ships (the amber default and the four
// data-skin palettes, light and dark) at the threshold for its kind: 4.5:1 for
// text, 3:1 for a control's non-text indicator.
//
// The button and badge colours come from their own winning rules, not from a
// guessed token, so changing what those controls paint changes what is measured
// (the primary button is --st-accent-surface, a color-mix, not a solid fill).
//
// 30 Nov 2026: the switch knob was the surface colour and read 1.52:1 on the
// shipped dark theme's amber (1.00:1 on eink dark, where it matched the track).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(import.meta.dirname, '..', 'src');
// Cascade order, the same list styles/sheets.ts loads for these six.
const SHEETS = ['styles/kit/tokens.css', 'styles/kit/components.css', 'styles/app.css', 'styles/annotation-fixes.css', 'styles/liquid.css', 'styles/nostroma-crt.css'];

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
  // The dark attribute inside :not() is the light case, so look for it only
  // outside that negation.
  const bare = part.replace(/:not\(\[data-theme=['"]?dark['"]?\]\)/g, '');
  if (/\[data-theme=['"]?dark['"]?\]/.test(bare) && !state.dark) return false;
  const skin = part.match(/\[data-skin=['"]?([a-z0-9-]+)['"]?\]/)?.[1];
  if (skin && skin !== state.skin) return false;
  return part.includes(':root') || skin !== undefined || part.includes('[data-theme');
}

/** Whether a rule paints something for this state. Descendant rules that reach
 *  one element (a class after a palette selector) are not part of the palette. */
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

/** A property one control's own rule sets, regardless of palette. */
function declarationFor(selector, property) {
  let value = null;
  for (const block of blocks) {
    if (block.selector !== selector) continue;
    const next = declared(block.body, property);
    if (next) value = next;
  }
  return value;
}

/** The background that paints `.st-toggle[aria-checked='true']::after` in this
 *  state: the last matching toggle rule wins. */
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
  return value;
}

const hex = text => {
  const m = text?.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split('').map(c => c + c).join('') : m[1];
  return [...[0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)), 1];
};

const rgbFn = text => {
  const m = text?.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/i);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])] : null;
};

/** Resolve a CSS colour value to [r, g, b, a]: a hex, an rgb()/rgba(), a custom
 *  property, `transparent`, or a color-mix() of any of those in srgb. */
function color(value, state) {
  const text = value?.trim();
  if (!text) return null;
  if (text === 'transparent') return [0, 0, 0, 0];
  const plain = hex(text) ?? rgbFn(text);
  if (plain) return plain;
  const ref = text.match(/^var\((--[a-z0-9-]+)\)$/) ?? text.match(/^(--[a-z0-9-]+)$/);
  if (ref) return color(token(state, ref[1]), state);
  const mix = text.match(/^color-mix\(in srgb,\s*(.+?)(?:\s+([\d.]+)%)?,\s*(.+?)(?:\s+([\d.]+)%)?\)$/i);
  if (mix) {
    const a = color(mix[1], state), b = color(mix[3], state);
    if (!a || !b) return null;
    const shareA = mix[2] !== undefined ? Number(mix[2]) : mix[4] !== undefined ? 100 - Number(mix[4]) : 50;
    const shareB = 100 - shareA;
    const alpha = (a[3] * shareA + b[3] * shareB) / 100;
    if (alpha === 0) return [0, 0, 0, 0];
    const channel = i => Math.round((a[i] * a[3] * shareA + b[i] * b[3] * shareB) / (100 * alpha));
    return [channel(0), channel(1), channel(2), alpha];
  }
  return null;
}

const over = (fg, bg) => [
  ...[0, 1, 2].map(i => Math.round(fg[i] * fg[3] + bg[i] * (1 - fg[3]))),
  1,
];

const linear = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const STATES = [null, 'matrix', 'solarized', 'commander', 'eink']
  .flatMap(skin => [false, true].map(dark => ({ name: `${skin ?? 'amber'} ${dark ? 'dark' : 'light'}`, skin, dark })));

/** Each control: what paints its foreground and background, and the threshold
 *  its kind carries. A fill with an alpha is composited over `under` first. */
const CONTROLS = [
  { name: 'primary button label', selector: '.st-btn--primary', fgProp: 'color', bgProp: 'background', min: 4.5 },
  { name: 'generating badge label', selector: '.st-badge--generating', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--st-surface' },
  { name: 'reading badge label', selector: '.st-badge--reading', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--st-surface' },
  { name: 'queued badge label', selector: '.st-badge--queued', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--st-surface' },
  { name: 'error badge label', selector: '.st-badge--error', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--st-surface' },
  { name: 'status pill label', selector: '.st-pill', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--st-surface' },
  { name: 'accent pill label', selector: '.st-pill--accent', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--st-surface' },
  { name: 'info pill label', selector: '.st-pill--info', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--st-surface' },
  { name: 'warn pill label', selector: '.st-pill--warn', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--st-surface' },
  { name: 'danger pill label', selector: '.st-pill--danger', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--st-surface' },
  { name: 'status dot on a card', fg: '--st-accent', bg: '--st-surface', min: 3 },
  { name: 'focus ring on a card', fg: '--st-focus', bg: '--st-surface', min: 3 },
  { name: 'focus ring on the page', fg: '--st-focus', bg: '--st-bg', min: 3 },
];

function measure(control, state) {
  const fgText = control.fg ?? declarationFor(control.selector, control.fgProp);
  const bgText = control.bg ?? declarationFor(control.selector, control.bgProp);
  const fg = color(fgText, state);
  const bg = color(bgText, state);
  if (!fg || !bg) return { error: `${state.name}: ${control.name} has no resolvable colour (${fgText} on ${bgText})` };
  let fill = bg;
  if (bg[3] < 1) {
    const under = control.under ? color(control.under, state) : null;
    if (!under) return { error: `${state.name}: ${control.name} has a translucent fill and nothing to composite it over` };
    fill = over(bg, under);
  }
  const hexOf = c => `#${c.slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('')}`;
  return { ratio: contrast(fg.slice(0, 3), fill.slice(0, 3)), fgText, bgText, fgHex: hexOf(fg), bgHex: hexOf(fill) };
}

test('every control painted with the accent clears its own threshold in every palette and theme', () => {
  const failures = [];
  const lines = [];
  for (const state of STATES) {
    for (const control of CONTROLS) {
      const result = measure(control, state);
      if (result.error) { failures.push(result.error); continue; }
      lines.push(`${state.name.padEnd(18)} ${control.name.padEnd(22)} ${result.ratio.toFixed(2)}:1 (min ${control.min}) ${result.fgHex} on ${result.bgHex}`);
      if (result.ratio < control.min) failures.push(`${state.name}, ${control.name}: ${result.ratio.toFixed(2)}:1 (min ${control.min})`);
    }
  }
  assert.deepEqual(failures, [], `below the threshold\n${lines.join('\n')}`);
  console.log(lines.join('\n'));
});

test('the on switch knob clears 3:1 against its track in every palette and theme', () => {
  const failures = [];
  const lines = [];
  for (const state of STATES) {
    const accentText = token(state, '--st-accent');
    const knobText = knob(state);
    assert.ok(accentText, `${state.name}: --st-accent is defined`);
    assert.ok(knobText, `${state.name}: a rule paints the on knob`);
    const ratio = contrast(color(knobText, state).slice(0, 3), color(accentText, state).slice(0, 3));
    lines.push(`${state.name.padEnd(20)} knob ${knobText} on ${accentText}: ${ratio.toFixed(2)}:1`);
    if (ratio < 3) failures.push(`${state.name}: ${ratio.toFixed(2)}:1 (knob ${knobText} on ${accentText})`);
  }
  assert.deepEqual(failures, [], `below 3:1\n${lines.join('\n')}`);
});

test('the on switch uses the accent ink for its knob, and the dark override skips the on state', () => {
  const liquid = readFileSync(resolve(SRC, 'styles/liquid.css'), 'utf8');
  assert.match(liquid, /\.st-toggle\[aria-checked='true'\]::after\s*\{[^}]*background:\s*var\(--st-accent-ink\)/,
    'the on knob takes --st-accent-ink');
  assert.match(liquid, /\[data-theme='dark'\]\s*\.st-toggle:not\(\[aria-checked='true'\]\)::after/,
    'the dark knob override stays on the off state');
});

test('the focus outline and the status dot are painted from their accent tokens', () => {
  for (const file of ['styles/app.css', 'styles/nostroma-crt.css']) {
    const css = readFileSync(resolve(SRC, file), 'utf8');
    assert.match(css, /:focus-visible\s*\{[^}]*outline: 2px solid var\(--st-focus\)/, `${file} paints focus from --st-focus`);
  }
  const kit = readFileSync(resolve(SRC, 'styles/kit/components.css'), 'utf8');
  assert.match(kit, /\.st-pill\[data-state="generating"\] \.st-pill__dot\{background:var\(--st-accent\)/,
    'the generating dot takes --st-accent');
});
