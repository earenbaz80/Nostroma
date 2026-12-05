#!/usr/bin/env node
/**
 * Nono's catalogue: still, except the face under the pointer.
 *
 *   node scripts/nono-gallery.mjs
 *
 * Needs the dev server (`npm run dev`) and a cached Chromium (scripts/browser.mjs).
 * `NOSTROMA_URL` overrides http://localhost:5199. With no server it says so
 * and exits 2; it exits 1 only when the catalogue moved, so it can gate
 * `npm run check`.
 *
 * The catalogue holds all eight faces, and each mood's animation is a loop:
 * seven breathing together would read as a fault (scripts/motion.mjs budgets one
 * loop per region). So every tile is still, only the pointed one plays its
 * mood's animation, and leaving settles it again.
 *
 * A selector is not the behaviour: tests/nono.test.mjs can only assert that the
 * rules exist. This check opens the dialog the way a reader does, reads
 * animationName on every element and pseudo of each tile, and measures the three
 * ways to ask for less motion: the pointer (on and off), the system setting
 * (`prefers-reduced-motion: reduce`), and the app's Motion switch
 * (`data-motion='reduced'`, with the system still allowing motion).
 */
import { chromium } from 'playwright-core';
import { envVar } from '../server/env-compat.mjs';
import { requireChromium } from './browser.mjs';

const BASE = envVar('URL') ?? 'http://localhost:5199';
const VIEWPORT = { width: 1180, height: 1000 };
const TILE = '.nono-settings__expression';
/** The moods whose rule declares a loop. */
const ANIMATED = ['thinking', 'oops'];

const failures = [];
const fail = (message) => failures.push(message);
const short = (error) => (error instanceof Error ? error.message.split('\n')[0] : String(error));

/**
 * Every animation inside each tile, read from the browser's own computed style.
 *
 * Every element is read, not only the two eyes: the rule freezes the whole tile,
 * so an animation somewhere else in it would be exactly the one nobody looked at.
 * The two pseudo-elements are read apart from their element, since `animation`
 * on an element does not reach them — the crosses of a failed reply breathe
 * there. An element or pseudo with no animation, or no box, is not reported.
 */
function readTiles(page) {
  return page.evaluate(() => [...document.querySelectorAll('.nono-settings__expression')].map((tile) => {
    const moving = [];
    for (const element of [tile, ...tile.querySelectorAll('*')]) {
      for (const pseudo of [null, '::before', '::after']) {
        const style = getComputedStyle(element, pseudo);
        const names = style.animationName.split(',').map((name) => name.trim()).filter((name) => name && name !== 'none');
        if (!names.length) continue;
        const box = element.getBoundingClientRect();
        if (box.width === 0 || box.height === 0 || style.visibility === 'hidden') continue;
        const tag = element.tagName.toLowerCase();
        const className = typeof element.className === 'string' ? `.${element.className.trim().split(/\s+/).join('.')}` : '';
        moving.push(`${tag}${className}${pseudo ? ` ${pseudo}` : ''}: ${names.join(', ')}`);
      }
    }
    return { mood: tile.querySelector('.nono')?.dataset.mood ?? '(no mood)', moving };
  }));
}

/** Whether the dev server answers at all: with none, there is nothing to measure. */
async function serverIsUp() {
  try {
    await fetch(BASE, { method: 'HEAD', signal: AbortSignal.timeout(3000) });
    return true;
  } catch { return false; }
}

/** Open the catalogue from chat's settings, the way a reader reaches it. */
async function openCatalogue(page) {
  page.on('pageerror', (error) => fail(`the app threw: ${short(error)}`));
  await page.goto(`${BASE}/#/chat?settings=1`, { waitUntil: 'domcontentloaded' });
  // The opener is found by where it sits, not by its label: the row under
  // `Reading & focus` is the only non-wide control in that fold with a button,
  // and its label is translated in the nine languages.
  const opener = page.locator('#settings-panel-Appearance details:has(.settings-subgroup) .field__control:not(.field__control--wide) button.st-btn');
  await opener.first().waitFor();
  const openers = await opener.count();
  if (openers !== 1) throw new Error(`the Nono settings row has ${openers} openers, not 1`);
  await opener.click();
  await page.waitForSelector(TILE);
}

/** Point at one tile by its mood; null when the catalogue has no such mood. */
async function pointAt(page, mood) {
  const tiles = await readTiles(page);
  const index = tiles.findIndex((tile) => tile.mood === mood);
  if (index === -1) return null;
  await page.locator(TILE).nth(index).hover();
  await page.waitForFunction((mood) => document.querySelector('.nono-settings__expression:hover .nono')?.dataset.mood === mood, mood);
  return { index, tiles: await readTiles(page) };
}

/** Read the whole catalogue and fail when any tile moves; returns the tiles. */
async function expectStill(page, state) {
  const tiles = await readTiles(page);
  if (tiles.length !== 8) fail(`the catalogue holds ${tiles.length} tiles ${state}, not 8`);
  for (const tile of tiles.filter((t) => t.moving.length)) fail(`"${tile.mood}" moves ${state}: ${tile.moving.join('; ')}`);
  return tiles;
}

/**
 * Point at each animated mood and read the whole catalogue with the pointer on
 * it. `state` names what was asked for, and `moved` says whether the pointed
 * tile is the one that may move; the other seven never may.
 */
async function pointMoods(page, moved, state = 'under the pointer') {
  for (const mood of ANIMATED) {
    const pointed = await pointAt(page, mood);
    if (!pointed) {
      fail(`no tile has a ${mood} mood, so nothing answers ${state}`);
      continue;
    }
    const moving = pointed.tiles[pointed.index].moving;
    if (moved && !moving.length) fail(`"${mood}" does not move ${state}`);
    for (const [index, tile] of pointed.tiles.entries()) {
      if ((!moved || index !== pointed.index) && tile.moving.length) {
        fail(`"${tile.mood}" moves ${state}, with "${mood}" pointed at: ${tile.moving.join('; ')}`);
      }
    }
    console.log(`nono gallery: ${state}; "${mood}" pointed — ${moving.length ? moving.join('; ') : 'nothing moves'}`);
    if (!moved) continue;
    // Leaving the tile has to settle it again, and nothing else may start. A
    // stuck hover, or an animation that outlives the pointer, only shows on the
    // way out — the rest state on load would still pass.
    await page.mouse.move(0, 0);
    await expectStill(page, `after the pointer left "${mood}"`);
  }
}

if (!(await serverIsUp())) {
  console.log(`nono gallery: no dev server at ${BASE} — start it with \`npm run dev\` (this is not a catalogue failure, so nothing is reported as one)`);
  process.exit(2);
}

const browser = await chromium.launch({ executablePath: requireChromium(), args: ['--no-sandbox'] });

try {
  const page = await browser.newPage({ viewport: VIEWPORT });
  await openCatalogue(page);
  const tiles = await expectStill(page, 'with no pointer on it');
  if (tiles.length === 8) console.log(`nono gallery: ${tiles.filter((tile) => !tile.moving.length).length}/8 still with no pointer`);

  // The pointer on each animated mood: only that tile may move, and leaving
  // it has to settle it again.
  await pointMoods(page, true);
  await page.close();

  // The app's own Motion switch, with the system still allowing motion: the
  // stillness has to come from `data-motion='reduced'` by itself. Measured only
  // through the OS setting, the switch could stop working unnoticed.
  const switched = await browser.newPage({ viewport: VIEWPORT });
  await openCatalogue(switched);
  await switched.evaluate(() => { document.documentElement.dataset.motion = 'reduced'; });
  await expectStill(switched, "with the app's Motion switch on reduced");
  await pointMoods(switched, false, "with the app's Motion switch on reduced");
  await switched.close();

  // The system setting, with the app's switch following it.
  const reduced = await browser.newPage({ viewport: VIEWPORT, reducedMotion: 'reduce' });
  await openCatalogue(reduced);
  await expectStill(reduced, 'with motion reduced');
  await pointMoods(reduced, false, 'with motion reduced');
  await reduced.close();
} catch (error) {
  fail(`the catalogue could not be opened (${short(error)})`);
}

await browser.close();

if (failures.length) {
  console.log(`nono gallery: ${failures.length} failure(s)`);
  for (const message of failures) console.log(`  ${message}`);
  process.exit(1);
}
console.log('nono gallery: every tile is still, the pointed one moves alone, and neither lesser motion moves anything');
