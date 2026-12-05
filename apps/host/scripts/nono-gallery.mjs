#!/usr/bin/env node
/**
 * Nono's catalogue, still unless it is pointed at.
 *
 *   node scripts/nono-gallery.mjs
 *
 * Requires the dev server and a cached Chromium (scripts/browser.mjs), like the
 * other runtime gates. `URL` overrides http://localhost:5199.
 *
 * The catalogue in Settings holds eight faces at once, and each mood's animation
 * is a loop: seven of them breathing together would read as a fault rather than as
 * a page (scripts/motion.mjs budgets one loop per region). So every tile is
 * still, and the one under the pointer plays the animation its mood declares.
 *
 * A selector is not the behaviour. tests/nono.test.mjs can only assert that the
 * rule exists, and that rule was written twice with a selector the cascade beat
 * and once without the attribute it needed. This check opens the dialog the way a
 * reader does, reads animationName on every element and pseudo-element in each of
 * the eight tiles, and fails when anything moves with no pointer on it — and
 * when the pointed tile does not move.
 *
 * Motion reduced is the second pass: the gate further up in nono.css stops every
 * loop, so the same tiles are opened with `prefers-reduced-motion: reduce` and
 * pointed at, and nothing may move there either — the pointer is not what stops
 * it. A gate that lost the cascade would keep breathing with the system's setting
 * on, and no screenshot of a still face would show it.
 *
 * Exits non-zero when anything fails, so it can gate a release (`npm run
 * nono:gallery`, and `npm run check` after contrast).
 */
import { chromium } from 'playwright-core';
import { envVar } from '../server/env-compat.mjs';
import { requireChromium } from './browser.mjs';

const BASE = envVar('URL') ?? 'http://localhost:5199';
const TILE = '.nono-settings__expression';
/** The moods whose rule declares a loop; the pointed tile is chosen by one. */
const ANIMATED = ['thinking', 'oops'];

const failures = [];
const fail = (message) => failures.push(message);
const short = (error) => (error instanceof Error ? error.message.split('\n')[0] : String(error));

/**
 * Every animation inside each tile, read from the browser's own computed style.
 *
 * Every element is read, not only the two eyes: the rule freezes the whole tile,
 * so an animation somewhere else in it would be exactly the one nobody looked at.
 * The two pseudo-elements are read apart from their element, since `animation` on
 * an element does not reach them — the crosses of a failed reply breathe there.
 * An element or pseudo that carries no animation, or no box, is not reported.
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

const executablePath = requireChromium();
const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });

/** Open the catalogue from the chat's settings panel, the way a reader reaches it. */
async function openCatalogue(page) {
  page.on('pageerror', (error) => fail(`the app threw: ${short(error)}`));
  await page.goto(`${BASE}/#/chat?settings=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1400);
  await page.getByRole('button', { name: 'Configure Nono' }).click();
  await page.waitForSelector(TILE, { timeout: 20000 });
  await page.waitForTimeout(300);
}

/** Point at one tile by its mood, and read every tile again once the pointer rests. */
async function pointAt(page, tiles, mood) {
  const index = tiles.findIndex((tile) => tile.mood === mood);
  if (index === -1) return null;
  await page.locator(TILE).nth(index).hover();
  await page.waitForTimeout(700);
  return { index, tiles: await readTiles(page) };
}

try {
  const page = await browser.newPage({ viewport: { width: 1180, height: 1000 } });
  await openCatalogue(page);
  const tiles = await readTiles(page);
  if (tiles.length !== 8) fail(`the catalogue holds ${tiles.length} tiles, not 8 — every expression must be listed`);

  // No pointer has been on a tile yet: nothing may move anywhere in the panel.
  for (const tile of tiles.filter((t) => t.moving.length)) {
    fail(`"${tile.mood}" moves with no pointer on it: ${tile.moving.join('; ')}`);
  }
  const still = tiles.filter((t) => !t.moving.length).length;

  // Point at each tile whose mood declares a loop, one at a time, and only that
  // one may move. The crosses breathe on the eye's pseudos, so a mood whose
  // animation lives there is pointed too rather than only read.
  for (const mood of ANIMATED) {
    const pointed = await pointAt(page, tiles, mood);
    if (!pointed) {
      fail(`no tile has a ${mood} mood, so the pointed one cannot be measured`);
      continue;
    }
    const moving = pointed.tiles[pointed.index].moving;
    if (!moving.length) fail(`"${mood}" does not move under the pointer`);
    for (const [index, tile] of pointed.tiles.entries()) {
      if (index === pointed.index) continue;
      if (tile.moving.length) fail(`"${tile.mood}" moves while "${mood}" is pointed at: ${tile.moving.join('; ')}`);
    }
    console.log(`nono gallery: ${still}/8 still with no pointer; "${mood}" pointed — ${moving.join('; ') || 'nothing moves'}`);
  }
  await page.close();

  // Motion reduced: the gate further up in nono.css stops every loop, so a
  // pointed tile may not move either — the pointer is not what stops it.
  const reduced = await browser.newPage({ viewport: { width: 1180, height: 1000 }, reducedMotion: 'reduce' });
  await openCatalogue(reduced);
  const quiet = await readTiles(reduced);
  if (quiet.length !== 8) fail(`the catalogue holds ${quiet.length} tiles with motion reduced, not 8`);
  for (const tile of quiet.filter((t) => t.moving.length)) {
    fail(`"${tile.mood}" moves with motion reduced: ${tile.moving.join('; ')}`);
  }
  for (const mood of ANIMATED) {
    const pointed = await pointAt(reduced, quiet, mood);
    if (!pointed) {
      fail(`no tile has a ${mood} mood, so the reduced one cannot be pointed at`);
      continue;
    }
    for (const tile of pointed.tiles.filter((t) => t.moving.length)) {
      fail(`"${tile.mood}" moves with motion reduced and "${mood}" pointed at: ${tile.moving.join('; ')}`);
    }
    console.log(`nono gallery: motion reduced; "${mood}" pointed — ${pointed.tiles[pointed.index].moving.join('; ') || 'nothing moves'}`);
  }
  await reduced.close();
} catch (error) {
  fail(`the catalogue could not be opened at ${BASE} — is the dev server running? (${short(error)})`);
}

await browser.close();

if (failures.length) {
  console.log(`nono gallery: ${failures.length} failure(s)`);
  for (const message of failures) console.log(`  ${message}`);
  process.exit(1);
}
console.log('nono gallery: every tile is still, the pointed one moves alone, and motion reduced moves nothing');
