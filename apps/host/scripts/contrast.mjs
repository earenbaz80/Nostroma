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
 * is computed, and every interactive state is measured separately — the kit's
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
  /* `info` measures a row without making it a door: it is printed with its
     ratio so a number exists, and a low one does not fail the run. */
  const probe = (label, sel, size, info = false) => {
    const el = document.querySelector(sel);
    if (!el) return { label, missing: true };
    const px = size ?? parseFloat(getComputedStyle(el).fontSize);
    const bg = bgOf(el);
    const f0 = parse(getComputedStyle(el).color);
    const fg = f0.a < 1 ? over(f0, bg) : f0;
    const r = ratio(fg, bg);
    const bold = Number(getComputedStyle(el).fontWeight) >= 700;
    const large = px >= 24 || (px >= 18.66 && bold);
    const need = large ? 3 : 4.5;
    return { label, ratio: r, px: Math.round(px), need, pass: r >= need, info };
  };
  return [
    probe('primary button', '.st-btn--primary'),
    probe('secondary button', '.st-btn--secondary'),
    probe('body copy', '.main__sub'),
    probe('muted meta', '.st-msg__meta', 12),
    probe('sidebar nav', '.navitem__text'),
    probe('sidebar group label', '.navgroup__label', 11),
    probe('user bubble', '.st-msg--user .st-bubble'),
    probe('assistant bubble', '.st-msg--assistant .st-bubble'),
    /* No 'generating badge' row: `.st-badge--generating` had one producer, the
       kit's `Pill`, and nothing in the app rendered it — the row measured a
       colour no screen showed. The status a person sees is Monitor's own state
       below (`.mon-live[data-phase]` and the phase `<strong>`, painted by
       monitor.css), which is not that class and not a pill. */
    probe('accent pill', '.st-pill--accent', 13),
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
    probe('table header', '.st-table th', 11),
    probe('mono code', '.mono', 13),
    /* The file preview is the dock's Files pane: `.filepreview__body` belonged to
       the workspace detail panel, which no component renders any more, so this
       row was always null and the filter below dropped it in silence. */
    probe('file preview', '.files__text', 11),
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
    /* #/settings, #/serving and #/skills open the Settings dialog over Chat
       (router.ts's RETIRED); the other three are the screen itself. */
    const dialog = route === 'settings' || route === 'serving' || route === 'skills';
    await waitForScreen(page, dialog ? '.settings-dialog' : '.main__body');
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
      for (const [label, sel] of [['input boundary', '.st-input'], ['card boundary', '.st-card']]) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const cs = getComputedStyle(el);
        const border = parse(cs.borderTopColor);
        const bw = parseFloat(cs.borderTopWidth) || 0;
        if (border && bw > 0) info.push({ label, ratio: ratio(border, under(el)) });
      }
      // A switch's state is carried by knob position; the track reinforces it.
      const sw = document.querySelector('.st-toggle');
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
 * The judged pairs a real run measures on a fresh host with no model (167 on
 * this build), so a run that prints only the rows it happened to find cannot
 * pass: a route that stopped rendering, or a loop that never ran, leaves
 * fewer rows and no failure.
 */
const FLOOR = 167;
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
    await waitForScreen(page, '.st-pill--accent');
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
    await waitForAny(page, ['.st-msg--user .st-bubble', '.st-toast']);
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
  { name: 'light', theme: 'light', views: ['chrome', 'models', 'monitor', 'monitor-loading', 'monitor-badges', 'conversation', 'files', 'pills'] },
  { name: 'dark', theme: 'dark', views: ['chrome', 'models', 'monitor', 'monitor-loading', 'monitor-badges', 'conversation', 'files', 'pills'] },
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
    /* The seeded loading view is only for its one row; the other probes have
       their own views and would report missing elements. */
    const { results, errors } = await measure(run.theme, null, view, view === 'monitor-loading' ? ['monitor loading state'] : null);
    console.log(`\n${run.name} · ${view}`);
    for (const r of results) {
      if (r.missing) continue;
      found.add(r.label);
      if (!r.info) judged += 1;
      if (!r.pass && !r.info) failures += 1;
      console.log(`  ${String(r.ratio).padStart(6)}  need ${r.need}  ${r.info ? '(info)  ' : `${r.pass ? 'PASS' : 'FAIL'}  `} ${r.label} (${r.px}px)`);
    }
    if (errors.length) {
      failures += errors.length;
      console.log(`  page errors: ${errors.join('; ')}`);
    }
  }
  for (const label of REQUIRED) {
    if (found.has(label)) continue;
    failures += 1;
    console.log(`       —  need —      FAIL  ${label}: not rendered in any view, so it could not be measured (the pill needs a loaded model; Monitor's state needs the screen to have drawn)`);
  }
}

await dropMade();

// Hover is where the kit's primary button used to fail.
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
    const btn = document.querySelector('.st-btn--primary');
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
