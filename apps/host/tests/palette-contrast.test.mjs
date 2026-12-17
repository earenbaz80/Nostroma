// The controls that take the skin's accent are only readable if their pair of
// colours is: the switch knob on its track, the label on a primary button, the
// status dots, the focus ring on what it is drawn over and the five status pills
// (plain, accent, info, warn, danger), which are text on a tint in the same way. Each
// is measured in every palette the app ships (the amber default and the four
// data-skin palettes, light and dark) at the threshold for its kind: 4.5:1 for
// text, 3:1 for a control's non-text indicator.
//
// The button and pill colours come from their own winning rules, not from a
// guessed token, so changing what those controls paint changes what is measured
// (the primary button is --ns-accent-surface, a color-mix, not a solid fill).
//
// The Control page (serve/web) serves its own copy of the shared layer and its own
// palette, and it is the only producer of the four badge state tints: they left
// the kit when the app stopped drawing them. The same reader measures them
// there, so a colour the page paints cannot go unchecked because it is not one
// of the app's sheets.
//
// 30 Nov 2026: the switch knob was the surface colour and read 1.52:1 on the
// shipped dark theme's amber (1.00:1 on eink dark, where it matched the track).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(import.meta.dirname, '..', 'src');
const PAGE = resolve(import.meta.dirname, '..', '..', '..', 'serve', 'web');
// Cascade order, the same list styles/sheets.ts loads for these six.
const SHEETS = ['styles/nostroma/tokens.css', 'styles/nostroma/components.css', 'styles/app.css', 'styles/annotation-fixes.css', 'styles/liquid.css', 'styles/nostroma-crt.css']
  .map(file => resolve(SRC, file));
// What the Control page's index.html links, in that order: it owns its palette.
const PAGE_SHEETS = ['tokens.css', 'components.css', 'app.css', 'nostroma.css'].map(file => resolve(PAGE, file));

/** Whether one compound selector applies to a state: a root, the dark attribute
 *  and a skin attribute are the only parts the palettes use. */
function partApplies(part, state) {
  if (part === ':root' || part.startsWith('.ns-toggle')) return true;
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
  if (/\.(?!ns-toggle)/.test(selector.replace(/::?[a-z-]+/g, ''))) return false;
  return selector.split(/\s+/).every(part => partApplies(part, state));
}

function declared(body, property) {
  const found = body.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+);`));
  return found ? found[1].trim() : null;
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

/** One set of sheets read into rules, with the lookups every pair needs. The app
 *  and the Control page each pass their own list; the maths is this one copy. */
function reader(files) {
  const blocks = files.flatMap(file => {
    const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) =>
      selectors.split(',').map(selector => ({ file, selector: selector.trim(), body })));
  });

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

  /** The background that paints `.ns-toggle[aria-checked='true']::after` in this
   *  state: the last matching toggle rule wins. */
  function knob(state) {
    let value = null;
    for (const { selector, body } of blocks) {
      if (!selector.includes('.ns-toggle') || !selector.includes('::after')) continue;
      if (selector.includes(':not([aria-checked=\'true\'])')) continue;   // the off state
      if (!selector.includes('[aria-checked=\'true\']') && !/\.ns-toggle(::after)?$/.test(selector.trim())) continue;
      if (!applies(selector, state)) continue;
      const next = declared(body, 'background');
      if (next) value = next;
    }
    return value;
  }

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

  return { blocks, token, declarationFor, color, measure, knob };
}

const app = reader(SHEETS);
const page = reader(PAGE_SHEETS);

const STATES = [null, 'matrix', 'solarized', 'commander', 'eink']
  .flatMap(skin => [false, true].map(dark => ({ name: `${skin ?? 'amber'} ${dark ? 'dark' : 'light'}`, skin, dark })));
const PAGE_STATES = [false, true].map(dark => ({ name: `page ${dark ? 'dark' : 'light'}`, skin: null, dark }));

/** Each control: what paints its foreground and background, and the threshold
 *  its kind carries. A fill with an alpha is composited over `under` first. */
const CONTROLS = [
  { name: 'primary button label', selector: '.ns-btn--primary', fgProp: 'color', bgProp: 'background', min: 4.5 },
  { name: 'status pill label', selector: '.ns-pill', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--ns-surface' },
  { name: 'accent pill label', selector: '.ns-pill--accent', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--ns-surface' },
  { name: 'info pill label', selector: '.ns-pill--info', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--ns-surface' },
  { name: 'warn pill label', selector: '.ns-pill--warn', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--ns-surface' },
  { name: 'danger pill label', selector: '.ns-pill--danger', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--ns-surface' },
  { name: 'status dot on a card', fg: '--ns-accent', bg: '--ns-surface', min: 3 },
  { name: 'focus ring on a card', fg: '--ns-focus', bg: '--ns-surface', min: 3 },
  { name: 'focus ring on the page', fg: '--ns-focus', bg: '--ns-bg', min: 3 },
];

/** The four badge state tints of the Control page. They are the page's own rules
 *  in its own nostroma.css now, so a missing one is a missing measurement (an
 *  error), not a row that quietly disappears. */
const BADGE_TINTS = [
  { name: 'reading badge label', selector: '.ns-badge--reading', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--ns-surface' },
  { name: 'generating badge label', selector: '.ns-badge--generating', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--ns-surface' },
  { name: 'queued badge label', selector: '.ns-badge--queued', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--ns-surface' },
  { name: 'error badge label', selector: '.ns-badge--error', fgProp: 'color', bgProp: 'background', min: 4.5, under: '--ns-surface' },
];

test('every control painted with the accent clears its own threshold in every palette and theme', () => {
  const failures = [];
  const lines = [];
  for (const state of STATES) {
    for (const control of CONTROLS) {
      const result = app.measure(control, state);
      if (result.error) { failures.push(result.error); continue; }
      lines.push(`${state.name.padEnd(18)} ${control.name.padEnd(22)} ${result.ratio.toFixed(2)}:1 (min ${control.min}) ${result.fgHex} on ${result.bgHex}`);
      if (result.ratio < control.min) failures.push(`${state.name}, ${control.name}: ${result.ratio.toFixed(2)}:1 (min ${control.min})`);
    }
  }
  assert.deepEqual(failures, [], `below the threshold\n${lines.join('\n')}`);
  console.log(lines.join('\n'));
});

test('the Control page badge tints clear 4.5:1 in its own light and dark palettes', () => {
  const failures = [];
  const lines = [];
  for (const state of PAGE_STATES) {
    for (const control of BADGE_TINTS) {
      const result = page.measure(control, state);
      if (result.error) { failures.push(result.error); continue; }
      lines.push(`${state.name.padEnd(12)} ${control.name.padEnd(22)} ${result.ratio.toFixed(2)}:1 (min ${control.min}) ${result.fgHex} on ${result.bgHex}`);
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
    const accentText = app.token(state, '--ns-accent');
    const knobText = app.knob(state);
    assert.ok(accentText, `${state.name}: --ns-accent is defined`);
    assert.ok(knobText, `${state.name}: a rule paints the on knob`);
    const ratio = contrast(app.color(knobText, state).slice(0, 3), app.color(accentText, state).slice(0, 3));
    lines.push(`${state.name.padEnd(20)} knob ${knobText} on ${accentText}: ${ratio.toFixed(2)}:1`);
    if (ratio < 3) failures.push(`${state.name}: ${ratio.toFixed(2)}:1 (knob ${knobText} on ${accentText})`);
  }
  assert.deepEqual(failures, [], `below 3:1\n${lines.join('\n')}`);
});

test('the on switch uses the accent ink for its knob, and the dark override skips the on state', () => {
  const liquid = readFileSync(resolve(SRC, 'styles/liquid.css'), 'utf8');
  assert.match(liquid, /\.ns-toggle\[aria-checked='true'\]::after\s*\{[^}]*background:\s*var\(--ns-accent-ink\)/,
    'the on knob takes --ns-accent-ink');
  assert.match(liquid, /\[data-theme='dark'\]\s*\.ns-toggle:not\(\[aria-checked='true'\]\)::after/,
    'the dark knob override stays on the off state');
});

test('the focus outline is painted from its accent token', () => {
  for (const file of ['styles/app.css', 'styles/nostroma-crt.css']) {
    const css = readFileSync(resolve(SRC, file), 'utf8');
    assert.match(css, /:focus-visible\s*\{[^}]*outline: 2px solid var\(--ns-focus\)/, `${file} paints focus from --ns-focus`);
  }
});

// The palette's live row is the one the keyboard will open. It used to take
// --ns-surface-2, the same fill its hover paints, so the two states marked one
// row and the row read at 1.07:1 against the panel in dark. It paints an accent
// tint and a left bar now; the fill is measured on the panel it sits on, and the
// bar at the threshold for a control's non-text indicator.
test('the palette\'s live row keeps a fill and a left bar that stand apart from the panel', () => {
  const SELECTOR = ".palette__row[aria-selected='true']";
  const fillText = app.declarationFor(SELECTOR, 'background');
  const barText = app.declarationFor(SELECTOR, 'box-shadow');
  assert.ok(fillText, 'a rule paints the live row');
  assert.match(barText ?? '', /inset 3px 0 0 0 var\(--ns-accent\)/, 'the live row carries a 3px accent bar on its left edge');
  const failures = [];
  const lines = [];
  for (const state of STATES) {
    const fill = app.color(fillText, state);
    const panel = app.color(app.token(state, '--ns-surface'), state);
    const accent = app.color(app.token(state, '--ns-accent'), state);
    if (!fill || !panel || !accent) {
      failures.push(`${state.name}: the live row or its panel has no resolvable colour`);
      continue;
    }
    // The row's fill is translucent: it is seen over the panel, so measure that.
    const seen = over(fill, panel);
    const fillRatio = contrast(seen.slice(0, 3), panel.slice(0, 3));
    const barRatio = contrast(accent.slice(0, 3), panel.slice(0, 3));
    lines.push(`${state.name.padEnd(18)} fill ${fillRatio.toFixed(2)}:1 (min 1.2)   bar ${barRatio.toFixed(2)}:1 (min 3)`);
    if (fillRatio < 1.2) failures.push(`${state.name}, live row fill: ${fillRatio.toFixed(2)}:1 (min 1.2)`);
    if (barRatio < 3) failures.push(`${state.name}, live row bar: ${barRatio.toFixed(2)}:1 (min 3)`);
  }
  assert.deepEqual(failures, [], `below the threshold\n${lines.join('\n')}`);
  console.log(lines.join('\n'));
});

// A dialog's edge is drawn by a plate 1px outside the box, and the dialog's
// overflow clips it: in light only the two cut diagonals kept a line, and the
// straight edges fell back to the shadow (1.10:1 against the page). The surface
// layer paints a 1px ring in --ns-dialog-line now. This reads that rule and
// measures the tone on the surface it frames; dark keeps its own edge.
test('a light dialog draws a 1px edge in the darker line tone', () => {
  const liquid = readFileSync(resolve(SRC, 'styles/liquid.css'), 'utf8');
  const shell = readFileSync(resolve(SRC, 'styles/instrument-shell.css'), 'utf8');
  assert.match(liquid, /:root:not\(\[data-theme='dark'\]\)\s*\{\s*--ns-dialog-line:\s*color-mix\(in srgb, var\(--ns-line\) 60%, var\(--ns-ink\)\)/,
    'the light dialog line is a darker tint of --ns-line');
  assert.match(shell, /:root:not\(\[data-theme='dark'\]\) \.dialog-surface::before,\s*:root:not\(\[data-theme='dark'\]\) \.modal::before,\s*:root:not\(\[data-theme='dark'\]\) \.menu::before[^{]*\{[^}]*background:\s*transparent/,
    'the plate outside the box stays clear: one edge recipe for dialogs and menus');
  assert.match(shell, /:root:not\(\[data-theme='dark'\]\) \.dialog-surface::after,\s*:root:not\(\[data-theme='dark'\]\) \.modal::after,\s*:root:not\(\[data-theme='dark'\]\) \.menu::after[^{]*\{[^}]*box-shadow:\s*inset 0 0 0 1px var\(--ns-dialog-line\)/,
    'the rings paint a 1px line in the darker tone');
  const failures = [];
  const lines = [];
  for (const state of STATES.filter(s => !s.dark)) {
    const tone = app.color('var(--ns-dialog-line)', state);
    const surface = app.color(app.token(state, '--ns-surface'), state);
    if (!tone || !surface) {
      failures.push(`${state.name}: the dialog line has no resolvable colour`);
      continue;
    }
    const ratio = contrast(tone.slice(0, 3), surface.slice(0, 3));
    lines.push(`${state.name.padEnd(18)} dialog line ${ratio.toFixed(2)}:1 (min 3)`);
    if (ratio < 3) failures.push(`${state.name}, dialog line: ${ratio.toFixed(2)}:1 (min 3)`);
  }
  assert.deepEqual(failures, [], `below the threshold\n${lines.join('\n')}`);
  console.log(lines.join('\n'));
  // The tone is the light theme's: dark resolves no value for it.
  assert.equal(app.color('var(--ns-dialog-line)', { name: 'amber dark', skin: null, dark: true }), null,
    'the dark theme keeps its own edge');
});

// Menus and the select popover painted their edge in --ns-line while the dialog
// beside them had the darker tone: one family, two lines, and the pale one read
// 1.57:1 on the surface. Both take --ns-dialog-line in light now, the menu
// through the same 1px ring as a dialog and the popover through its own border.
// This reads those two rules so a return to --ns-line fails here, and measures
// the tone they paint on the surface it frames.
test('a light menu and a light select draw their edge in the dialog tone', () => {
  const liquid = readFileSync(resolve(SRC, 'styles/liquid.css'), 'utf8');
  const shell = readFileSync(resolve(SRC, 'styles/instrument-shell.css'), 'utf8');
  assert.match(shell, /:root:not\(\[data-theme='dark'\]\) \.menu::after[^{]*\{[^}]*box-shadow:\s*inset 0 0 0 1px var\(--ns-dialog-line\)/,
    'the menu rings itself in the dialog tone');
  assert.match(liquid, /:root:not\(\[data-theme='dark'\]\) \.select__pop\s*\{[^}]*border-color:\s*var\(--ns-dialog-line\)/,
    'the select popover draws its border in the dialog tone');
  const failures = [];
  const lines = [];
  for (const state of STATES.filter(s => !s.dark)) {
    const tone = app.color('var(--ns-dialog-line)', state);
    const surface = app.color(app.token(state, '--ns-surface'), state);
    const pale = app.color(app.token(state, '--ns-line'), state);
    if (!tone || !surface || !pale) {
      failures.push(`${state.name}: the menu edge has no resolvable colour`);
      continue;
    }
    const ratio = contrast(tone.slice(0, 3), surface.slice(0, 3));
    const paleRatio = contrast(pale.slice(0, 3), surface.slice(0, 3));
        lines.push(`${state.name.padEnd(18)} menu/select edge ${ratio.toFixed(2)}:1 (min 3)   --ns-line would be ${paleRatio.toFixed(2)}:1`);
    if (ratio < 3) failures.push(`${state.name}, menu/select edge: ${ratio.toFixed(2)}:1 (min 3)`);
  }
  assert.deepEqual(failures, [], `below the threshold\n${lines.join('\n')}`);
  console.log(lines.join('\n'));
});

// The popover was the last of that family on --ns-line: its 1px border read
// 1.57:1 against the surface, beside a menu at 3.46:1. It takes the menu's tone in
// both themes now, --ns-dialog-line in light and --ns-menu-line in dark, and this
// reads the two rules and measures the tone each paints on the surface it frames.
test('the popover draws its edge in the menu tone, in light and in dark', () => {
  const liquid = readFileSync(resolve(SRC, 'styles/liquid.css'), 'utf8');
  assert.match(liquid, /:root:not\(\[data-theme='dark'\]\) \.telepop\s*\{[^}]*border-color:\s*var\(--ns-dialog-line\)/,
    'the light popover draws its border in the dialog tone, as the menu does');
  assert.match(liquid, /\[data-theme='dark'\] \.telepop\s*\{[^}]*border-color:\s*var\(--ns-menu-line\)/,
    'the dark popover draws its border in the dark menu tone');
  const failures = [];
  const lines = [];
  for (const state of STATES) {
    const name = state.dark ? '--ns-menu-line' : '--ns-dialog-line';
    const tone = app.color(`var(${name})`, state);
    const surface = app.color(app.token(state, '--ns-surface'), state);
    const pale = app.color(app.token(state, '--ns-line'), state);
    if (!tone || !surface || !pale) {
      failures.push(`${state.name}: the popover edge has no resolvable colour`);
      continue;
    }
    const ratio = contrast(tone.slice(0, 3), surface.slice(0, 3));
    const paleRatio = contrast(pale.slice(0, 3), surface.slice(0, 3));
    lines.push(`${state.name.padEnd(18)} popover edge ${ratio.toFixed(2)}:1 (min 3)   --ns-line would be ${paleRatio.toFixed(2)}:1`);
    if (ratio < 3) failures.push(`${state.name}, popover edge: ${ratio.toFixed(2)}:1 (min 3)`);
  }
  assert.deepEqual(failures, [], `below the threshold\n${lines.join('\n')}`);
  console.log(lines.join('\n'));
});

// The other floats on that 1px edge kept --ns-line: a chat's tooltip, Quote, the
// dictation notice and the PDF bar measured 1.57:1 in light and 1.46:1 in dark,
// the same pale line the popover had. They take the menu tone too. This reads the
// four selectors in both themes and measures the tone on the surface they frame.
const FLOATS = ['nav-chat-tooltip', 'quote-selection', 'dictation-feedback', 'pdf-controls'];

test('the tooltip, Quote, dictation and the PDF bar draw the menu tone, in light and in dark', () => {
  const liquid = readFileSync(resolve(SRC, 'styles/liquid.css'), 'utf8');
  for (const name of FLOATS) {
    assert.match(liquid, new RegExp(`:root:not\\(\\[data-theme='dark'\\]\\) \\.${name}[^{]*\\{[^}]*border-color:\\s*var\\(--ns-dialog-line\\)`),
      `.${name} draws its light border in the dialog tone, as the menu does`);
    assert.match(liquid, new RegExp(`\\[data-theme='dark'\\] \\.${name}[^{]*\\{[^}]*border-color:\\s*var\\(--ns-menu-line\\)`),
      `.${name} draws its dark border in the dark menu tone`);
  }
  const failures = [];
  const lines = [];
  for (const state of STATES) {
    const name = state.dark ? '--ns-menu-line' : '--ns-dialog-line';
    const tone = app.color(`var(${name})`, state);
    const surface = app.color(app.token(state, '--ns-surface'), state);
    const pale = app.color(app.token(state, '--ns-line'), state);
    if (!tone || !surface || !pale) {
      failures.push(`${state.name}: the float edge has no resolvable colour`);
      continue;
    }
    const ratio = contrast(tone.slice(0, 3), surface.slice(0, 3));
    const paleRatio = contrast(pale.slice(0, 3), surface.slice(0, 3));
    lines.push(`${state.name.padEnd(18)} float edge ${ratio.toFixed(2)}:1 (min 3)   --ns-line would be ${paleRatio.toFixed(2)}:1`);
    if (ratio < 3) failures.push(`${state.name}, float edge: ${ratio.toFixed(2)}:1 (min 3)`);
  }
  assert.deepEqual(failures, [], `below the threshold\n${lines.join('\n')}`);
  console.log(lines.join('\n'));
});

// The command palette is a .modal, and a modal clips the plate outside its box
// (overflow: hidden): in dark no line was drawn at all, so the scrim met the fill
// at 1.08:1. The ring goes inside the box with --ns-menu-line, as the menu's does.
// The light modal already rings itself in --ns-dialog-line. This reads the dark
// rule and measures the tone each theme paints on the surface it frames.
test('the palette rings itself inside its box in the menu tone, in light and in dark', () => {
  const shell = readFileSync(resolve(SRC, 'styles/instrument-shell.css'), 'utf8');
  assert.match(shell, /\[data-theme='dark'\] \.modal::after[^{]*\{[^}]*box-shadow:\s*inset 0 0 0 1px var\(--ns-menu-line\)/,
    'the dark palette rings itself in the dark menu tone');
  const failures = [];
  const lines = [];
  for (const state of STATES) {
    const name = state.dark ? '--ns-menu-line' : '--ns-dialog-line';
    const tone = app.color(`var(${name})`, state);
    const surface = app.color(app.token(state, '--ns-surface'), state);
    if (!tone || !surface) {
      failures.push(`${state.name}: the palette edge has no resolvable colour`);
      continue;
    }
    const ratio = contrast(tone.slice(0, 3), surface.slice(0, 3));
    lines.push(`${state.name.padEnd(18)} palette edge ${ratio.toFixed(2)}:1 (min 3)`);
    if (ratio < 3) failures.push(`${state.name}, palette edge: ${ratio.toFixed(2)}:1 (min 3)`);
  }
  assert.deepEqual(failures, [], `below the threshold\n${lines.join('\n')}`);
  console.log(lines.join('\n'));
});

// A dialog clips the same plate (the settings sheet is .dialog-surface with
// overflow: hidden), so in dark it drew no line either: none of the 1200 pixels
// over its top edge held the tone, against 1168 in light. The ring goes inside
// the box with --ns-menu-line, as the palette's and the menu's do. The light ring
// is the dialog group above.
test('the dark dialog rings itself inside its box in the menu tone', () => {
  const shell = readFileSync(resolve(SRC, 'styles/instrument-shell.css'), 'utf8');
  assert.match(shell, /\[data-theme='dark'\] \.dialog-surface::after[^{]*\{[^}]*box-shadow:\s*inset 0 0 0 1px var\(--ns-menu-line\)/,
    'the dark dialog rings itself in the dark menu tone');
  const failures = [];
  const lines = [];
  for (const state of STATES.filter(s => s.dark)) {
    const tone = app.color('var(--ns-menu-line)', state);
    const surface = app.color(app.token(state, '--ns-surface'), state);
    if (!tone || !surface) {
      failures.push(`${state.name}: the dialog edge has no resolvable colour`);
      continue;
    }
    const ratio = contrast(tone.slice(0, 3), surface.slice(0, 3));
    lines.push(`${state.name.padEnd(18)} dialog edge ${ratio.toFixed(2)}:1 (min 3)`);
    if (ratio < 3) failures.push(`${state.name}, dialog edge: ${ratio.toFixed(2)}:1 (min 3)`);
  }
  assert.deepEqual(failures, [], `below the threshold\n${lines.join('\n')}`);
  console.log(lines.join('\n'));
});

// The usage card was the weakest plate on the screen: its line is --ns-line-soft,
// 1.15:1 in dark and 1.30:1 in light, and the plate around it reads as none. It
// takes a ring inside the box in the menu tone, as the palette, the dialogs and
// the menu do. This reads both rules and measures the tone on its surface.
test('the usage card rings itself inside its box in the menu tone, in light and in dark', () => {
  const shell = readFileSync(resolve(SRC, 'styles/instrument-shell.css'), 'utf8');
  assert.match(shell, /:root:not\(\[data-theme='dark'\]\) \.usage-card::after[^{]*\{[^}]*box-shadow:\s*inset 0 0 0 1px var\(--ns-dialog-line\)/,
    'the light usage card rings itself in the dialog tone');
  assert.match(shell, /\[data-theme='dark'\] \.usage-card::after[^{]*\{[^}]*box-shadow:\s*inset 0 0 0 1px var\(--ns-menu-line\)/,
    'the dark usage card rings itself in the dark menu tone');
  // The plate lives in instrument-shell.css too: the soft line has to be cleared
  // there or it shows just outside the ring.
  assert.match(shell, /:root \.usage-card::before\s*\{[^}]*background:\s*transparent/,
    'the plate outside the box stays clear, so the pale soft line does not sit beside the ring');
  const failures = [];
  const lines = [];
  for (const state of STATES) {
    const name = state.dark ? '--ns-menu-line' : '--ns-dialog-line';
    const tone = app.color(`var(${name})`, state);
    const surface = app.color(app.token(state, '--ns-surface'), state);
    const soft = app.color(app.token(state, '--ns-line-soft'), state);
    if (!tone || !surface) {
      failures.push(`${state.name}: the usage card edge has no resolvable colour`);
      continue;
    }
    const ratio = contrast(tone.slice(0, 3), surface.slice(0, 3));
    const softRatio = soft ? contrast(soft.slice(0, 3), surface.slice(0, 3)) : NaN;
    lines.push(`${state.name.padEnd(18)} usage card edge ${ratio.toFixed(2)}:1 (min 3)   --ns-line-soft would be ${softRatio.toFixed(2)}:1`);
    if (ratio < 3) failures.push(`${state.name}, usage card edge: ${ratio.toFixed(2)}:1 (min 3)`);
  }
  assert.deepEqual(failures, [], `below the threshold\n${lines.join('\n')}`);
  console.log(lines.join('\n'));
});

// The edge of a plate was spread over two sheets: the plate and its fill in
// instrument-shell.css, the ring and the clear plate in liquid.css, and the usage
// card had to reach into the sheet that loads last to clear its own plate. One
// sheet owns the whole recipe now, beside the layers it closes, and this holds it
// there: no plate or ring selector is left in liquid.css, and the three rules
// that finish the recipe each name all four surfaces.
test('the plate and the ring live in one sheet, beside the layers they close', () => {
  const liquid = readFileSync(resolve(SRC, 'styles/liquid.css'), 'utf8');
  const shell = readFileSync(resolve(SRC, 'styles/instrument-shell.css'), 'utf8');
  for (const surface of ['dialog-surface', 'modal', 'menu', 'usage-card'])
    assert.doesNotMatch(liquid, new RegExp(`\\.${surface}::(before|after)`),
      `liquid.css keeps no plate or ring rule for .${surface}`);
  const rules = [
    /:root:not\(\[data-theme='dark'\]\) \.dialog-surface::before,[\s\S]*?:root \.usage-card::before\s*\{[^}]*background:\s*transparent/,
    /:root:not\(\[data-theme='dark'\]\) \.dialog-surface::after,[\s\S]*?:root:not\(\[data-theme='dark'\]\) \.usage-card::after\s*\{[^}]*box-shadow:\s*inset 0 0 0 1px var\(--ns-dialog-line\)/,
    /\[data-theme='dark'\] \.menu::after,[\s\S]*?\[data-theme='dark'\] \.usage-card::after\s*\{[^}]*box-shadow:\s*inset 0 0 0 1px var\(--ns-menu-line\)/,
  ];
  for (const rule of rules)
    assert.match(shell, rule, 'one rule of the edge recipe, with all four surfaces, in instrument-shell.css');
});
