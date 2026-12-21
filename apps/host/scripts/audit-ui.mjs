#!/usr/bin/env node
/**
 * Nostroma UI audit.
 *
 *   node scripts/audit-ui.mjs
 *
 * Static checks over every stylesheet in src/styles and the shared Nostroma layer.
 * Everything it asserts is a rule from src/styles/app.css's header comment or
 * docs/interaction-guidelines.md, so a failure means one of those documents and
 * the code disagree.
 *
 * Every sheet is scanned, not only the two that were scanned first: a rule
 * appended in a later file ships just the same, and workbench.css added 9–10 px
 * labels that no check ever saw. The sheets that predate the audit carry a
 * recorded ceiling below, which may only shrink; anything else is held at zero,
 * so a new file or a new rule is enforced from its first line.
 *
 * Exits non-zero when anything fails, so it can gate a release.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STYLE_DIR = join(ROOT, 'src/styles');
const NOSTROMA_LAYER = join(ROOT, 'src/styles/nostroma');

/**
 * Every stylesheet in src/styles, read from the folder rather than listed, so a
 * new sheet is scanned the day it lands. `app.css` first because it declares the
 * tokens and the header these rules come from; the rest follow in name order.
 */
const APP_SHEETS = readdirSync(STYLE_DIR)
  .filter((name) => name.endsWith('.css'))
  .sort((a, b) => (a === 'app.css' ? -1 : b === 'app.css' ? 1 : a.localeCompare(b)))
  .map((name) => ({ name, css: readFileSync(join(STYLE_DIR, name), 'utf8') }));

/**
 * The sheets that predate this audit, and how many design-system failures each
 * one already has. They are debt, not permission: the number is a ceiling that
 * may only fall, and a sheet that is not listed here is held at zero. When you
 * bring a sheet's count down, lower its ceiling in the same change; when it
 * reaches zero, remove the entry so the sheet becomes strict.
 */
const LEGACY_BUDGET = {
  'annotation-fixes.css': 57,
  'board.css': 1,
  'gpu-roles.css': 2,
  'monitor.css': 4,
  'nostroma-crt.css': 5,
  'onboarding.css': 59,
  'time-skip.css': 14,
};

const KIT_SCALES = {
  radius: new Set(['8px', '14px', '20px', '24px', '9999px', '999px', '50%', '6px', '10px', '12px', '15px', '16px', '2px', '1.5px', 'inherit', '0']),
  fontSize: new Set(['11px', '12px', '13px', '14px', '15px', '16px', '17px', '18px', '19px', '22px', '24px', '30px', '32px', '40px', 'inherit']),
  shadow: [
    /^var\(--ns-sh-(card|bar|pop)\)/, // the layer's three elevation tokens
    /^var\(--ns-accent-surface-shadow\)/, // the accent-filled surfaces' own elevation
    /^none$/,
    /^inset/, // specular edges and focus rings
    /^0 0 0 \d+px var\(--ns-/, // halo rings
    /* The crosses of a failed reply are lit, not raised: a glow of the danger
       token, on the one element that carries that state. It is the only glow
       the system has, so the form names the token rather than a radius. */
    /^0 0 \d+px \d+px color-mix\(in srgb, var\(--ns-danger\) \d+%, transparent\)$/,
  ],
};

/** Durations that belong to a looping indicator, not to a transition. */
const LOOP_DURATION_OK = new Set([
  '1s', '720ms', '1.1s', '1.15s', '1.4s', '1.6s', '1.8s',
  '420ms', '560ms', '260ms', // spring pops and the step marker
  '1.9s', '2.73s', '620ms', // Nono: the breathing crosses (1.9 s), the lattice loop while a reply streams (2.73 s), and the pulse when one fails
  '3.2s', // the working loop's dots (LoopDots), while a turn runs
  '3.6s', // Nono asleep: one z drifts up and out before the next
]);

/** The only infinite animations allowed, and why. */
const INFINITE_OK = new Set([
  'ns-slide',  // indeterminate progress
  'ns-pulse',  // busy dot
  'ns-typing', // assistant is composing
  'ns-blink',  // text caret
  'ns-scan',   // hardware probe sweep (first run only)
  'ns-spin',   // install stage spinner
  'ns-ripple', // "ready" ring, first run only
  'ns-loop-dots', // the working signal (LoopDots), shown only while a turn runs
  'ns-breathe', // a chat that is still working: the halo and the row's edge
  'nono-twist-back', // Nono: the lattice's back layer turning while a reply streams
  'nono-twist-face-back', // Nono: the back layer's dots facing the screen
  'nono-twist-face-front', // Nono: the front layer's dots facing the screen
  'nono-twist-face-mid', // Nono: the mid layer's dots facing the screen
  'nono-twist-front', // Nono: the lattice's front layer turning
  'nono-twist-mid', // Nono: the lattice's mid layer turning
  'nono-oops-breathe', // Nono: the two crosses breathing after a failed reply
  'nono-zzz', // Nono asleep: one z drifts up and out before the next
  'ns-nav-led', // the sidebar icon under the pointer: an LED, only while it is hovered or focused
  'ns-exp-flow', // expert routing stream, shown only while the model reads or writes
]);

/** Layout properties that must never be transitioned (they thrash layout). */
const LAYOUT_PROPS = ['width', 'height', 'top', 'left', 'right', 'bottom', 'margin', 'padding', 'font-size'];

/**
 * Surfaces allowed to carry a material. Every one of them overlays content that
 * moves underneath; anything else would pay for a compositor pass and show
 * nothing.
 */
const BLUR_ALLOWED = new Set([
  '.main__head',
  '.focusbar',
  '.composer',
  '.slashmenu',
  '.select__pop',
  '.menu',
  '.telepop',
  '.scrim',
  ".scrim[data-open='true']", // the same scrim, once it is showing
  '.dialog-scrim', // the sheet's scrim: it frosts the whole working screen
  '.config-savebar', // floating commit controls
  '.mobile-bar', // compact navigation controls
  '.ns-toast--toned',
  '.nav', // the navigation layer over the ambient depth layer
]);

/**
 * Surfaces whose type size is measured from a CSS variable instead of a scale
 * step. The Boot drawing is scaled to its own box (`--boot-inner`, read from the
 * rendered marks), so no fixed step fits it: `min()` there is the size the
 * drawing needs, and it still resolves to a var. Anything else uses the scale.
 */
const MEASURED_SIZE = new Set(['.boot__name']);

/**
 * Surfaces that genuinely float above the page, and so may carry an elevation
 * shadow. A card sitting on the page background does not float: its shadow only
 * added a second edge next to the hairline.
 */
const ELEVATION_ALLOWED = new Set([
  '.modal',
  '.dialog-surface', // modal content sheet
  '.message-overflow[open] > div', // floating message menu
  '.app[data-nav-open=\'true\'] > .nav', // dismissible navigation sheet
  '.ns-tab[aria-checked=\'true\']', // selected segmented control
  '.nav-new', // primary action affordance
  '.nav-new.ns-btn--primary', // the same affordance, with its accent recipe
  '.ns-drawer.sheet',
  '.slashmenu',
  '.select__pop',
  '.menu',
  '.telepop',
  '.setup__panel',
  '.setupmodal__surface',
  '.ns-tablewrap',
  '.ns-toast--toned',
  // The jump-to-latest pill sits above a scrolling transcript, so it genuinely
  // overlaps moving content — the same test the other entries pass.
  '.jumplatest',
  '.quote-selection', // the Quote button that floats beside selected words (#4785)
  '.ns-btn--primary', // the accent fill's own lift
  '.workbench', // the dock floats over the conversation; as a drawer it is the whole layer
  '.ns-slider::-webkit-slider-thumb', // a control affordance: the thumb needs to read against its track
  '.ns-toggle::after', // same: the knob needs to read against its track
  '.family-switch button[aria-selected="true"]', // a selected segmented control, like .ns-tab
  '.native-choice__col .native-resource-choice button[data-selected="true"]', // same
]);

/**
 * Controls, which Liquid Glass specifies as capsules. A control is something you
 * press or type into; a surface is something content sits on, and those stay on
 * the layer's 8/14/20/24 scale.
 */
const CAPSULE_CONTROLS = ['.ns-btn', '.ns-input', '.ns-tab', '.navitem', '.navsession', '.slashmenu__item', '.treerow'];

/** Literal colours that are deliberate and documented. */
const DOCUMENTED_LITERALS = ['#05261b', '#12c68e', '#0a7a55'];

/**
 * The only selector allowed to paint a gradient: the single ambient depth layer.
 *
 * The flat-surface rule exists so surfaces read as paper rather than decoration.
 * Depth was the one thing it could not express, and the navigation material has
 * nothing to sample over a flat fill. A fixed, two-field wash on the page — too
 * quiet to read as a gradient at ~1.04:1 — is the smallest thing that makes the
 * glass mean anything. It is body-only, it never moves, and both reduced-
 * transparency gates remove it. See src/styles/liquid.css §1.
 */
const AMBIENT_SELECTORS = new Set(['body']);

const failures = [];
const notes = [];
const fail = (file, line, message) => failures.push({ file, line, message });

/* ------------------------------------------------------------ app sheets -- */

/**
 * Scan one app stylesheet for the design-system, motion and material rules.
 *
 * Run over every sheet in the cascade, not only app.css: a rule appended in a
 * later file ships just the same, and the "audit palette" block that broke AA on
 * the primary button survived precisely because it had never been scanned.
 */
function scanStylesheet(file, css) {
  const lines = css.split('\n');
  let selector = '(top level)';
  let inKeyframes = false;

  lines.forEach((raw, i) => {
    const line = raw.replace(/\/\*.*?\*\//g, '');
    const n = i + 1;

  // Selectors are usually indented inside a media query or a nested block, so
  // the line is trimmed before it is recognised. Without this every indented
  // rule was attributed to "(top level)", and the material and elevation
  // allowlists — which match on the selector — rejected most of the file.
  const sel = line.trim().match(/^([^@{}\s][^{}]*)\{$/);
  if (sel) selector = sel[1].trim();
  // A whole rule on one line (`a, b { … }`) never ends with `{`, so it used to
  // be attributed to whatever rule ran before it — which is why a shadow on a
  // segmented control was reported against `.menu .response-stats`. The rule's
  // own selector is used for its declarations.
  let selectorForLine = selector;
  if (!sel && !inKeyframes) {
    const inline = line.trim().match(/^([^@{}][^{}]*?)\s*\{/);
    if (inline && /\}/.test(line)) selectorForLine = inline[1].trim();
  }
  // A one-line `@keyframes name { … }` opens and closes on the same line, so it
  // must not switch the tracker on: it never sees a closing brace at column 0,
  // and every rule after it was then treated as part of an animation — which
  // disabled the one-line selector attribution above.
  if (/@keyframes/.test(line) && !/\}/.test(line)) inKeyframes = true;
  if (inKeyframes && /^\}/.test(raw)) inKeyframes = false;

  /* The last declaration of a rule has no `;` before its `}` — and in a minified
     one-line rule that is the whole tail: `…;box-shadow:var(--ns-sh-card)}`.
     Reading only up to a `;` never saw it, so the final declaration of every
     rule went unchecked. A value ends at the first `;`, `{` or `}`, and the
     declaration ends there or at the line's end. */
  for (const [, prop, rawValue] of line.matchAll(/([a-z-]+)\s*:\s*([^;{}\s][^;{}]*)(?=;|}|$)/g)) {
    const value = rawValue.trim();

    // --- static design-system rules -------------------------------------
    if (prop === 'border-radius') {
      for (const part of value.split(/\s+/)) {
        if (!KIT_SCALES.radius.has(part) && !part.startsWith('var(') && !part.includes('%')) {
          fail(file, n, `off-scale radius "${part}" in ${selectorForLine}`);
        }
      }
    }
    if (prop === 'font-size' && !value.startsWith('var(') && !value.includes('clamp') && !KIT_SCALES.fontSize.has(value)
        && !(MEASURED_SIZE.has(selectorForLine) && value.includes('var('))) {
      fail(file, n, `off-scale font-size "${value}" in ${selectorForLine}`);
    }
    /* The `font` shorthand hides a size from the check above: workbench.css's
       label rules wrote `font: 600 9px/1 …`, and the audit never saw them. */
    if (prop === 'font' && !value.includes('var(') && !/inherit|initial|unset/.test(value)) {
      const size = value.match(/(?:^|\s)(\d+(?:\.\d+)?(?:px|rem|em))(?=\/|\s|$)/)?.[1];
      if (size && !KIT_SCALES.fontSize.has(size)) {
        fail(file, n, `off-scale font-size "${size}" in ${selectorForLine} (font shorthand)`);
      }
    }
    if (prop === 'box-shadow' && !KIT_SCALES.shadow.some((re) => re.test(value))) {
      fail(file, n, `shadow is not a layer token: "${value}" in ${selectorForLine}`);
    }
    if (/gradient|radial|conic/.test(value) && prop.startsWith('background') && !AMBIENT_SELECTORS.has(selector)) {
      fail(file, n, `gradient in ${selectorForLine} — the system is flat`);
    }
    if (/^(color|background|background-color|border-color)$/.test(prop)) {
      const literals = value.match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g);
      if (literals && !value.includes('data:image') && !value.includes('currentColor')
          && !DOCUMENTED_LITERALS.some((d) => value.includes(d))) {
        fail(file, n, `literal colour "${value}" in ${selectorForLine} — use a token`);
      }
    }

    // --- motion rules ----------------------------------------------------
    // --- materials ------------------------------------------------------
    // Values must be a --ns-material-* token: that is what collapses the blur
    // under reduced transparency, so gating cannot be forgotten.
    if (prop === 'backdrop-filter' || prop === '-webkit-backdrop-filter') {
      if (!/^var\(--ns-material-(thin|regular|thick)\)( !important)?$/.test(value) && !(selector === '.scrim' && value === 'none !important')) {
        fail(file, n, `blur must use a --ns-material-* token (it carries the gating): "${value}"`);
      }
      if (!BLUR_ALLOWED.has(selectorForLine)) {
        fail(file, n, `material on "${selectorForLine}", which is not an approved surface — it does not overlay moving content`);
      }
    }
    if (prop === 'box-shadow' && /var\(--ns-sh-(card|bar|pop)\)/.test(value) && !ELEVATION_ALLOWED.has(selectorForLine)) {
      fail(file, n, `elevation shadow on "${selectorForLine}" — shadows are reserved for surfaces that overlap content`);
    }

    if (prop === 'transition') {
      if (/^\d/.test(value) || /(^|[\s,])\d+m?s\b/.test(value)) {
        fail(file, n, `raw duration in transition — use a --ns-t-* token: "${value}"`);
      }
      for (const part of value.split(',')) {
        const prop0 = part.trim().split(/\s+/)[0];
        if (LAYOUT_PROPS.includes(prop0)) {
          fail(file, n, `transition on layout property "${prop0}" in ${selectorForLine}`);
        }
      }
    }
    if (prop === 'transition-property') {
      for (const p of value.split(',').map((v) => v.trim())) {
        if (LAYOUT_PROPS.includes(p)) fail(file, n, `transition on layout property "${p}" in ${selectorForLine}`);
      }
    }
    if (prop === 'animation' || prop === 'animation-name') {
      const name = value.match(/^(st-[a-z-]+|nono-[a-z-]+)/)?.[1];
      const infinite = /infinite/.test(value);
      if (infinite && name && !INFINITE_OK.has(name)) {
        fail(file, n, `looping animation "${name}" is not on the allowlist — nothing loops while idle`);
      }
      const duration = value.match(/\b(\d+(?:\.\d+)?m?s)\b/)?.[1];
      if (duration && !LOOP_DURATION_OK.has(duration)) {
        fail(file, n, `raw animation duration "${duration}" in ${selectorForLine} — use a --ns-t-* token`);
      }
    }
    if (prop === 'animation-duration' && /^\d/.test(value) && !LOOP_DURATION_OK.has(value)) {
      fail(file, n, `raw animation-duration "${value}" in ${selectorForLine}`);
    }
    }
  });
}

for (const sheet of APP_SHEETS) scanStylesheet(sheet.name, sheet.css);

const allAppCss = APP_SHEETS.map((sheet) => sheet.css).join('\n');
const css = allAppCss;

/* ----------------------------------------------- nostroma layer + motion scale -- */

for (const file of ['tokens.css', 'components.css']) {
  // src/styles/nostroma is Nostroma's own shared layer, checked in here; there is no external generator or sync.
  if (!existsSync(join(NOSTROMA_LAYER, file))) fail('nostroma', 0, `${file} is missing from src/styles/nostroma (restore it from git)`);
}
if (existsSync(join(STYLE_DIR, 'kit'))) fail('styles', 0, 'src/styles/kit came back: the shared styles live in src/styles/nostroma');

// Which selectors have been given the capsule radius. Checked across the whole
// cascade: a control is a capsule wherever the rule that says so lives.
const capsuled = new Set();
{
  const rules = allAppCss.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, sel, body] of rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/border-radius:\s*var\(--ns-r-pill\)/.test(body)) continue;
    for (const part of sel.split(',')) capsuled.add(part.trim());
  }
}
for (const c of CAPSULE_CONTROLS) {
  if (!capsuled.has(c)) {
    fail('app.css', 0, `${c} is a control but not a capsule — Liquid Glass specifies capsule-shaped controls`);
  }
}

/* ------------------------------------------------------------ source rules -- */

// The popup of a native <select> is drawn by the OS and shares nothing with the
// design system — it was the single most out-of-place surface in the app.
for (const file of [...readdirSync(join(ROOT, 'src'), { recursive: true })].filter((f) => /\.tsx?$/.test(String(f)))) {
  const full = join(ROOT, 'src', String(file));
  if (!statSync(full).isFile()) continue;
  // Strip comments first: the Select component's own doc comment *describes*
  // the native element it replaces, and matching prose would be a false alarm.
  const text = readFileSync(full, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  if (/<select[\s>]/.test(text)) {
    fail(`src/${file}`, 0, 'native <select> — use the Select component, whose popup we control');
  }
}

// Every <Icon name="..."> must resolve to a symbol in the sprite, or it renders
// as an empty box at runtime.
const sprite = readFileSync(join(ROOT, 'public/icons/sprite.svg'), 'utf8');
const symbols = new Set([...sprite.matchAll(/id="i-([a-z-]+)"/g)].map((m) => m[1]));
const referenced = new Set();
for (const file of [...readdirSync(join(ROOT, 'src'), { recursive: true })].filter((f) => /\.tsx$/.test(String(f)))) {
  const full = join(ROOT, 'src', String(file));
  if (!statSync(full).isFile()) continue;
  for (const m of readFileSync(full, 'utf8').matchAll(/<(?:Icon|IconBtn)\s[^>]*?\bname="([a-z-]+)"/g)) referenced.add(m[1]);
}
for (const name of referenced) {
  if (!symbols.has(name)) fail('src', 0, `icon "${name}" is referenced but not in the sprite: add a <symbol id="i-NAME"> to public/icons/sprite.svg`);
}

/* ---------------------------------------------------------- undefined classes -- */

// A class a component uses that no stylesheet defines renders unstyled and fails
// silently. An earlier "dead CSS" sweep deleted three of these because the sweep
// looked for `className="..."` literals and missed other spellings; the app
// shipped with unstyled metric sub-lines and toast bodies.
{
  const allCss = [];
  for (const dir of ['src/styles', 'src/styles/nostroma']) {
    for (const f of readdirSync(join(ROOT, dir))) {
      if (f.endsWith('.css')) allCss.push(readFileSync(join(ROOT, dir, f), 'utf8'));
    }
  }
  // Strip comments first: the note explaining this very check names the classes
  // it is about, and matching prose would satisfy the rule it exists to enforce.
  const cssCode = allCss.join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const defined = new Set([...cssCode.matchAll(/\.([a-z][a-z0-9_-]*)/g)].map((m) => m[1]));
  const used = new Map();
  for (const file of [...readdirSync(join(ROOT, 'src'), { recursive: true })].filter((f) => /\.tsx$/.test(String(f)))) {
    const full = join(ROOT, 'src', String(file));
    if (!statSync(full).isFile()) continue;
    const text = readFileSync(full, 'utf8');
    // Any quoted class-shaped token, wherever it appears — className literals,
    // cx() arguments, ternaries. Missing a spelling is what caused the bug.
    for (const m of text.matchAll(/['"`]([a-z][a-z0-9_-]*(?:__|--)[a-z0-9_-]+)['"`]/g)) {
      /* An MCP tool id is spelled like a class (`mcp__server__tool`) but it is
         the name the server answers to, not markup: no stylesheet can define it. */
      if (m[1].startsWith('mcp__')) continue;
      used.set(m[1], String(file));
    }
  }
  for (const [cls, file] of used) {
    if (!defined.has(cls)) {
      fail(`src/${file}`, 0, `class "${cls}" is used but defined in no stylesheet — it renders unstyled`);
    }
  }
}

/* ------------------------------------------------------- undefined tokens -- */

// A `var(--ns-…)` with no definition is not an error the browser reports: the
// declaration is simply dropped. `--ns-accent-line` sat in a reduced-motion
// rule for several rounds, so the border it set never applied and the rule
// looked deliberate. Only --ns tokens are checked, since app-local
// custom properties are defined and consumed in the same file.
{
  const appCss = readdirSync(join(ROOT, 'src/styles'))
    .filter((f) => f.endsWith('.css'))
    .map((f) => readFileSync(join(ROOT, 'src/styles', f), 'utf8'))
    .join('\n');
  const layerCss = readdirSync(join(ROOT, 'src/styles/nostroma'))
    .filter((f) => f.endsWith('.css'))
    .map((f) => readFileSync(join(ROOT, 'src/styles/nostroma', f), 'utf8'))
    .join('\n');
  const all = `${appCss}\n${layerCss}`.replace(/\/\*[\s\S]*?\*\//g, '');
  const declared = new Set([...all.matchAll(/(--ns-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  /* Some tokens are set at runtime rather than written in a stylesheet —
     `--ns-content-fs` follows the reading-size preference. Without this the
     rule reports a legitimate token, which is how a check earns being ignored. */
  for (const file of [...readdirSync(join(ROOT, 'src'), { recursive: true })].filter((f) => /\.tsx?$/.test(String(f)))) {
    const full = join(ROOT, 'src', String(file));
    if (!statSync(full).isFile()) continue;
    for (const m of readFileSync(full, 'utf8').matchAll(/setProperty\(\s*['"`](--ns-[a-z0-9-]+)/g)) declared.add(m[1]);
  }
  const used = new Map();
  for (const m of all.matchAll(/var\((--ns-[a-z0-9-]+)/g)) {
    if (!used.has(m[1])) used.set(m[1], true);
  }
  for (const name of used.keys()) {
    if (!declared.has(name)) {
      fail('src/styles/app.css', 0, `var(${name}) has no definition — the declaration using it is silently dropped`);
    }
  }
  notes.push(`tokens: every var(--ns-*) resolves to a declaration`);
}

/* ------------------------------------------------------------------- nono -- */

/**
 * Nono's faces are painted by attribute, so a mood with no rule falls back to
 * the resting face and looks deliberate. The component's own union is the list of
 * states: every one must be painted, and no rule may outlive its mood.
 *
 * The offer is the eighth state and the one that broke: its halo has to be added
 * to the rim, never in place of it. The eye is white, so a halo alone leaves it
 * white on white in the light theme — exactly when Nono has something to say.
 * The rendered pair is measured in scripts/contrast.mjs and photographed in
 * scripts/motion.mjs; this is the rule that keeps the two declarations there.
 */
{
  const component = readFileSync(join(ROOT, 'src/components/Nono.tsx'), 'utf8');
  const nono = readFileSync(join(ROOT, 'src/styles/nono.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const union = component.match(/export type Mood = ([^;]+);/)?.[1] ?? '';
  const moods = [...union.matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
  if (moods.length < 7) {
    fail('src/components/Nono.tsx', 0, `could not read the Mood union (found ${moods.length}) — every state would go unchecked`);
  }
  /* The resting face is the base rule, without a mood selector: `moodFor` falls
     back to it. Every other mood needs a rule of its own, or it paints the
     resting face and looks deliberate. */
  const RESTING = 'idle';
  if (!component.includes(`return '${RESTING}';`)) {
    fail('src/components/Nono.tsx', 0, `no fallback to the resting mood "${RESTING}" — the state this check assumes is gone`);
  }
  for (const mood of moods.filter((m) => m !== RESTING)) {
    if (!nono.includes(`.nono[data-mood='${mood}']`)) {
      fail('src/components/Nono.tsx', 0, `mood "${mood}" has no rule in nono.css — that face paints nothing`);
    }
  }
  for (const mood of new Set([...nono.matchAll(/\.nono\[data-mood='([a-z]+)'\]/g)].map((m) => m[1]))) {
    if (!moods.includes(mood)) fail('src/styles/nono.css', 0, `a rule paints mood "${mood}", which the component no longer has`);
  }
  const offer = nono.match(/\.nono\[data-offer\] \.nono__eye\s*\{([^}]*)\}/)?.[1] ?? '';
  const halo = offer.match(/box-shadow:\s*([^;]+);/)?.[1] ?? '';
  if (!/\binset\b/.test(halo)) {
    fail('src/styles/nono.css', 0, "the offer's halo replaced the eye's rim — keep both: the eye is white on white in the light theme");
  }
  if (!/(^|,)\s*0 0 [1-9]/.test(halo)) {
    fail('src/styles/nono.css', 0, "the offer has no halo: its box-shadow is only the rim");
  }
  notes.push(`nono: ${moods.length} states — ${moods.length - 1} moods painted beside the resting face, and the offer adds its halo to the rim`);
}

/**
 * The app and the dev stage must load one list of stylesheets, not two copies.
 * The stage measures the cascade, so a sheet added for the app and not for it
 * would leave every audit looking at a cascade the app does not paint — with no
 * sign that it happened. Both entry points import src/styles/sheets.ts, and
 * neither names a sheet of src/styles/ by hand.
 */
{
  const entries = ['src/main.tsx', 'src/dev/nono-stage.tsx', 'src/dev/nono-bubble.tsx', 'src/dev/status-pills.tsx', 'src/dev/monitor-badges.tsx'];
  const byHand = /import\s+['"][^'"]*\/styles\/[^'"]+\.css['"]/g;
  for (const entry of entries) {
    let source = '';
    try { source = readFileSync(join(ROOT, entry), 'utf8'); } catch { fail(entry, 0, 'the entry point could not be read, so its stylesheets went unchecked'); continue; }
    if (!/import\s+['"][^'"]*\/styles\/sheets['"]/.test(source)) {
      fail(entry, 0, 'does not import src/styles/sheets — its stylesheets would be a list of its own');
    }
    for (const [line] of source.matchAll(byHand)) {
      fail(entry, 0, `imports ${line.match(/\/styles\/[^'"]+/)[0]} by hand — add it to src/styles/sheets.ts, or the stage and the app drift apart`);
    }
  }
  notes.push('stylesheets: the app and the dev stage load one list, src/styles/sheets.ts');
}

const tokens = new Set([...css.matchAll(/--ns-t-[a-z]+:/g)].map((m) => m[0].slice(0, -1)));
const used = new Set([...css.matchAll(/var\((--ns-t-[a-z]+)\)/g)].map((m) => m[1]));
for (const u of used) {
  if (!tokens.has(u)) fail('app.css', 0, `uses ${u}, which is not declared in the motion scale`);
}
const SCALE = ['--ns-t-micro', '--ns-t-control', '--ns-t-local', '--ns-t-surface', '--ns-t-choreo'];
notes.push(`motion scale: ${SCALE.filter((t) => tokens.has(t)).length}/5 tokens declared, ${used.size} in use`);
notes.push('nostroma layer: owned by Nostroma, shared with serve/web');

/* ------------------------------------------------------------------ report -- */

const keyframes = (css.match(/@keyframes/g) ?? []).length;
notes.push(`keyframes: ${keyframes} across ${APP_SHEETS.length} sheets`);
notes.push(`materials: ${BLUR_ALLOWED.size} approved surfaces, all token-gated`);
notes.push(`elevation: ${ELEVATION_ALLOWED.size} floating surfaces, ${(css.match(/var\(--ns-sh-(card|bar|pop)\)/g) ?? []).length} shadow uses`);
notes.push(`measured sizes: ${MEASURED_SIZE.size} surface${MEASURED_SIZE.size === 1 ? '' : 's'}, each sized from a var`);
notes.push(`capsules: ${CAPSULE_CONTROLS.length}/${CAPSULE_CONTROLS.length} controls, surfaces untouched`);
notes.push(`icons: ${referenced.size} referenced, all present in a ${symbols.size}-symbol sprite`);
notes.push(`dropdowns: no native <select> in src/`);
notes.push(`classes: every class a component uses is defined in a stylesheet`);

/* Only the failures above a sheet's recorded ceiling are reported: the first
   `budget` of them are the debt the sheet already had, and the rest are what
   this change — or a new one — added. */
const bySheet = new Map();
for (const f of failures) {
  if (!bySheet.has(f.file)) bySheet.set(f.file, []);
  bySheet.get(f.file).push(f);
}
const enforced = [];
const debt = [];
for (const [file, list] of bySheet) {
  const budget = LEGACY_BUDGET[file] ?? 0;
  if (budget) debt.push(`${file} ${list.length}/${budget}`);
  enforced.push(...list.slice(budget));
}
if (debt.length) notes.push(`recorded debt: ${debt.join(', ')} — the ceiling may only come down`);
notes.push(`sheets: ${APP_SHEETS.length} scanned, ${Object.keys(LEGACY_BUDGET).length} with a recorded ceiling`);

if (enforced.length) {
  console.log(`ui audit: ${enforced.length} new failure(s)\n`);
  for (const f of enforced) console.log(`  ${f.file}:${f.line}  ${f.message}`);
  console.log();
  for (const n of notes) console.log(`  · ${n}`);
  process.exit(1);
}
console.log('ui audit: clean\n');
for (const n of notes) console.log(`  · ${n}`);
