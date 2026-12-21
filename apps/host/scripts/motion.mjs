#!/usr/bin/env node
/**
 * Motion capture and interruptibility check.
 *
 *   node scripts/motion.mjs
 *
 * Two jobs:
 *
 *  1. Record the canonical interactions and sample frames from each recording
 *     into a contact sheet (`.shots/motion-<name>.png`), so choreography can be
 *     reviewed as pictures rather than argued about.
 *  2. Assert the thing a screenshot cannot show: that a surface toggled
 *     mid-flight *reverses* rather than queueing or jumping to the end.
 *
 * Requires the dev server and a cached Chromium. The bundled ffmpeg that ships
 * with Playwright is used to extract frames.
 */
import { chromium } from 'playwright-core';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdirSync, rmSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { requireChromium } from './browser.mjs';
import { envVar } from '../server/env-compat.mjs';
import { NONO_THEMES, openNonoStage, shootNonoStage } from './nono-states.mjs';
import { waitForAny, waitForAttribute, waitForHash, waitForMissing, waitForPaint, waitForScreen, waitForTheme, waitForTransitions, watchProgress } from './waits.mjs';

const run = promisify(execFile);
const BASE = envVar('URL') ?? 'http://localhost:5199';
const ROOT = resolve(envVar('SHOTS') ?? '.shots');
const TMP = join(ROOT, 'motion-frames');
mkdirSync(TMP, { recursive: true });

const executablePath = requireChromium();

const ffmpeg = [
  join(homedir(), 'Library/Caches/ms-playwright/ffmpeg-1011/ffmpeg-mac'),
  '/opt/homebrew/bin/ffmpeg',
].find((p) => existsSync(p));

if (!executablePath) {
  console.error('No cached Chromium found.');
  process.exit(2);
}

const W = 1280;
const H = 720;
const failures = [];

/** Record one interaction, then sample frames from the resulting webm. */
async function clip(browser, name, script) {
  const dir = join(TMP, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });

  const t0 = Date.now();
  const context = await browser.newContext({
    viewport: { width: W, height: H },
    recordVideo: { dir, size: { width: W, height: H } },
  });
  const page = await context.newPage();
  await skipTour(page);
  page.on('pageerror', (e) => failures.push(`${name}: page error — ${e.message}`));
  await page.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
  await waitForScreen(page, '.main__body');
  // Recording starts at context creation, so the first second is page load.
  // Each clip reports when its interaction actually happened, and frames are
  // sampled from that window — otherwise every sheet shows an idle app.
  const started = Date.now();
  await script(page);
  const window = { from: (started - t0) / 1000, to: (Date.now() - t0) / 1000 };
  const video = page.video();
  await context.close();

  const videoPath = video ? await video.path() : null;
  if (!videoPath || !existsSync(videoPath)) {
    failures.push(`${name}: no recording produced`);
    return null;
  }

  if (!ffmpeg) {
    console.log(`  ${name}: recorded, but no ffmpeg found to sample frames`);
    return videoPath;
  }

  // The ffmpeg Playwright bundles is a stripped build (no `fps` or `hstack`
  // filters), so frames are taken by seeking to a timestamp and grabbing one.
  const span = Math.max(0.6, window.to - window.from);
  const stamps = Array.from({ length: 6 }, (_, i) => Number((window.from + (span * i) / 5).toFixed(2)));
  const frames = [];
  for (const t of stamps) {
    const out = join(dir, `t${String(t).replace('.', '_')}.png`);
    await run(ffmpeg, ['-y', '-ss', String(t), '-i', videoPath, '-frames:v', '1', out]).catch(() => {});
    if (existsSync(out)) frames.push(out);
  }
  if (!frames.length) failures.push(`${name}: ffmpeg produced no frames`);
  return { videoPath, frames, window };
}

/**
 * Stitch sampled frames into one image. Done in Python rather than ffmpeg
 * because the bundled build has no `hstack` filter.
 */
async function contactSheet(name, frames) {
  if (!frames?.length) return;
  const out = join(ROOT, `motion-${name}.png`);
  const script = `
import sys
from PIL import Image
paths, out = sys.argv[1:-1], sys.argv[-1]
ims = [Image.open(p) for p in paths]
w = sum(i.width for i in ims)
h = max(i.height for i in ims)
sheet = Image.new('RGB', (w, h), '#ffffff')
x = 0
for im in ims:
    sheet.paste(im, (x, 0))
    x += im.width
sheet.save(out)
`;
  await run('python3', ['-c', script, ...frames, out]).catch(() =>
    failures.push(`${name}: could not build the contact sheet`),
  );
  if (existsSync(out)) console.log(`  ${name}: ${frames.length} frames -> ${out}`);
}

/* Measured on this machine: the longest this probe goes without a line in a
   full green run is 14 s, on the route that runs the longest transition. The ceiling is 60 s, with room for a CI
   runner that is slower; a run that stops moving ends here with the last line
   it printed instead of waiting forever. */
watchProgress(60);

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
/** First run opens the tour over the shell; the probe drives the interactions itself. */
const skipTour = (page) => page.addInitScript(() => localStorage.setItem('nostroma.app-tour.v1', 'done'));
console.log('recording interactions\n');

const clips = {
  'route-change': async (page) => {
    /* A destination is the modifier, Alt and its own digit (DESTINATIONS in
       lib/commands.ts); Control stands in for ⌘ on every OS. The Meta+3 and
       Meta+5 this clip pressed before reach no command, so it recorded none. */
    await page.keyboard.press('Control+Alt+4');
    await waitForHash(page, 'models');
    await page.keyboard.press('Control+Alt+2');
    await waitForHash(page, 'monitor');
  },
  'drawer-toggle': async (page) => {
    /* The task row is in the sidebar and the click waits for it to be
       actionable; the dialog says it is up by being in `.dialog-layer`. */
    await page.click('button.nav-new');
    await page.getByRole('button', {name:'Add a task',exact:true}).click();
    await page.waitForSelector('.dialog-layer');
    await waitForTransitions(page, '');
    await page.getByRole('button', {name:/Close .*task/i}).click();
    await waitForMissing(page, '.dialog-layer');
  },
  'palette-toggle': async (page) => {
    await page.keyboard.press('Meta+k');
    await waitForAttribute(page, '.modal', 'data-open', 'true');
    await page.keyboard.press('Escape');
    await waitForAttribute(page, '.modal', 'data-open', 'false');
  },
  disclosure: async (page) => {
    await page.click('button.nav-new');
    await page.fill('textarea', 'read the readme');
    await page.keyboard.press('Enter');
    /* The turn is answered when the transcript holds a reply or the toast that
       says there is no model, and the store stops calling it live. */
    await waitForAny(page, ['.ns-msg--assistant', '.ns-toast'], { timeout: 30000 });
    await page.waitForFunction(() => document.documentElement.dataset.streaming !== 'true', null, { timeout: 60000 });
    const details = page.locator('.ns-collapse').first();
    if (await details.count()) {
      for (let fold = 0; fold < 2; fold += 1) {
        await details.locator('summary').click();
        await waitForTransitions(page, '');
        await waitForPaint(page);
      }
    }
  },
};

for (const [name, script] of Object.entries(clips)) {
  const result = await clip(browser, name, script);
  if (result && typeof result === 'object') {
    console.log(`  ${name}: sampling ${result.window.from.toFixed(2)}s–${result.window.to.toFixed(2)}s`);
    await contactSheet(name, result.frames);
  }
}

/* ------------------------------------------------------- Nono's states ---- */

/**
 * The eight faces as a contact sheet, one per theme, so the rim and the halo can
 * be looked at without anyone taking a screenshot by hand. The stage is opened
 * with motion reduced: a still face is what a reader compares, and a sheet caught
 * mid-blink would show half-height eyes and invite the wrong conclusion.
 *
 * The breathing itself is asserted below, where the reduced-motion behaviour is
 * checked against the same page.
 */
console.log('\nNono states\n');
for (const theme of NONO_THEMES) {
  try {
    const page = await openNonoStage(browser, BASE, theme, { reducedMotion: true });
    const file = await shootNonoStage(page, ROOT, theme);
    await page.close();
    console.log(`  ${theme}: 8 states -> ${file}`);
  } catch (error) {
    failures.push(`nono states (${theme}): ${error instanceof Error ? error.message.split('\n')[0] : error}`);
  }
}

/* ---------------------------------------------------- interruptibility ---- */

/**
 * Open a surface, reverse it mid-flight, and confirm it comes to rest in the
 * reversed state. A queued or keyframe-driven animation fails this: it finishes
 * the entrance first and only then plays the exit.
 */
async function reversesMidFlight(label, open, close, readState, arriving) {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  await skipTour(page);
  await page.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
  await waitForScreen(page, '.main__body');
  await open(page);
  /* The surface is in the page but its entrance has not been drawn yet: the
     frame after it appears is inside the transition, which is where the
     reversal has to be asked for. */
  await page.waitForSelector(arriving, { state: 'visible' });
  await waitForPaint(page);
  await close(page);
  /* In place of a 500 ms guess at the longest transition on the scale. */
  await waitForTransitions(page, '');
  const settled = await readState(page);
  await page.close();
  if (!settled) failures.push(`${label}: did not settle in the reversed state`);
  console.log(`  ${label}: reversed mid-flight — ${settled ? 'settled closed' : 'STUCK OPEN'}`);
}

/* A step that throws must still leave the other checks reported — a crash
   before the summary tells the reader nothing about what did pass. */
try {
  await reversesMidFlight(
    'task dialog',
    async (p) => {
      await p.click('button.nav-new');
      await p.getByRole('button', {name:'Add a task',exact:true}).click();
    },
    (p) => p.getByRole('button', {name:/Close .*task/i}).click(),
    (p) =>
      p.evaluate(() => {
        const el = document.querySelector('.dialog-layer');
        if (!el) return true;
        return getComputedStyle(el).visibility === 'hidden';
      }),
    '.dialog-layer',
  );

  await reversesMidFlight(
    'command palette',
    (p) => p.keyboard.press('Meta+k'),
    (p) => p.keyboard.press('Escape'),
    (p) =>
      p.evaluate(() => {
        const el = document.querySelector('.modal');
        return !!el && !el.matches('[data-open="true"]') && getComputedStyle(el).visibility === 'hidden';
      }),
    '.modal',
  );

  /* The twist while a reply streams, and the two crosses when one fails,
     carry state rather than decoration: they run, and they stop when motion is
     reduced. The crosses live on the eye's pseudos, which a selector of
     elements never sees, so they are read by their pseudo. Nothing else on
     Nono loops. */
  async function nonoMotion() {
    const readNono = (page) =>
      page.evaluate(() => {
        /* The twist lives in the dot lattice, not the pair: the pair carries the
           ring that fills with the reply, and a turn there would carry it round. */
        const turning = getComputedStyle(document.querySelector('[data-nono-state="thinking"] .nono__layer')).animationName;
        const eye = document.querySelector('[data-nono-state="oops"] .nono__eye');
        const crosses = eye ? getComputedStyle(eye, '::before').animationName : null;
        return `${turning} / ${crosses}`;
      });
    const moving = await openNonoStage(browser, BASE, 'light');
    const running = await readNono(moving);
    await moving.close();
    const still = await openNonoStage(browser, BASE, 'light', { reducedMotion: true });
    const stopped = await readNono(still);
    await still.close();
    console.log(`  Nono: turning "${running}" while it streams and fails, "${stopped}" with motion reduced`);
    if (!running.startsWith('nono-twist')) failures.push('nono: the twist does not run while a reply streams');
    if (!running.endsWith('nono-oops-breathe')) failures.push('nono: the crosses do not breathe after a failed reply');
    if (stopped !== 'none / none') failures.push('nono: the twist still runs when motion is reduced');
  }
  await nonoMotion();

  /* Settings → Motion → Full is the person's own answer, and it wins over the
     system's: with the system asking for less motion the face still moves. The
     turn travels — one breath of 460 ms, the length app.css hands .nono back —
     and the twist while a reply streams keeps repeating. The stage paints the
     attributes the stylesheet reads, which is what this measures; the
     component's own read clock is covered by tests/nono.test.mjs. */
  async function nonoFull() {
    const page = await openNonoStage(browser, BASE, 'light', { reducedMotion: true });
    try {
      await page.evaluate(() => { document.documentElement.dataset.motion = 'full'; });
      const turn = await page.evaluate(async () => {
        const face = document.querySelector('[data-nono-state="idle"] .nono');
        const eyes = face.querySelector('.nono__eyes');
        face.dataset.read = '';
        const style = getComputedStyle(eyes);
        const name = style.animationName;
        const length = style.animationDuration;
        const played = eyes.getAnimations().find((one) => one.animationName === 'nono-read')?.playState ?? null;
        /* Sampled once a frame for as long as the turn declares it runs, so the
           window is the gesture's own length and not a number written here. The
           samples say whether the pair travels rather than sitting still. */
        const seen = new Set();
        const declared = (parseFloat(length) || 0) * 1000;
        const started = performance.now();
        while (performance.now() - started <= declared) {
          seen.add(getComputedStyle(eyes).transform);
          await new Promise((done) => requestAnimationFrame(done));
        }
        delete face.dataset.read;
        return {
          name,
          length,
          played,
          travelled: [...seen].filter((one) => one !== 'none' && one !== 'matrix(1, 0, 0, 1, 0, 0)').length,
        };
      });
      const spin = await page.evaluate(() => {
        const layer = document.querySelector('[data-nono-state="thinking"] .nono__layer');
        const style = getComputedStyle(layer);
        return {
          name: style.animationName,
          count: style.animationIterationCount,
          played: layer.getAnimations().find((one) => one.animationName === style.animationName)?.playState ?? null,
        };
      });
      console.log(`  Nono · Full, system reduced: turn "${turn.name}" ${turn.length} (${turn.travelled} positions), spin "${spin.name}" ×${spin.count} (${spin.played})`);
      if (turn.name !== 'nono-read') failures.push('nono · Full: the turn does not run with the system reduced');
      if (turn.length !== '0.46s') failures.push(`nono · Full: the turn is ${turn.length}, not 0.46 s`);
      if (turn.played !== 'running') failures.push('nono · Full: the turn is declared but not running');
      if (turn.travelled < 2) failures.push('nono · Full: the pair does not travel while the file is read');
      if (!spin.name.startsWith('nono-twist')) failures.push('nono · Full: the twist does not run with the system reduced');
      if (spin.count !== 'infinite') failures.push(`nono · Full: the turn repeats ${spin.count}, not forever`);
      if (spin.played !== 'running') failures.push('nono · Full: the turn is declared but not running');
    } finally {
      await page.close();
    }
  }
  await nonoFull();

  /**
   * One loop per region.
   *
   * Several indefinite animations running in the same part of the screen read as
   * a fault rather than as activity — two pulsing things side by side have no
   * hierarchy, and the eye cannot settle on either. Each screen is checked for
   * regions containing more than one looping animation.
   *
   * "Region" is the nearest ancestor that is a card, a panel or the page body, so
   * a spinner inside a list row is judged against that row rather than against
   * everything on the screen.
   */
  async function loopBudget(route, theme) {
    const page = await browser.newPage({ viewport: { width: 1512, height: 1110 } });
    await skipTour(page);
    await page.goto(`${BASE}/#/${route}`, { waitUntil: 'domcontentloaded' });
    await waitForScreen(page, '.main__body');
    if (theme === 'dark') {
      /* Set the theme the way the app does rather than by clicking a control a
         modal may be covering — the setup screen renders one over the whole
         window, and clicking through it timed out. */
      await page.evaluate(() => {
        const raw = JSON.parse(localStorage.getItem('nostroma.prefs.v2') ?? '{}');
        localStorage.setItem('nostroma.prefs.v2', JSON.stringify({ ...raw, theme: 'dark' }));
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForScreen(page, '.main__body');
      await waitForTheme(page, 'dark');
    }
    const out = await page.evaluate(() => {
      /* An element's own animation, and the two a pseudo-element can carry:
         the crosses on Nono's eyes breathe on the eye's pseudos, and a
         selector of elements would never see them. The owner is the element
         either way, so a loop the stylesheet puts on a pseudo still counts
         against the place that pseudo is drawn in. */
      const loops = [];
      for (const el of document.querySelectorAll('*')) {
        for (const pseudo of [null, '::before', '::after']) {
          const cs = getComputedStyle(el, pseudo);
          if (!cs.animationIterationCount.split(',').some((v) => v.trim() === 'infinite')) continue;
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && cs.visibility !== 'hidden') loops.push(el);
        }
      }
      const regions = new Map();
      for (const el of loops) {
        const region =
          el.closest('.ns-card, .ns-drawer, section, aside, table') ?? document.querySelector('.main__body') ?? document.body;
        const label = region.className?.toString().split(' ').slice(0, 2).join('.') || region.tagName.toLowerCase();
        regions.set(label, (regions.get(label) ?? 0) + 1);
      }
      return [...regions.entries()].map(([label, n]) => ({ label, n }));
    });
    await page.close();
    return out;
  }

  for (const theme of ['light', 'dark']) {
    // Every route a reader can reach, not just the ones the reverse checks visit.
  for (const route of ['chat', 'models', 'tuning', 'monitor', 'serving', 'workspace', 'skills', 'settings', 'setup']) {
      const regions = await loopBudget(route, theme);
      const over = regions.filter((r) => r.n > 1);
      for (const r of over) failures.push(`${theme} · ${route}: ${r.n} loops at once in "${r.label}"`);
    }
  }
} catch (err) {
  failures.push(`a step threw before finishing: ${err instanceof Error ? err.message.split('\n')[0] : err}`);
}

await browser.close();

/* The summary has to name what was checked. Saying "every surface reverses
   mid-flight" when the failure was two spinners in one card would send the
   reader looking in the wrong place. */
console.log(
  failures.length
    ? `\nmotion: ${failures.length} failure(s)\n  ${failures.join('\n  ')}`
    : [
        '',
        'motion: every surface reverses mid-flight',
        'motion: one loop per region on every screen, both themes',
        'motion: Motion → Full wins over the system for Nono, and the turn travels',
      ].join('\n'),
);
process.exit(failures.length ? 1 : 0);
