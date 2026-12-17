#!/usr/bin/env node
/**
 * Nostroma contrast probe.
 *
 *   node scripts/contrast.mjs
 *
 * Measures real rendered contrast in the running app rather than reading token
 * values, because the things that actually fail are pairings: a label on a
 * filled button, text on a translucent tint, muted copy on a quiet panel.
 *
 * Translucent backgrounds are composited over their ancestors before the ratio
 * is computed, and every interactive state is measured separately — the layer's
 * primary button passes at rest and fails on hover, which a single measurement
 * would have missed.
 *
 * Requires the dev server. Exits non-zero if anything falls below WCAG AA, or
 * if a required pairing never rendered: a row with no element to measure is a
 * gap in the evidence, not a pass.
 */
import { chromium } from 'playwright-core';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { requireChromium } from './browser.mjs';
import { envVar } from '../server/env-compat.mjs';
import { installColour } from './colour.mjs';
import { waitForAny, waitForHover, waitForPaint, waitForScreen, waitForTheme, watchProgress } from './waits.mjs';
import { NONO_THEMES, measureNono, measureNonoArc, measureNonoArcInCatalogue, openNonoCatalogue, openNonoStage } from './nono-states.mjs';

const BASE = envVar('URL') ?? 'http://localhost:5199';

/** A host state with one model loading. A machine without an engine always
 *  answers `available:false`, so Monitor would never draw this phase; the answer
 *  is served to the page instead. The app's own store, screen and cascade draw
 *  it, which is the point of the row: it measures the state a person sees while
 *  a model starts, not a copy of its markup. */
const LOADING_NATIVE = {
  available: true,
  repo: '',
  summary: '',
  error: null,
  hardware: null,
  catalog: null,
  installed: null,
  jobs: [],
  instances: [{
    id: 'contrast-loading', apiModelId: 'contrast', model: 'Qwen3.8-Flash-Next', label: 'Qwen3.8-Flash-Next',
    port: 8791, gpus: [], status: 'loading', phase: 'loading', loadedAt: new Date().toISOString(), error: null, metrics: null,
  }],
};

/** Rows the probe must actually measure. A row whose selector found nothing used
 *  to be dropped by the filter below, and a dropped row reads like a pass: with
 *  no engine the pill never renders, so that pair was never checked. Now it
 *  fails and says why. */
const REQUIRED = new Set(['accent pill', 'monitor state', 'monitor loading state', 'monitor reading state', 'monitor queued state', 'monitor error state']);

/** Rows measured on the states stage, in the plain themes only (the skins have
 *  their own shell probes). The stage mounts the app's own classes so the
 *  colours come from the cascade: quiet copy on paper, disabled labels, amber
 *  on paper, failures, and text on the always-dark code surfaces. */
const STATE_LABELS = [
  'muted text on page', 'muted text on card', 'muted text on surface 2',
  'placeholder on input', 'placeholder in terminal',
  'amber text on page', 'amber text on card', 'amber fill on page', 'amber fill on card',
  'disabled primary button', 'disabled secondary button', 'disabled danger button',
  'disabled ghost button', 'disabled workbench link', 'disabled workbench icon', 'disabled workbench send',
  'disabled tab arrow', 'disabled composer chip', 'disabled task step',
  'disabled select option', 'disabled menu item',
  'error notice heading', 'error notice body', 'field error', 'inline error',
  'workbench error', 'error pill', 'error toast title', 'error toast body',
  'terminal welcome', 'terminal dim', 'terminal command', 'terminal meta',
  'terminal error', 'terminal path',
  'console bar', 'console label', 'console warning', 'console error', 'console run',
  'code block header', 'code block text',
];

const STATE_HTML = `
  <p id="contrast-muted-page" class="small muted">Muted text on the page</p>
  <div class="ns-card" style="padding:12px;margin:8px 0"><p id="contrast-muted-card" class="small muted" style="margin:0">Muted text on a card</p></div>
  <div style="background:var(--ns-surface-2);padding:12px;margin:8px 0"><p id="contrast-muted-surface2" class="small muted" style="margin:0">Muted text on surface 2</p></div>
  <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0">
    <input id="contrast-placeholder-input" class="ns-input" placeholder="Search settings">
    <div class="terminal__form" style="margin:0;flex:1;min-width:220px"><span class="terminal__prompt-mark" aria-hidden="true">❯</span><input id="contrast-placeholder-terminal" class="terminal__input" placeholder="Type a command and press Enter."></div>
  </div>
  <div class="ns-card" style="padding:12px;margin:8px 0">
    <a id="contrast-amber-text-card" href="#">Accent link on paper</a>
    <span id="contrast-amber-fill-card" style="display:block;width:44px;height:10px;background:var(--ns-accent);margin-top:8px"></span>
  </div>
  <a id="contrast-amber-text-page" href="#" style="display:inline-block;margin:8px 0">Accent link on paper</a>
  <span id="contrast-amber-fill-page" style="display:block;width:44px;height:10px;background:var(--ns-accent);margin:8px 0"></span>
  <div class="ns-card" style="display:flex;flex-wrap:wrap;gap:8px;padding:12px;margin:8px 0">
    <button id="contrast-disabled-primary" class="ns-btn ns-btn--primary" disabled>Save changes</button>
    <button id="contrast-disabled-secondary" class="ns-btn ns-btn--secondary" disabled>Cancel</button>
    <button id="contrast-disabled-danger" class="ns-btn ns-btn--danger" disabled>Remove task</button>
    <button id="contrast-disabled-ghost" class="ns-btn ns-btn--ghost" disabled>Details</button>
    <div style="display:inline-flex;align-items:center;padding:3px;background:var(--ns-surface-2)"><button id="contrast-disabled-workbench" class="workbench__link" disabled>Open in browser</button></div>
    <div style="display:inline-flex;align-items:center;padding:3px;background:var(--ns-surface)"><button id="contrast-disabled-workbench-icon" class="workbench__icon" disabled aria-label="Back">‹</button></div>
    <div style="display:inline-flex;align-items:center;padding:3px;background:var(--ns-surface)"><button id="contrast-disabled-workbench-send" class="workbench__send" disabled aria-label="Go">›</button></div>
    <div style="display:inline-flex;align-items:center;padding:3px;background:var(--ns-surface)"><button id="contrast-disabled-tab-arrow" class="chat-tabs__step" disabled aria-label="Scroll tabs left"><svg class="ns-icon" width="13" height="13" aria-hidden="true"></svg></button></div>
    <div class="composer" style="display:inline-block"><div class="ns-composer__bar" style="padding:4px"><button id="contrast-disabled-composer-chip" class="composer-choice" disabled>Default</button></div></div>
    <div class="ns-tabs task-editor-steps" role="tablist" aria-label="Task setup steps"><button class="ns-tab" type="button" role="tab" aria-selected="true">Instructions</button><button id="contrast-disabled-task-step" class="ns-tab" type="button" role="tab" aria-selected="false" disabled>Schedule</button></div>
    <div style="display:inline-block;padding:4px;background:var(--ns-surface)"><div id="contrast-disabled-select" class="select__opt" aria-disabled="true">Disabled option</div></div>
    <div style="display:inline-block;padding:4px;background:var(--ns-surface)"><button id="contrast-disabled-menu" class="menu__item" disabled>Show in folder</button></div>
  </div>
  <div class="ns-card" style="padding:12px;margin:8px 0">
    <div id="contrast-error-notice" class="error-notice" role="alert">
      <svg class="ns-icon" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor"/></svg>
      <div><strong id="contrast-error-heading">Couldn’t save this change.</strong><p id="contrast-error-body">Check the folder and try again.</p><details class="error-detail"><summary class="small">Details</summary><pre class="small muted">Error: permission denied</pre></details><button class="ns-btn ns-btn--secondary ns-btn--sm" type="button">Try again</button></div>
    </div>
    <p id="contrast-field-error" class="field-problem">Enter a number between 1 and 100.</p>
    <p id="contrast-inline-error" class="small inline-error">Couldn’t load tasks.</p>
    <div id="contrast-workbench-error" class="workbench__error">The command failed.</div>
    <span id="contrast-error-pill" class="ns-pill ns-pill--danger">Error</span>
    <span id="contrast-error-toast" class="ns-toast ns-toast--error"><svg class="ns-icon" width="18" height="18" aria-hidden="true"></svg><div><div id="contrast-error-toast-title" class="ns-toast__title">Couldn’t send</div><div id="contrast-error-toast-body">Check the model.</div></div></span>
  </div>
  <div id="contrast-terminal" class="terminal__output" style="padding:12px;min-height:0;margin:8px 0">
    <span class="terminal__welcome">Type a command and press Enter.<span class="terminal__dim">The terminal runs on this computer.</span></span>
    <span class="terminal__line terminal__line--command"><span class="terminal__prompt-mark">❯</span> echo hello</span>
    <span class="terminal__line terminal__line--meta">Running…</span>
    <span class="terminal__line terminal__line--error">Command failed</span>
    <button class="terminal__path" type="button">notes.md</button>
  </div>
  <div id="contrast-console" class="sandbox__console" style="height:auto;min-height:150px;margin:8px 0">
    <div class="sandbox__console-bar">Console <span class="sandbox__console-count">2</span> <button class="workbench__link" type="button">Clear</button></div>
    <div class="sandbox__console-lines">
      <div class="sandbox__console-line"><b>Log</b><span>Hello</span></div>
      <div class="sandbox__console-line" data-level="warn"><b>Warn</b><span>Careful</span></div>
      <div class="sandbox__console-line" data-level="error"><b>Error</b><span>Boom</span></div>
      <div class="sandbox__console-run">Run <span class="sandbox__console-run-page">page</span> <span class="sandbox__console-run-at">now</span></div>
    </div>
  </div>
  <div id="contrast-code" class="ns-code" style="margin:8px 0">
    <div class="ns-code__head"><span>bash</span></div>
    <pre>echo hello</pre>
  </div>`;

const executablePath = requireChromium();

if (!executablePath) {
  console.error('No cached Chromium found. Run `npm run shot -- x.png <url>` once to confirm the harness.');
  process.exit(2);
}

/** Runs in the page. Kept as a string so it can be injected verbatim. */
const PROBE = (only) => {
  /* The colour maths is installed by scripts/colour.mjs (installColour), so
     this probe cannot carry a second, drifting copy of it. */
  const { parse, over, ratio } = window.nostromaColour;
  const bgOf = (el) => {
    const stack = [];
    let n = el;
    while (n) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c.a > 0) stack.push(c);
      if (c.a === 1) break;
      n = n.parentElement;
    }
    if (!stack.length || stack[stack.length - 1].a < 1) stack.push({ r: 255, g: 255, b: 255, a: 1 });
    let acc = stack[stack.length - 1];
    for (let i = stack.length - 2; i >= 0; i -= 1) acc = over(stack[i], acc);
    return acc;
  };
  /* Group opacity fades the whole element, label and fill together. Composite
     both over what sits behind the faded group so a re-added `opacity: .5` on
     a disabled button cannot pass on its raw token colours. */
  const opacityOf = (el) => {
    let opacity = 1;
    let top = null;
    let n = el;
    while (n && n.nodeType === 1) {
      const o = parseFloat(getComputedStyle(n).opacity);
      if (Number.isFinite(o) && o < 1) { opacity *= o; top = n; }
      n = n.parentElement;
    }
    return { opacity, top };
  };
  const paint = (el, color) => {
    const inside = bgOf(el);
    const { opacity, top } = opacityOf(el);
    const outer = top && top.parentElement ? bgOf(top.parentElement) : inside;
    const text = color.a < 1 ? over(color, inside) : color;
    if (opacity >= 1) return { fg: text, bg: inside };
    return {
      fg: over({ ...text, a: opacity }, outer),
      bg: over({ ...inside, a: opacity }, outer),
    };
  };
  /* `info` measures a row without making it a door: it is printed with its
     ratio so a number exists, and a low one does not fail the run. */
  const probe = (label, sel, size, info = false, minNeed = null) => {
    const el = document.querySelector(sel);
    if (!el) return { label, missing: true };
    const px = size ?? parseFloat(getComputedStyle(el).fontSize);
    const { fg, bg } = paint(el, parse(getComputedStyle(el).color));
    const r = ratio(fg, bg);
    const bold = Number(getComputedStyle(el).fontWeight) >= 700;
    const large = px >= 24 || (px >= 18.66 && bold);
    const need = minNeed ?? (large ? 3 : 4.5);
    return { label, ratio: r, px: Math.round(px), need, pass: r >= need, info };
  };
  const probeDisabled = (label, sel) => {
    const el = document.querySelector(sel);
    if (!el) return { label, missing: true };
    const result = probe(label, sel);
    const cs = getComputedStyle(el);
    const edge = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 ? cs.outlineStyle : cs.borderTopStyle;
    const dashed = edge === 'dashed' || edge === 'dotted';
    return { ...result, extra: dashed ? 'dashed edge' : `NO dashed edge (${edge})`, pass: result.pass && dashed };
  };
  const probePlaceholder = (label, sel) => {
    const el = document.querySelector(sel);
    if (!el) return { label, missing: true };
    const ps = getComputedStyle(el, '::placeholder');
    const px = parseFloat(getComputedStyle(el).fontSize) || 14;
    const color = parse(ps.color);
    const pop = parseFloat(ps.opacity);
    const painted = paint(el, { ...color, a: color.a * (Number.isFinite(pop) ? pop : 1) });
    const r = ratio(painted.fg, painted.bg);
    return { label, ratio: r, px: Math.round(px), need: 4.5, pass: r >= 4.5, info: false };
  };
  const probeFill = (label, sel, minNeed = 3) => {
    const el = document.querySelector(sel);
    if (!el) return { label, missing: true };
    const bg = bgOf(el.parentElement);
    const raw = parse(getComputedStyle(el).backgroundColor);
    const fill = raw.a < 1 ? over(raw, bg) : raw;
    const r = ratio(fill, bg);
    return { label, ratio: r, px: 0, need: minNeed, pass: r >= minNeed, info: false };
  };
  return [
    probe('primary button', '.ns-btn--primary'),
    probe('secondary button', '.ns-btn--secondary'),
    probe('body copy', '.main__sub'),
    /* The user message's meta is hidden until hover; the visible muted meta is the reply's. */
    probe('muted meta', '.ns-msg--assistant .ns-msg__meta', 12),
    probe('sidebar nav', '.navitem__text'),
    probe('sidebar group label', '.navgroup__label', 11),
    probe('user bubble', '.ns-msg--user .ns-bubble'),
    probe('assistant bubble', '.ns-msg--assistant .ns-bubble'),
    /* No 'generating badge' row: `.ns-badge--generating` had one producer, the
       layer's `Pill`, and nothing in the app rendered it — the row measured a
       colour no screen showed. The status a person sees is Monitor's own state
       below (`.mon-live[data-phase]` and the phase `<strong>`, painted by
       monitor.css), which is not that class and not a pill. */
    probe('accent pill', '.ns-pill--accent', 13),
    /* The status the screen shows at rest: Monitor draws `.mon-now__head` on
       `#/monitor`, in every theme, with a `.mon-live` dot carrying `data-phase`
       and the phase in `<strong>`. It is probed on the real screen so the row
       measures the cascade the app paints, not a copy. Without an engine the
       phase is `idle`; reading, queued and error need a request in flight. */
    probe('monitor state', '.mon-now__head .mon-live[data-phase="idle"] + strong'),
    /* Monitor's other phases. The screen draws one state, so reading, queued
       and error exist only while a request runs, and a machine with no engine
       would never measure them. The stage mounts each phase with the screen's
       own markup and classes, on the page it draws them on, so their colours
       come from the cascade and not from an engine. `loading` is not here: the
       screen can be handed a state with a model loading (see `monitor-loading`),
       so it is measured live like `idle`. */
    probe('monitor reading state', '.mon-now__head .mon-live[data-phase="reading"] + strong'),
    probe('monitor queued state', '.mon-now__head .mon-live[data-phase="queued"] + strong'),
    probe('monitor error state', '.mon-now__head .mon-live[data-phase="error"] + strong'),
    /* A model start: `loading` has no specific tint in monitor.css, so the
       `.mon-live` dot keeps the accent paint and the phase `<strong>` its
       normal ink. It is measured on the real screen with the host's answer
       seeded, because no engine on a test machine ever reports this phase. */
    probe('monitor loading state', '.mon-now__head .mon-live[data-phase="loading"] + strong'),
    probe('table header', '.ns-table th', 11),
    probe('mono code', '.mono', 13),
    /* The file preview is the dock's Files pane: `.filepreview__body` belonged to
       the workspace detail panel, which no component renders any more, so this
       row was always null and the filter below dropped it in silence. */
    probe('file preview', '.files__text', 11),
    /* State pairings: quiet copy, disabled labels, amber on paper, failures
       and text on the always-dark code surfaces. The stage mounts the app's
       own classes; a missing row is caught by the required check below. */
    probe('muted text on page', '#contrast-muted-page'),
    probe('muted text on card', '#contrast-muted-card'),
    probe('muted text on surface 2', '#contrast-muted-surface2'),
    probePlaceholder('placeholder on input', '#contrast-placeholder-input'),
    probePlaceholder('placeholder in terminal', '#contrast-placeholder-terminal'),
    probe('amber text on page', '#contrast-amber-text-page'),
    probe('amber text on card', '#contrast-amber-text-card'),
    probeFill('amber fill on page', '#contrast-amber-fill-page'),
    probeFill('amber fill on card', '#contrast-amber-fill-card'),
    probeDisabled('disabled primary button', '#contrast-disabled-primary'),
    probeDisabled('disabled secondary button', '#contrast-disabled-secondary'),
    probeDisabled('disabled danger button', '#contrast-disabled-danger'),
    probeDisabled('disabled ghost button', '#contrast-disabled-ghost'),
    probeDisabled('disabled workbench link', '#contrast-disabled-workbench'),
    probeDisabled('disabled workbench icon', '#contrast-disabled-workbench-icon'),
    probeDisabled('disabled workbench send', '#contrast-disabled-workbench-send'),
    probeDisabled('disabled tab arrow', '#contrast-disabled-tab-arrow'),
    probeDisabled('disabled composer chip', '#contrast-disabled-composer-chip'),
    probeDisabled('disabled task step', '#contrast-disabled-task-step'),
    probe('disabled select option', '#contrast-disabled-select'),
    probe('disabled menu item', '#contrast-disabled-menu'),
    probe('error notice heading', '#contrast-error-heading'),
    probe('error notice body', '#contrast-error-body'),
    probe('field error', '#contrast-field-error'),
    probe('inline error', '#contrast-inline-error'),
    probe('workbench error', '#contrast-workbench-error'),
    probe('error pill', '#contrast-error-pill'),
    probe('error toast title', '#contrast-error-toast-title'),
    probe('error toast body', '#contrast-error-toast-body'),
    probe('terminal welcome', '#contrast-terminal .terminal__welcome'),
    probe('terminal dim', '#contrast-terminal .terminal__dim'),
    probe('terminal command', '#contrast-terminal .terminal__line--command'),
    probe('terminal meta', '#contrast-terminal .terminal__line--meta'),
    probe('terminal error', '#contrast-terminal .terminal__line--error'),
    probe('terminal path', '#contrast-terminal .terminal__path'),
    probe('console bar', '#contrast-console .sandbox__console-bar'),
    probe('console label', '#contrast-console .sandbox__console-line b'),
    probe('console warning', '#contrast-console .sandbox__console-line[data-level="warn"] span'),
    probe('console error', '#contrast-console .sandbox__console-line[data-level="error"] span'),
    probe('console run', '#contrast-console .sandbox__console-run'),
    probe('code block header', '#contrast-code .ns-code__head'),
    probe('code block text', '#contrast-code pre'),
    /* The accent-filled surfaces in dark mode are the same two elements as
       `primary button` and `user bubble` above: probing them again under another
       label printed the same number twice. */
  /* A view that exists for one row measures only that row: the seeded loading
     view draws its own phase, so `monitor state` and `monitor loading state`
     never name the same element and print the same number twice. */
  ].filter(Boolean).filter(r => !only || only.includes(r.label));
};

/**
 * WCAG 1.4.11 — non-text contrast.
 *
 * Text pairings were covered; the *components* were not. A focus ring, an input
 * boundary and a switch track all have to reach **3:1** against what sits
 * beside them, and these are the things that vanish first when a theme is
 * retuned, because nothing was measuring them.
 *
 * Measured against the actual adjacent surface, not against a token, for the
 * same reason the text probe measures rendered pixels.
 *
 * **What is enforced and what is only reported.** 1.4.11 covers information
 * *required to identify* a component, so the question for each thing measured
 * is "is this the only thing telling you what it is or what state it is in?"
 *
 * - **Focus indicators — enforced.** Nothing else says "the keyboard is here".
 * - **Card and input boundaries — reported.** A card is grouping, not a
 *   control; a labelled input is identified by its label and position. The
 *   light hairline is a deliberate house style shared with Apple's light-mode
 *   controls, not a defect.
 * - **Toggle track — reported.** The switch carries its state in the *knob
 *   position*, which is not a contrast matter; the track colour reinforces it.
 *
 * The distinction matters because a probe that fails on things WCAG does not
 * require is a probe people learn to ignore — and then it catches nothing.
 */
/** Put the app in a theme the way its own store does: prefs.theme in
 *  localStorage, then a reload, which is what Settings writes. Returns what the
 *  document ended up with, so a run can be checked against what it asked for. */
async function applyTheme(page, theme) {
  await page.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(value => {
    const key = 'nostroma.prefs.v2';
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem(key) ?? '{}') ?? {}; } catch { prefs = {}; }
    localStorage.setItem(key, JSON.stringify({ ...prefs, theme: value }));
    /* First run: keep the welcome tour out of the probes, as the app tests do. */
    localStorage.setItem('nostroma.app-tour.v1', 'done');
  }, theme);
  await page.reload({ waitUntil: 'domcontentloaded' });
  /* The reload applies the stored theme; the document says when it is in. */
  await waitForTheme(page, theme);
  return page.evaluate(() => ({
    theme: document.documentElement.dataset.theme ?? '',
    skin: document.documentElement.dataset.skin ?? '',
  }));
}

async function nonText(theme) {
  const page = await browser.newPage({ viewport: { width: 1512, height: 1110 } });
  const applied = await applyTheme(page, theme);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const rows = [];
  const boundaries = [];
  for (const route of ['chat', 'models', 'tuning', 'settings', 'serving', 'skills']) {
    await page.goto(`${BASE}/#/${route}`, { waitUntil: 'domcontentloaded' });
    /* #/settings, #/serving and #/skills open Settings (router.ts's RETIRED);
       the other three are their own screen. */
    const settings = route === 'settings' || route === 'serving' || route === 'skills';
    await waitForScreen(page, settings ? '.settings-page' : '.main__body');
    // Drive the keyboard so a real focus ring renders rather than a simulated one.
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    /* Focus is set on keydown; the ring is painted on the next frame. */
    await waitForPaint(page);
    await installColour(page);
    const { results, info } = await page.evaluate(() => {
      const { parse, ratio } = window.nostromaColour;
      const under = (el) => {
        let n = el?.parentElement;
        while (n) {
          const c = parse(getComputedStyle(n).backgroundColor);
          if (c && c.a > 0.85) return c;
          n = n.parentElement;
        }
        return parse(getComputedStyle(document.body).backgroundColor) ?? { r: 255, g: 255, b: 255, a: 1 };
      };
      const results = [];
      // the focus ring, whatever the browser is drawing it on
      const focused = document.activeElement;
      if (focused && focused !== document.body) {
        const cs = getComputedStyle(focused);
        const ring = parse(cs.outlineColor);
        const w = parseFloat(cs.outlineWidth) || 0;
        if (ring && w > 0 && cs.outlineStyle !== 'none') {
          results.push({ label: `focus ring on ${focused.tagName.toLowerCase()}.${String(focused.className).split(' ')[0]}`, ratio: ratio(ring, under(focused)) });
        }
      }
      const info = [];
      for (const [label, sel] of [['input boundary', '.ns-input'], ['card boundary', '.ns-card']]) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const cs = getComputedStyle(el);
        const border = parse(cs.borderTopColor);
        const bw = parseFloat(cs.borderTopWidth) || 0;
        if (border && bw > 0) info.push({ label, ratio: ratio(border, under(el)) });
      }
      // A switch's state is carried by knob position; the track reinforces it.
      const sw = document.querySelector('.ns-toggle');
      if (sw) {
        const track = parse(getComputedStyle(sw).backgroundColor);
        if (track && track.a > 0.15) {
          info.push({ label: `toggle track (state also shown by knob position)`, ratio: ratio(track, under(sw)) });
        }
      }
      return { results, info };
    });
    rows.push(...results.map((r) => ({ ...r, route })));
    boundaries.push(...info.map((r) => ({ ...r, route })));
  }
  await page.close();
  return { rows, boundaries, errors, applied };
}

/* Measured on this machine: the longest this probe goes without a line in a
   full green run is 4 s, between the batches of pairings. The ceiling is 45 s, with room for a CI
   runner that is slower; a run that stops moving ends here with the last line
   it printed instead of waiting forever. */
watchProgress(45);

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
let failures = 0;
/**
 * The judged pairs a real run measures on a fresh host with no model (245 on
 * this build, including the 42 state pairings in each of light and dark), so a
 * run that prints only the rows it happened to find cannot pass: a route that
 * stopped rendering, or a loop that never ran, leaves fewer rows and no
 * failure.
 */
const FLOOR = 245;
let judged = 0;

/* The folder the file preview opens. The app's own can be empty - a fresh
   install's is - so the probe brings one with a file, registers it with the host
   the way the app does, and takes it away again after the last theme. */
const madeDir = mkdtempSync(join(tmpdir(), 'contrast-file-'));
writeFileSync(
  join(madeDir, 'notes.md'),
  `# Notes\n\n${['A line long enough to have to wrap:', ...Array(14).fill('word')].join(' ')}\n\ndef greet(name):\n    return f"hello, {name}"\n`,
);
const madeAnswer = await fetch(`${BASE}/api/workspaces`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: madeDir }),
});
const madeSaved = await madeAnswer.json().catch(() => null);
const FILE_WORKSPACE = madeSaved?.id ? madeSaved.name : '';
const dropMade = async () => {
  if (madeSaved?.id) await fetch(`${BASE}/api/workspaces/${encodeURIComponent(madeSaved.id)}`, { method: 'DELETE' }).catch(() => { });
  rmSync(madeDir, { recursive: true, force: true });
};
if (!FILE_WORKSPACE) console.log(`\nthe host would not take a workspace for the file preview: ${madeSaved?.error ?? madeAnswer.status}`);

async function measure(theme, hoverSelector, view, only = null) {
  const page = await browser.newPage({ viewport: { width: 1512, height: 1110 } });
  if (view === 'monitor-loading') {
    /* The host's answer is seeded, and its event stream muted so an engine
       running on the machine cannot push a different phase over the seeded one. */
    await page.route('**/api/native**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(LOADING_NATIVE) }));
    await page.route('**/api/events**', route => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }));
  }
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await applyTheme(page, theme);
  if (view === 'states') {
    /* The state stage sits over the app so the classes inherit the app's own
       cascade, including the theme and skin tokens. */
    await page.evaluate((html) => {
      document.getElementById('contrast-state')?.remove();
      const root = document.createElement('div');
      root.id = 'contrast-state';
      root.style.cssText = 'position:fixed;inset:0;z-index:2147483647;overflow:auto;padding:24px;background:var(--ns-bg);color:var(--ns-ink);';
      root.innerHTML = html;
      document.body.appendChild(root);
    }, STATE_HTML);
    await waitForScreen(page, '#contrast-state');
  }
  if (view === 'models') {
    await page.goto(`${BASE}/#/models`, { waitUntil: 'domcontentloaded' });
    await waitForScreen(page, '.main__body');
  }
  if (view === 'pills') {
    /* The status pill only exists with a model: it is a row of Models, so a
       machine with no engine had no way to render it, and the row could only
       report that nothing was measured — the same hole the REQUIRED list was
       added to make visible. The stage mounts the pill's own classes on the card
       Models draws them on, so the colours come from the cascade and not from
       the engine, and they are measured in every theme and skin like any other
       row. Monitor's own live state does not need a stage: the screen draws it
       on `#/monitor`, so `view === 'monitor'` measures it where it lives. */
    await page.goto(`${BASE}/status-pills.html?theme=${encodeURIComponent(theme)}`, { waitUntil: 'domcontentloaded' });
    await waitForScreen(page, '.ns-pill--accent');
  }
  if (view === 'monitor') {
    await page.goto(`${BASE}/#/monitor`, { waitUntil: 'domcontentloaded' });
    await waitForScreen(page, '.mon-now__head .mon-live[data-phase="idle"] + strong');
  }
  if (view === 'monitor-loading') {
    /* A model loading, on the screen that draws it: the state is the host's
       answer, the markup and the colours are the app's. */
    await page.goto(`${BASE}/#/monitor`, { waitUntil: 'domcontentloaded' });
    await waitForScreen(page, '.mon-now__head .mon-live[data-phase="loading"] + strong');
  }
  if (view === 'monitor-badges') {
    /* The three phases the live screen cannot show without a request: the stage
       mounts Monitor's own state, class for class, on the page it draws it on. */
    await page.goto(`${BASE}/monitor-badges.html?theme=${encodeURIComponent(theme)}`, { waitUntil: 'domcontentloaded' });
    await waitForScreen(page, '.mon-now__head .mon-live[data-phase="reading"] + strong');
  }
  if (view === 'conversation') {
    await waitForScreen(page, 'button.nav-new');
    await page.click('button.nav-new');
    await page.waitForSelector('textarea', { timeout: 15000 });
    await page.fill('textarea', 'Show me everything');
    await page.keyboard.press('Enter');
    /* The send answers on screen: a bubble when a model replies, and the toast
       that says there is no model when there is none. The old 6.2 s waited for
       a bubble this machine never draws, so the row measured nothing. */
    await waitForAny(page, ['.ns-msg--user .ns-bubble', '.ns-toast']);
  }
  if (view === 'files') {
    /* The dock's Files pane, on the folder made above, is the only place a file
       is read today. It opens through its own store, so the page is reloaded with
       that store set, and the file is clicked the way a person opens one. */
    await page.evaluate(() => localStorage.setItem('nostroma.workbench.v1', JSON.stringify({ open: true, tab: 'files' })));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForScreen(page, '#workbench-tab-files');
    await page.locator('#workbench-tab-files').click();
    await page.waitForSelector('#workbench-pane-files .files__split', { state: 'visible', timeout: 15000 });
    const trigger = page.locator('#workbench-pane-files [aria-label="Workspace"]');
    if (await trigger.count() && FILE_WORKSPACE) {
      await trigger.click();
      await page.waitForSelector('[role="option"]');
      const option = page.locator(`[role="option"]:has-text("${FILE_WORKSPACE}")`).first();
      if (await option.count()) {
        await option.click();
        await page.waitForSelector('#workbench-pane-files .files__row:not(.files__row--dir)');
      }
    }
    const row = page.locator('#workbench-pane-files .files__row:not(.files__row--dir)').first();
    if (await row.count()) {
      await row.click();
      await waitForScreen(page, '#workbench-pane-files .files__text');
    }
  }
  if (hoverSelector) {
    await page.hover(hoverSelector);
    await waitForHover(page, hoverSelector);
  } else {
    await page.mouse.move(760, 980); // park away from controls so nothing is hovered
    await waitForPaint(page);
  }
  await installColour(page);
  const results = await page.evaluate(PROBE, only);
  await page.close();
  return { results, errors };
}

/** The five palettes the store can switch to, plus the two plain themes. A skin
 *  is measured on the shell alone: the button, the state and the pill live
 *  there, and sending a conversation per skin would triple the run without
 *  adding a pairing. */
const RUNS = [
  { name: 'light', theme: 'light', views: ['chrome', 'models', 'monitor', 'monitor-loading', 'monitor-badges', 'conversation', 'files', 'pills', 'states'] },
  { name: 'dark', theme: 'dark', views: ['chrome', 'models', 'monitor', 'monitor-loading', 'monitor-badges', 'conversation', 'files', 'pills', 'states'] },
  ...['matrix', 'solarized', 'commander', 'eink'].map(theme => ({ name: theme, theme, views: ['chrome', 'models', 'monitor', 'monitor-loading', 'monitor-badges', 'pills'] })),
];

for (const run of RUNS) {
  const nt = await nonText(run.theme);
  console.log(`\n${run.name} · non-text contrast (WCAG 1.4.11, enforced at 3:1)`);
  if (nt.applied && nt.applied.theme !== run.theme && nt.applied.skin !== run.theme) {
    failures += 1;
    console.log(`  the app reported theme ${nt.applied.theme || '(none)'} / skin ${nt.applied.skin || '(none)'} instead of ${run.theme}`);
  }
  const seen = new Set();
  for (const r of nt.rows) {
    if (seen.has(r.label)) continue;
    seen.add(r.label);
    judged += 1;
    const pass = r.ratio >= 3;
    if (!pass) failures += 1;
    console.log(`  ${r.ratio.toFixed(2).padStart(6)}  need 3.0  ${pass ? 'PASS' : 'FAIL'}  ${r.label} (${r.route})`);
  }
  const seenB = new Set();
  const infoRows = nt.boundaries.filter((r) => !seenB.has(r.label) && seenB.add(r.label));
  if (infoRows.length) {
    console.log(`  — reported only, not required by 1.4.11 —`);
    for (const r of infoRows) {
      console.log(`  ${r.ratio.toFixed(2).padStart(6)}  (info)     ${r.label}`);
    }
  }
  if (nt.errors.length) {
    failures += nt.errors.length;
    console.log(`  page errors: ${nt.errors.join('; ')}`);
  }

  const found = new Set();
  for (const view of run.views) {
    /* The seeded loading view is only for its one row; the state stage only
       probes the state rows. The other probes have their own views and would
       report missing elements. */
    const only = view === 'monitor-loading' ? ['monitor loading state'] : view === 'states' ? STATE_LABELS : null;
    const { results, errors } = await measure(run.theme, null, view, only);
    console.log(`\n${run.name} · ${view}`);
    for (const r of results) {
      if (r.missing) continue;
      found.add(r.label);
      if (!r.info) judged += 1;
      if (!r.pass && !r.info) failures += 1;
      console.log(`  ${String(r.ratio).padStart(6)}  need ${r.need}  ${r.info ? '(info)  ' : `${r.pass ? 'PASS' : 'FAIL'}  `} ${r.label}${r.px ? ` (${r.px}px)` : ''}${r.extra ? ` · ${r.extra}` : ''}`);
    }
    if (errors.length) {
      failures += errors.length;
      console.log(`  page errors: ${errors.join('; ')}`);
    }
  }
  const required = run.views.includes('states') ? [...REQUIRED, ...STATE_LABELS] : [...REQUIRED];
  for (const label of required) {
    if (found.has(label)) continue;
    failures += 1;
    console.log(`       —  need —      FAIL  ${label}: not rendered in any view, so it could not be measured (the pill needs a loaded model; Monitor's state needs the screen to have drawn)`);
  }
}

await dropMade();

// Hover is where the layer's primary button used to fail.
/**
 * How a tinted control stays visible, which differs by theme.
 *
 * On a near-black page the fill itself must separate from the background, so
 * dark asserts fill-vs-page. On a near-white page a tinted fill cannot reach
 * that ratio and does not need to: the control is delimited by its accent
 * hairline and its shadow, the way Apple's light-mode tinted controls are. So
 * light asserts the *border* is present and visibly differs from the page —
 * which is exactly the thing that broke when the border was mistakenly bound to
 * the white specular token. A skin can put the page and the fill on the same
 * brightness (commander's blue page is as light as the tint), so either the
 * fill or the edge may carry the definition.
 */
async function fillVsPage(theme) {
  const page = await browser.newPage({ viewport: { width: 1512, height: 1110 } });
  const applied = await applyTheme(page, theme);
  await installColour(page);
  const out = await page.evaluate(() => {
    const { parse, over, lum, ratio } = window.nostromaColour;
    const btn = document.querySelector('.ns-btn--primary');
    if (!btn) return null;
    const fill = parse(getComputedStyle(btn).backgroundColor);
    if (!fill) return null;
    let pageBg = parse(getComputedStyle(document.querySelector('.main__body') ?? document.body).backgroundColor);
    if (!pageBg || (pageBg.r === 0 && pageBg.g === 0 && pageBg.b === 0)) {
      pageBg = parse(getComputedStyle(document.body).backgroundColor);
    }
    const cs = getComputedStyle(btn);
    const bw = parseFloat(cs.borderTopWidth) || 0;
    const declared = parse(cs.borderTopColor);
    // Composite the border over the page before comparing. A declared-but-faint
    // border (say 2% alpha) differs wildly from the page as a raw value while
    // being invisible on screen, which would make this check meaningless.
    const border = declared ? over(declared, pageBg) : null;
    const borderDelta = border
      ? Math.max(Math.abs(border.r - pageBg.r), Math.abs(border.g - pageBg.g), Math.abs(border.b - pageBg.b))
      : 0;
    return {
      ratio: ratio(fill, pageBg),
      luminance: Number(lum(fill).toFixed(3)),
      borderWidth: bw,
      borderDelta: Math.round(borderDelta),
    };
  });
  await page.close();
  return out ? { ...out, dark: applied.theme === 'dark', applied } : null;
}

for (const run of RUNS) {
  const r = await fillVsPage(run.theme);
  if (!r) continue;
  if (r.dark) {
    const edge = r.borderWidth >= 1 && r.borderDelta >= 10;
    const ok = r.ratio >= 1.5 || edge;
    if (!ok) failures += 1;
    console.log(
      `\n${run.name} · primary fill vs page\n  ${String(r.ratio).padStart(6)}  need 1.5  ${ok ? 'PASS' : 'FAIL'}  fill separates from the page (luminance ${r.luminance}); edge ${r.borderDelta}, ${r.borderWidth}px`,
    );
  } else {
    // Light: the hairline carries the definition, not the fill.
    const ok = r.borderWidth >= 1 && r.borderDelta >= 10;
    if (!ok) failures += 1;
    console.log(
      `\n${run.name} · primary fill definition\n  ${String(r.borderDelta).padStart(6)}  need 10   ${ok ? 'PASS' : 'FAIL'}  accent hairline delimits the tinted fill (fill is only ${r.ratio}:1 by design)`,
    );
  }
}

const { results: hovered } = await measure('light', '.nav__rail-hide', 'chrome');
const primary = hovered.find((r) => r.label === 'primary button');
judged += 1;
if (primary && !primary.pass) failures += 1;
console.log(`\nlight · primary button hovered\n  ${String(primary?.ratio).padStart(6)}  need ${primary?.need}  ${primary?.pass ? 'PASS' : 'FAIL'}  primary button (hover)`);

/* ----------------------------------------------------------------- Nono ---- */
/**
 * The eyes and the offer, in the eight states Nono can paint.
 *
 * Two things are enforced here. The rim: the eye is white, so on the light
 * theme the hairline around it is the only thing that makes the shape visible,
 * and it is held at 3:1 against the page (WCAG 1.4.11). The offer: a cue's halo
 * has to be *added* to that rim — the rule that replaced it left the eyes white
 * on white exactly when Nono had something to say.
 */
for (const theme of NONO_THEMES) {
  const page = await openNonoStage(browser, BASE, theme);
  const rows = await measureNono(page);
  /* The arc is read from the same open stage; the page is closed once, after
     both readings are taken. */
  const arc = await measureNonoArc(page);
  await page.close();
  console.log(`\n${theme} · Nono's eight states (rim at 3:1 against the page)`);
  for (const r of rows) {
    const rimOk = r.rim !== null && r.rim >= 3;
    judged += 1;
    if (!rimOk) failures += 1;
    /* Every state carries its boundary on the eye's rim, except the failed
       reply, whose shape is the crosses: there the red itself is measured. */
    console.log(`  ${String(r.rim ?? '—').padStart(6)}  need 3.0  ${rimOk ? 'PASS' : 'FAIL'}  ${r.state}: ${r.shape === 'cross' ? 'the cross' : 'rim'} (the eye itself is ${r.fill}:1 on ${r.page})`);
    if (!r.rimKept) {
      failures += 1;
      console.log('  —                     FAIL  ' + r.state + ': the eye has no rim, and no cross either');
    }
    if (r.offer && !r.halo) {
      failures += 1;
      console.log('  —                     FAIL  ' + r.state + ': the offer has no halo');
    }
    if (r.offer) console.log(`  ${String(r.haloSeen ?? '—').padStart(6)}  (info)     ${r.state}: the halo over the page`);
  }

  /* The checking arc: a state, so the hairline a reader sees has to reach 3:1
     over the page behind the face. It is measured from its composited paint,
     because 78% of the accent is not the accent. */
  console.log(`\n${theme} · Nono's checking arc (the painted hairline at 3:1 against the page)`);
  if (!arc) {
    failures += 1;
    console.log('       —  need 3.0  FAIL  the arc did not render on the check tile');
  } else {
    const arcOk = arc.ratio >= 3;
    judged += 1;
    if (!arcOk) failures += 1;
    console.log(`  ${arc.ratio.toFixed(2).padStart(6)}  need 3.0  ${arcOk ? 'PASS' : 'FAIL'}  the arc ${arc.paint} over ${arc.page} (${Math.round(arc.alpha * 100)}% of --ns-accent-text)`);
  }
}

/* The arc's real home is the Settings catalogue, on the tile's own surface. The
   stage measures it over the page, which is not what sits behind it there, and
   `--ns-surface-2` is the token most likely to be retuned: without this row a
   change to it would take the hairline under 3:1 and every other row would
   still pass. A tile that never rendered is a failure too, not a skip. */
for (const theme of NONO_THEMES) {
  const page = await openNonoCatalogue(browser, BASE, theme);
  const arc = await measureNonoArcInCatalogue(page);
  await page.close();
  console.log(`\n${theme} · the checking arc in Settings (the painted hairline at 3:1 over the tile)`);
  if (!arc) {
    failures += 1;
    console.log('       —  need 3.0  FAIL  the arc did not render on the catalogue\'s checking tile, so it could not be measured');
  } else {
    const arcOk = arc.ratio >= 3;
    judged += 1;
    if (!arcOk) failures += 1;
    console.log(`  ${arc.ratio.toFixed(2).padStart(6)}  need 3.0  ${arcOk ? 'PASS' : 'FAIL'}  the arc ${arc.paint} over the tile ${arc.under} (${Math.round(arc.alpha * 100)}% of --ns-accent-text)`);
  }
}

await browser.close();

if (judged < FLOOR) {
  failures += 1;
  console.log(`\ncontrast probe: only ${judged} of the ${FLOOR} pairs a real run measures were measured; a run that measures less is not a pass`);
}
console.log(failures ? `\ncontrast probe: ${failures} failure(s)` : `\ncontrast probe: all ${judged} pairings pass WCAG AA`);
process.exit(failures ? 1 : 0);
