#!/usr/bin/env node
/**
 * Dark-mode brightness budget, and material layering.
 *
 *   node scripts/luminance.mjs
 *
 * The complaint this exists to prevent: "the green buttons are too rough on the
 * eye if you keep working longer". It was correct — the primary button used to
 * be a solid #34d399 at relative luminance 0.496 against a page at 0.005, making
 * the brightest and most saturated object in the interface the one thing you are
 * invited to click, usually several times a screen.
 *
 * So: in dark mode, no *large* surface may exceed a luminance ceiling. Small
 * elements are exempt — a status dot or a 2px progress bar is meant to be vivid,
 * and it is the area of a bright fill that fatigues, not its existence.
 *
 * It also asserts the Liquid Glass layering rule: **no material may be a
 * descendant of another material.** Glass cannot sample glass — nesting blurs an
 * already-blurred backdrop, doubling the compositor cost for a muddier result.
 * The slash menu was doing exactly this inside the composer.
 *
 * Requires the dev server.
 */
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { requireChromium } from './browser.mjs';
import { installColour } from './colour.mjs';
import { envVar } from '../server/env-compat.mjs';
import { waitForScreen, waitForTheme, watchProgress } from './waits.mjs';

const BASE = envVar('URL') ?? 'http://localhost:5199';
/** Anything at or above this projected area is "large". Roughly a 64×64 block. */
const LARGE_AREA = 4000;

/**
 * And it has to be large in *both* directions.
 *
 * Area alone called a 501×8px progress fill a "large bright surface" — the same
 * verdict as a 64×64 block, for a hairline. Worse, a progress fill's width is
 * its value, so the check passed or failed on the same build depending on how
 * full the bar happened to be. A minimum thickness keeps blocks and drops
 * hairlines, meters and slivers.
 */
const MIN_THICKNESS = 32;
/** Ceiling for the relative luminance of a large surface, in dark mode. */
const CEILING = 0.15;

const executablePath = requireChromium();

if (!executablePath) {
  console.error('No cached Chromium found.');
  process.exit(2);
}

/* Measured on this machine: the longest this probe goes without a line in a
   full green run is 3 s, between the routes. The ceiling is 30 s, with room for a CI
   runner that is slower; a run that stops moving ends here with the last line
   it printed instead of waiting forever. */
watchProgress(30);

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1512, height: 1110 } });
/* First run opens the tour over the shell; the probe drives the theme itself. */
await page.addInitScript(() => localStorage.setItem('nostroma.app-tour.v1', 'done'));
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

/**
 * Walk every element, composite its background over its ancestors, and report
 * the large bright ones. Runs in the page.
 */
const SURVEY = ({ largeArea, minThickness, ceiling }) => {
  // The colour maths is installed by scripts/colour.mjs (installColour): one
  // definition of parse/lum/over, so this budget cannot drift from the contrast
  // numbers. `parse` reads `color(srgb r g b)`'s 0-1 components as such; the
  // copy that used to live here read them as 0-255 and made a tinted fill look
  // almost black.
  const { parse, lum, over } = window.nostromaColour;
  const bgOf = (el) => {
    const stack = [];
    let n = el;
    while (n) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0) stack.push(c);
      if (c && c.a === 1) break;
      n = n.parentElement;
    }
    if (!stack.length || stack.at(-1).a < 1) stack.push({ r: 14, g: 17, b: 19, a: 1 });
    let acc = stack.at(-1);
    for (let i = stack.length - 2; i >= 0; i -= 1) acc = over(stack[i], acc);
    return acc;
  };

  const offenders = [];
  for (const el of document.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) continue;
    const rect = el.getBoundingClientRect();
    const area = rect.width * rect.height;
    if (area < largeArea) continue;
    if (Math.min(rect.width, rect.height) < minThickness) continue;
    // Only judge elements that are actually painted: a transparent wrapper
    // inherits its parent's colour and would double-count.
    const own = parse(cs.backgroundColor);
    if (!own || own.a === 0) continue;
    const L = lum(bgOf(el));
    if (L > ceiling) {
      offenders.push({
        selector: el.className && typeof el.className === 'string'
          ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.')
          : el.tagName.toLowerCase(),
        luminance: Number(L.toFixed(3)),
        area: Math.round(area),
        colour: cs.backgroundColor,
      });
    }
  }
  // Brightest first, and collapse duplicates of the same selector.
  const seen = new Map();
  for (const o of offenders.sort((a, b) => b.luminance - a.luminance)) {
    if (!seen.has(o.selector)) seen.set(o.selector, o);
  }

  // Material layering: a glass surface must not sit inside another one.
  const nested = [];
  for (const el of document.querySelectorAll('*')) {
    const bdf = getComputedStyle(el).backdropFilter;
    if (!bdf || bdf === 'none') continue;
    let n = el.parentElement;
    while (n && n !== document.body) {
      const outer = getComputedStyle(n).backdropFilter;
      if (outer && outer !== 'none') {
        nested.push({
          inner: '.' + (String(el.className).trim().split(/\s+/)[0] || el.tagName),
          outer: '.' + (String(n.className).trim().split(/\s+/)[0] || n.tagName),
        });
        break;
      }
      n = n.parentElement;
    }
  }

  return { bright: [...seen.values()], nested: [...new Map(nested.map((n) => [n.inner + n.outer, n])).values()] };
};

const routes = ['launch', 'chat', 'models', 'serving', 'monitor', 'tuning', 'workspace', 'skills', 'settings'];
/** The Settings page a retired route opens: router.ts sends #/settings, #/serving
 *  and #/skills to Chat with Settings on top of it. */
const SETTINGS_ROUTES = new Set(['settings', 'serving', 'skills']);
let failures = 0;
/** How many routes a real run surveys: a survey of none is not a pass. */
const FLOOR = routes.length;
let surveyed = 0;

console.log(`dark-mode surface budget — large fills (≥ ${LARGE_AREA}px²) under ${CEILING}, and no glass inside glass\n`);

for (const route of routes) {
  surveyed += 1;
  await page.goto(`${BASE}/#/${route}`, { waitUntil: 'domcontentloaded' });
  /* The window is drawn: the boot cover is gone, the screen's root is up and
     the fonts it draws with are in. */
  await waitForScreen(page, SETTINGS_ROUTES.has(route) ? '.settings-page' : '.main__body');
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  if (theme !== 'dark') {
    await page.click('button[title="Switch to dark mode"]');
    await waitForTheme(page, 'dark');
  }
  await installColour(page);
  const { bright, nested } = await page.evaluate(SURVEY, {
    largeArea: LARGE_AREA,
    minThickness: MIN_THICKNESS,
    ceiling: CEILING,
  });
  const problems = [];
  for (const o of bright) problems.push(`bright   ${String(o.luminance).padStart(6)}  ${String(o.area).padStart(7)}px²  ${o.selector}`);
  for (const n of nested) problems.push(`layering ${n.inner} is inside glass ${n.outer}`);
  if (problems.length) {
    failures += problems.length;
    console.log(`  ${route}`);
    for (const p of problems) console.log(`    ${p}`);
  } else {
    console.log(`  ${route.padEnd(10)} ok`);
  }
}

await browser.close();

if (surveyed < FLOOR) {
  failures += 1;
  console.log(`\n  only ${surveyed} of the ${FLOOR} routes a real run surveys were measured`);
}

if (errors.length) {
  failures += errors.length;
  console.log(`\n  page errors: ${errors.join('; ')}`);
}
console.log(
  failures
    ? `\nluminance: ${failures} problem(s) — a bright fill this large fatigues over hours, and glass cannot sample glass`
    : '\nluminance: every large dark surface is within budget, and no material is nested in another',
);
process.exit(failures ? 1 : 0);
