#!/usr/bin/env node
/**
 * Visual regression for the app shell.
 *
 *   node scripts/visual.mjs              compare with the saved captures
 *   node scripts/visual.mjs --update     save the current screens as the reference
 *   node scripts/visual.mjs --only=chat --theme=dark --size=1024x768
 *
 * Takes the app's start screen and a dialog over it, at the same size, with the same
 * preferences, and compares each one with the PNG kept in tests/visual.
 *
 * The host is cut off for the capture: every /api/ request is aborted. Without it the
 * start screen prints an empty session list, no model and no readings, which is the
 * only state that comes out the same on two runs and on two machines. With the host
 * live, the session list and the numbers under the composer change between runs, and a
 * capture that moved for that reason is not a design change.
 *
 * Every screen is shot three times, a beat apart. A pixel that differs between those
 * three is one the app moves on its own, and it is left out of the comparison.
 * Everything else must hold: a capture fails when a channel moves by more than
 * TOLERANCE, or when more than SHARE of the still pixels move at all. A failure writes
 * a mask of the pixels that moved to ../../.shots/visual/.
 *
 * The baselines change only on purpose: run --update after a design change you meant
 * to make, and look at the PNG it writes before you commit it.
 *
 * Requires the dev server: `npm run dev` at URL or http://localhost:5199.
 */
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { requireChromium } from './browser.mjs';
import { envVar } from '../server/env-compat.mjs';

const BASE = envVar('URL') ?? 'http://localhost:5199';
const REFERENCE = new URL('../tests/visual/', import.meta.url);
const FAILURES = new URL('../../../.shots/visual/', import.meta.url);

/* A channel may move by this much, and this share of the still pixels may move at all,
   before a capture counts as changed. Measured on a green run here: 0 px and 0 channels,
   because the same browser draws the same page twice. The room is for a different
   browser build or a rounded scrollbar, not for a moved border. */
const TOLERANCE = 8;
const SHARE = 0.0005;
/* The gaps between the three shots of one screen. Long enough for a counter to tick,
   short enough that the page does not move on to another state. */
const BEATS = [250, 250];

const SIZE_ARG = /^\d+x\d+$/;
const args = process.argv.slice(2);
const update = args.includes('--update');
const pick = (name, fallback) => {
  const hit = args.filter(a => a.startsWith(`--${name}=`)).map(a => a.slice(name.length + 3));
  return hit.length ? hit : fallback;
};
const sizes = pick('size', ['1280x900']).filter(s => SIZE_ARG.test(s));
const themes = pick('theme', ['dark', 'light']);
const only = pick('only', []);

if (!sizes.length) {
  console.error('Sizes look like 1280x900.');
  process.exit(2);
}

const SCREENS = [
  // The start screen: sidebar, transcript and composer on an empty chat.
  { name: 'chat', open: async () => {} },
  // A dialog over it: the sheet, its actions and the scrim behind it.
  {
    name: 'settings',
    open: async (page) => {
      // A DOM click, not a hit test: a layer that is still fading out can sit over the
      // link and swallow a real click.
      await page.getByRole('link', { name: /Ajustes|Settings/ }).first().evaluate(el => el.click());
      await page.locator('.dialog-surface').first().waitFor({ state: 'visible', timeout: 8000 });
    },
  },
].filter(screen => !only.length || only.includes(screen.name));

const executablePath = requireChromium();

/* Animations and the caret would move pixels in every shot. The tour is a first-run
   guide, not the shell; it types its text, so it never holds still. With the host cut,
   the app raises its own banner and an error toast, and those are the test's doing, not
   the design: both are taken out of the page. The relative time on each chat row ticks
   between runs. Opacity is used, not visibility, for the readings: a child of the vitals
   row sets its own visibility, and it kept painting. The styles apply to the capture
   only; the app keeps them at run time. */
const FREEZE = `
  .boot, .apptour, .dialog-layer:has(.apptour), .connbar, .st-toasts { display: none !important; }
  .vitals, .navsession__time, .composer__foot { opacity: 0 !important; }
  *, *::before, *::after {
    animation: none !important;
    transition: none !important;
    caret-color: transparent !important;
  }
`;

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
const shotPage = await browser.newPage();
const rows = [];
let failed = 0;

/**
 * Compares the baseline with the first of three shots of the same screen.
 * `still` marks the pixels the three shots agree on: only those count.
 */
const compare = (base, first, second, third) => shotPage.evaluate(async ({ base, first, second, third, tolerance }) => {
  const load = async (base64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${base64.replace(/^data:image\/png;base64,/, '')}`;
    await img.decode();
    return img;
  };
  const pixels = async (base64) => {
    const img = await load(base64);
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    return { width: img.width, height: img.height, data: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
  };
  const [b, a, c, d] = await Promise.all([pixels(base), pixels(first), pixels(second), pixels(third)]);
  if (b.width !== a.width || b.height !== a.height)
    return { resized: true, a: [a.width, a.height], b: [b.width, b.height] };
  const mask = new ImageData(a.width, a.height);
  const delta = (p, q, i) => Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2]));
  let changed = 0;
  let still = 0;
  let worst = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    // The three shots disagree here: the app moves this pixel on its own.
    if (delta(a.data, c.data, i) || delta(a.data, d.data, i) || delta(c.data, d.data, i)) continue;
    still += 1;
    const moved = delta(b.data, a.data, i);
    if (!moved) continue;
    changed += 1;
    if (moved > worst) worst = moved;
    mask.data[i] = 255;
    mask.data[i + 1] = moved > tolerance ? 0 : 255;
    mask.data[i + 2] = moved > tolerance ? 0 : 255;
    mask.data[i + 3] = 255;
  }
  const out = document.createElement('canvas');
  out.width = a.width;
  out.height = a.height;
  out.getContext('2d').putImageData(mask, 0, 0);
  return { changed, still, worst, mask: out.toDataURL('image/png').split(',')[1] };
}, { base, first, second, third, tolerance: TOLERANCE });

for (const size of sizes) {
  const [width, height] = size.split('x').map(Number);
  for (const theme of themes) {
    for (const screen of SCREENS) {
      const name = `${size}-${theme}-${screen.name}`;
      const file = new URL(`${name}.png`, REFERENCE);
      const context = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: 1,
        colorScheme: theme === 'dark' ? 'dark' : 'light',
        reducedMotion: 'reduce',
      });
      // The host is cut off: no sessions, no model, no readings. See the header.
      await context.route(/\/api\//, route => route.abort());
      const page = await context.newPage();
      await page.addInitScript(({ theme }) => {
        localStorage.setItem('nostroma.prefs.v2', JSON.stringify({
          language: 'es', onboardingSeen: true, theme, uiScale: 1, sizeDefaults: 2,
        }));
        localStorage.setItem('nostroma.workbench.v1', JSON.stringify({ open: false }));
        localStorage.setItem('nostroma.tasks-open', 'true');
      }, { theme });
      await page.goto(BASE, { waitUntil: 'load' });
      await page.waitForTimeout(2200);
      await page.addStyleTag({ content: FREEZE });
      /* The tour's layer keeps the pointer even when it is hidden, so take it out. */
      await page.evaluate(() => {
        for (const tour of document.querySelectorAll('.apptour')) tour.closest('.dialog-layer')?.remove();
      });
      await page.evaluate(() => document.fonts.ready);
      await screen.open(page);
      await page.waitForTimeout(900);

      const shots = [];
      for (let i = 0; i <= BEATS.length; i += 1) {
        if (i) await page.waitForTimeout(BEATS[i - 1]);
        shots.push((await page.screenshot()).toString('base64'));
      }
      await context.close();

      if (update) {
        mkdirSync(REFERENCE, { recursive: true });
        writeFileSync(file, Buffer.from(shots[0], 'base64'));
        rows.push({ name, ok: true, note: 'saved' });
        continue;
      }
      if (!existsSync(file)) {
        failed += 1;
        rows.push({ name, ok: false, note: 'no reference: run --update to save one' });
        continue;
      }
      const result = await compare(readFileSync(file).toString('base64'), ...shots);
      if (result.resized) {
        failed += 1;
        rows.push({ name, ok: false, note: `size changed: ${result.a.join('x')} -> ${result.b.join('x')}` });
        continue;
      }
      const share = result.changed / result.still;
      const ok = result.changed === 0 || (result.worst <= TOLERANCE && share <= SHARE);
      if (ok) {
        rows.push({ name, ok: true, note: result.changed ? `${result.changed} px of ${result.still} still pixels within tolerance (max ${result.worst})` : 'same' });
        continue;
      }
      failed += 1;
      mkdirSync(FAILURES, { recursive: true });
      writeFileSync(new URL(`${name}.png`, FAILURES), Buffer.from(result.mask, 'base64'));
      rows.push({
        name,
        ok: false,
        note: `${result.changed} px of ${result.still} still pixels changed (${(share * 100).toFixed(2)}%, max ${result.worst}); mask: .shots/visual/${name}.png`,
      });
    }
  }
}

await browser.close();

const width = Math.max(...rows.map(r => r.name.length));
for (const row of rows) console.log(`${row.ok ? '✔' : '✖'} ${row.name.padEnd(width)}  ${row.note}`);
console.log(update
  ? `\n${rows.length} capture(s) written to tests/visual/.`
  : failed
    ? `\n${failed} of ${rows.length} capture(s) moved. If the change is the one you meant, run --update and look at the PNG.`
    : `\n${rows.length} capture(s) unchanged.`);
process.exit(failed ? 1 : 0);
