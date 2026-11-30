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
import { NONO_THEMES, measureNono, openNonoStage } from './nono-states.mjs';

const BASE = envVar('URL') ?? 'http://localhost:5199';

/** Rows the probe must actually measure. A row whose selector found nothing used
 *  to be dropped by the filter below, and a dropped row reads like a pass: with
 *  no engine the badge and the pill never render, so those pairs were never
 *  checked. Now they fail and say why. */
const REQUIRED = new Set(['generating badge', 'accent pill']);

const executablePath = requireChromium();

if (!executablePath) {
  console.error('No cached Chromium found. Run `npm run shot -- x.png <url>` once to confirm the harness.');
  process.exit(2);
}

/** Runs in the page. Kept as a string so it can be injected verbatim. */
const PROBE = () => {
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
  const probe = (label, sel, size) => {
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
    return { label, ratio: r, px: Math.round(px), need, pass: r >= need };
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
    probe('generating badge', '.st-badge--generating', 13),
    probe('accent pill', '.st-pill--accent', 13),
    probe('table header', '.st-table th', 11),
    probe('mono code', '.mono', 13),
    /* The file preview is the dock's Files pane: `.filepreview__body` belonged to
       the workspace detail panel, which no component renders any more, so this
       row was always null and the filter below dropped it in silence. */
    probe('file preview', '.files__text', 11),
    /* The accent-filled surfaces in dark mode are the same two elements as
       `primary button` and `user bubble` above: probing them again under another
       label printed the same number twice. */
  ].filter(Boolean);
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
  }, theme);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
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
    await page.waitForTimeout(1000);
    // Drive the keyboard so a real focus ring renders rather than a simulated one.
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.waitForTimeout(250);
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

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
let failures = 0;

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

async function measure(theme, hoverSelector, view) {
  const page = await browser.newPage({ viewport: { width: 1512, height: 1110 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await applyTheme(page, theme);
  if (view === 'models') {
    /* The status pill lives here: NativeModels renders Loaded or Downloaded on
       the model rows, so the shell's chat screen never has one. */
    await page.goto(`${BASE}/#/models`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1400);
  }
  if (view === 'conversation') {
    await page.click('button.nav-new');
    await page.waitForTimeout(300);
    await page.fill('textarea', 'Show me everything');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(6200);
  }
  if (view === 'files') {
    /* The dock's Files pane, on the folder made above, is the only place a file
       is read today. It opens through its own store, so the page is reloaded with
       that store set, and the file is clicked the way a person opens one. */
    await page.evaluate(() => localStorage.setItem('nostroma.workbench.v1', JSON.stringify({ open: true, tab: 'files' })));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    await page.locator('#workbench-tab-files').click();
    await page.waitForSelector('#workbench-pane-files .files__split', { state: 'visible', timeout: 15000 });
    const trigger = page.locator('#workbench-pane-files [aria-label="Workspace"]');
    if (await trigger.count() && FILE_WORKSPACE) {
      await trigger.click();
      await page.waitForTimeout(300);
      const option = page.locator(`[role="option"]:has-text("${FILE_WORKSPACE}")`).first();
      if (await option.count()) { await option.click(); await page.waitForTimeout(800); }
    }
    const row = page.locator('#workbench-pane-files .files__row:not(.files__row--dir)').first();
    if (await row.count()) {
      await row.click();
      await page.waitForSelector('#workbench-pane-files .files__text', { timeout: 8000 });
      await page.waitForTimeout(200);
    }
  }
  if (hoverSelector) {
    await page.hover(hoverSelector);
    await page.waitForTimeout(350);
  } else {
    await page.mouse.move(760, 980); // park away from controls so nothing is hovered
    await page.waitForTimeout(250);
  }
  await installColour(page);
  const results = await page.evaluate(PROBE);
  await page.close();
  return { results, errors };
}

/** The five palettes the store can switch to, plus the two plain themes. A skin
 *  is measured on the shell alone: the button, the badge and the pill live
 *  there, and sending a conversation per skin would triple the run without
 *  adding a pairing. */
const RUNS = [
  { name: 'light', theme: 'light', views: ['chrome', 'models', 'conversation', 'files'] },
  { name: 'dark', theme: 'dark', views: ['chrome', 'models', 'conversation', 'files'] },
  ...['matrix', 'solarized', 'commander', 'eink'].map(theme => ({ name: theme, theme, views: ['chrome', 'models'] })),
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
    const { results, errors } = await measure(run.theme, null, view);
    console.log(`\n${run.name} · ${view}`);
    for (const r of results) {
      if (r.missing) continue;
      found.add(r.label);
      if (!r.pass) failures += 1;
      console.log(`  ${String(r.ratio).padStart(6)}  need ${r.need}  ${r.pass ? 'PASS' : 'FAIL'}  ${r.label} (${r.px}px)`);
    }
    if (errors.length) {
      failures += errors.length;
      console.log(`  page errors: ${errors.join('; ')}`);
    }
  }
  for (const label of REQUIRED) {
    if (found.has(label)) continue;
    failures += 1;
    console.log(`       —  need —      FAIL  ${label}: not rendered in any view, so it could not be measured (the pill needs a loaded model; the badge needs a generation in progress)`);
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
  await page.close();
  console.log(`\n${theme} · Nono's eight states (rim at 3:1 against the page)`);
  for (const r of rows) {
    const rimOk = r.rim !== null && r.rim >= 3;
    if (!rimOk) failures += 1;
    console.log(`  ${String(r.rim ?? '—').padStart(6)}  need 3.0  ${rimOk ? 'PASS' : 'FAIL'}  ${r.state}: rim (the eye itself is ${r.fill}:1 on ${r.page})`);
    if (!r.rimKept) {
      failures += 1;
      console.log('  —                     FAIL  ' + r.state + ': the eye has no rim');
    }
    if (r.offer && !r.halo) {
      failures += 1;
      console.log('  —                     FAIL  ' + r.state + ': the offer has no halo');
    }
    if (r.offer) console.log(`  ${String(r.haloSeen ?? '—').padStart(6)}  (info)     ${r.state}: the halo over the page`);
  }
}

await browser.close();

console.log(failures ? `\ncontrast probe: ${failures} failure(s)` : '\ncontrast probe: all pairings pass WCAG AA');
process.exit(failures ? 1 : 0);
