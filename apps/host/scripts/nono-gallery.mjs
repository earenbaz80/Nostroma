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
 * The catalogue holds every face and moment, and a mood's animation is a loop:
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
 *
 * A finger cannot hover, so the fourth way is the tap: a touch screen (told to
 * the browser, since no mouse page reaches that gate) keeps every tile still,
 * and one tap asks its tile for a single breath that ends by itself — the
 * timer in NonoSettings.tsx, not the pointer. The breath's length is the one
 * the page reports for the pointed tile's own loop, so a slower animation is
 * waited for instead of passing against a number written here, and it has to
 * be exactly one: a look longer than a loop, a second look starting after
 * the breath, or an animation left running once the loop ends, each fails
 * this pass. Without it that look could stop working, and every other pass
 * would still be green.
 */
import { chromium } from 'playwright-core';
import { envVar } from '../server/env-compat.mjs';
import { requireChromium } from './browser.mjs';

const BASE = envVar('URL') ?? 'http://localhost:5199';
const VIEWPORT = { width: 1180, height: 1000 };
/** The fourteen tiles the catalogue draws: nine moods, the offer and four moments. */
const TILES = 14;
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

/**
 * A posing expression arrives at its gesture. Happy only changes into its
 * squint, so the pointer on the tile starts the pair in the resting pose and
 * settles it with the transition the live face runs (NonoSettings.tsx). The
 * change is a transition, not an animation: a loop counter would report every
 * tile as still and pass against nothing, so the eye's own scale is read frame
 * by frame.
 */
async function arrives(page) {
  const tile = page.locator('.nono-settings__expression:has(.nono[data-mood="happy"])');
  const happies = await tile.count();
  if (happies !== 1) {
    fail(`the catalogue holds ${happies} happy tiles, not 1`);
    return;
  }
  const rest = await tile.evaluate((figure) => figure.querySelector('.nono')?.dataset.mood ?? '(no mood)');
  await tile.hover();
  const arrival = await tile.evaluate(async (figure) => {
    const eye = figure.querySelector('.nono__eye');
    const seen = new Set();
    const started = performance.now();
    while (performance.now() - started < 500) {
      seen.add(getComputedStyle(eye).scale);
      await new Promise((done) => setTimeout(done, 16));
    }
    return { frames: [...seen], scale: getComputedStyle(eye).scale };
  });
  const posed = await tile.evaluate((figure) => getComputedStyle(figure.querySelector('.nono__eye')).scale);
  if (rest !== 'happy') fail(`the happy tile rests in "${rest}", not in its own pose`);
  else if (arrival.scale !== '1 0.62') fail(`the happy tile settles in "${arrival.scale}", not its squint`);
  else if (arrival.frames.length < 2) fail(`the happy tile jumps to its squint (${arrival.frames.join(', ')}) instead of arriving`);
  else if (posed !== '1 0.62') fail(`the happy tile leaves its squint after the pointer arrived (${posed})`);
  else console.log(`nono gallery: an expression arrives; "happy" settles through ${arrival.frames.length} poses (${arrival.frames.join(' → ')})`);
  await expectStill(page, 'after an expression arrived');
}

/**
 * With less motion the change is a single frame, so an expression is only its
 * pose: `state` names what was asked for. A tile that still travelled there
 * would show two scales, and an assertion that only waits for the pose would
 * pass it.
 */
async function expectPoseOnly(page, state) {
  const tile = page.locator('.nono-settings__expression:has(.nono[data-mood="happy"])');
  if (!(await tile.count())) {
    fail(`no tile has a happy mood, so its pose cannot be measured ${state}`);
    return;
  }
  await tile.hover();
  await page.waitForFunction(() => document.querySelector('.nono-settings__expression:has(.nono[data-mood="happy"]) .nono')?.dataset.mood === 'happy');
  const seen = await tile.evaluate(async (figure) => {
    const eye = figure.querySelector('.nono__eye');
    const frames = new Set();
    const started = performance.now();
    while (performance.now() - started < 300) {
      frames.add(getComputedStyle(eye).scale);
      await new Promise((done) => setTimeout(done, 16));
    }
    return [...frames];
  });
  await page.mouse.move(0, 0);
  if (seen.length !== 1 || seen[0] !== '1 0.62') fail(`the happy tile shows ${seen.join(' → ')} ${state}, not only its squint`);
  else console.log(`nono gallery: ${state}; an expression is only its pose`);
}

/** Read the whole catalogue and fail when any tile moves; returns the tiles. */
async function expectStill(page, state) {
  const tiles = await readTiles(page);
  /* Seven moods, the offer, and the three moments Nono makes on its own. */
  if (tiles.length !== TILES) fail(`the catalogue holds ${tiles.length} tiles ${state}, not ${TILES}`);
  for (const tile of tiles.filter((t) => t.moving.length)) fail(`"${tile.mood}" moves ${state}: ${tile.moving.join('; ')}`);
  return tiles;
}

/**
 * The two marks the catalogue draws beside its faces: the offer's bulb and the
 * waiting face's question, the corner's own two (markFor in Nono.tsx). A
 * selector can only assert that the rule exists (tests/nono.test.mjs), so the
 * shapes are read computed here, in the pass that reads every animation: the
 * glass has to come out as a ring, the screw as a trapezoid, the question as
 * the type, and both have to be drawn inside their own tile and declare no
 * animation at all — a mark is a sign, never a gesture, so the catalogue is as
 * still with the two as without them. The ten other tiles draw nothing, which
 * is what a mark on every face would be told wrongly.
 */
async function expectMarks(page, state) {
  const marks = await page.evaluate(() => [...document.querySelectorAll('.nono-settings__expression')].map((tile) => {
    const nono = tile.querySelector('.nono');
    const mark = tile.querySelector('.nono__mark');
    const name = tile.dataset.expression ?? 'the offer';
    if (!nono || !mark) return { name, key: null, drawn: false };
    const style = getComputedStyle(mark);
    const glass = getComputedStyle(mark, '::before');
    const base = getComputedStyle(mark, '::after');
    const box = mark.getBoundingClientRect();
    const frame = tile.getBoundingClientRect();
    return {
      name,
      key: nono.dataset.mark ?? null,
      /* A hidden element has an empty box, and a pseudo-element that was never
         named has no content: neither of them is drawn. */
      drawn: style.display !== 'none' && box.width > 0 && box.height > 0,
      glass: glass.content !== 'none' && /radial-gradient/.test(glass.maskImage),
      base: base.content !== 'none' && /polygon/.test(base.clipPath),
      question: glass.content.replace(/"/g, ''),
      animation: style.animationName,
      inside: box.left >= frame.left && box.right <= frame.right + 0.5
        && box.top >= frame.top && box.bottom <= frame.bottom + 0.5,
      size: `${Math.round(box.width)}x${Math.round(box.height)}`,
    };
  }));
  const drawn = marks.filter((mark) => mark.drawn);
  const say = drawn.find((mark) => mark.key === 'say');
  const ask = drawn.find((mark) => mark.key === 'ask');
  const where = drawn.map((mark) => mark.name).join(', ') || 'none';
  if (marks.length !== TILES) fail(`the catalogue holds ${marks.length} tiles ${state}, not ${TILES}`);
  else if (drawn.length !== 2) fail(`${drawn.length} faces draw a mark ${state}, not the offer and the one that waits (${where})`);
  else if (!say || say.name !== 'the offer') fail(`the bulb is on "${where}" ${state}, not on the offer`);
  else if (!ask || ask.name !== 'waiting') fail(`the question is on "${where}" ${state}, not on the face that waits`);
  else if (!say.glass || !say.base) fail(`the offer's mark is drawn as no bulb ${state} (glass ${say.glass}, base ${say.base})`);
  else if (ask.question !== '?') fail(`the waiting mark reads "${ask.question}" ${state}, not the question the type sets`);
  else if (!say.inside || !ask.inside) fail(`a mark is drawn outside its tile ${state} (the offer's ${say.size}, the waiting face's ${ask.size})`);
  else if (say.animation !== 'none' || ask.animation !== 'none') {
    fail(`a mark animates ${state} (the offer's ${say.animation}, the waiting face's ${ask.animation}), so the catalogue moves with it`);
  } else console.log(`nono gallery: ${state}; the offer's bulb (${say.size}) and the waiting face's question (${ask.size}) are drawn in their tiles, still`);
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
  if (tiles.length === TILES) console.log(`nono gallery: ${tiles.filter((tile) => !tile.moving.length).length}/${TILES} still with no pointer`);
  await expectMarks(page, 'with no pointer on it');

  // The pointer on each animated mood: only that tile may move, and leaving
  // it has to settle it again.
  await pointMoods(page, true);

  // A posing expression arrives: Happy only changes into its squint, so the
  // pointer starts the pair in the resting pose and settles it — the change the
  // live face runs, and the pose stays once it has arrived.
  await arrives(page);

  // A wink in the catalogue is a moment, not a state: pointing at the tile
  // shuts one eye once and opens it again, and leaving it leaves nothing shut
  // for good — the face a tile shows at rest must be one Nono holds.
  {
    const tile = page.locator('.nono-settings__expression:has(.nono[data-wink])');
    const winks = await tile.count();
    if (winks !== 1) fail(`the catalogue holds ${winks} wink tiles, not 1`);
    else {
      const rest = await tile.evaluate((figure) => getComputedStyle(figure.querySelector('.nono__eye:last-child')).scale);
      await tile.hover();
      // Half a wink in: the first frame opens the eye, so the closed one is
      // read where the keyframes keep it, not at the moment it starts.
      await page.waitForTimeout(150);
      const played = await tile.evaluate((figure) => {
        const style = getComputedStyle(figure.querySelector('.nono__eye:last-child'));
        return { name: style.animationName, count: style.animationIterationCount, shut: style.scale };
      });
      const ended = await tile.evaluate(async (figure) => {
        const eye = figure.querySelector('.nono__eye:last-child');
        const running = eye.getAnimations().filter((one) => one.animationName === 'nono-wink');
        await Promise.race([Promise.all(running.map((one) => one.finished)), new Promise((done) => setTimeout(done, 2000))]);
        return getComputedStyle(eye).scale;
      });
      await page.mouse.move(0, 0);
      await expectStill(page, 'after a wink on the catalogue tile');
      if (played.name !== 'nono-wink') fail(`pointing at the wink tile plays ${played.name}, not nono-wink`);
      else if (played.count !== '1') fail(`the wink tile plays ${played.count} winks, not one`);
      else if (played.shut === rest) fail(`the wink tile does not shut an eye while pointed at (${played.shut})`);
      else if (ended !== rest) fail(`the wink tile leaves an eye shut after its wink (${ended}, at rest ${rest})`);
      else console.log(`nono gallery: a wink; the tile shuts one eye once (${played.shut}) and rests open (${ended})`);
    }
  }
  // Reading is a moment in the catalogue too: pointing at the tile reads
  // down its lines once and then stays still, and leaving it leaves nothing.
  {
    const tile = page.locator('.nono-settings__expression:has(.nono[data-read])');
    const readings = await tile.count();
    if (readings !== 1) fail(`the catalogue holds ${readings} read tiles, not 1`);
    else {
      const rest = await tile.evaluate((figure) => getComputedStyle(figure.querySelector('.nono__eyes')).animationName);
      await tile.hover();
      // A quarter of the read in: the first frame is the rest pose, so the
      // movement is read where the keyframes keep it.
      await page.waitForTimeout(120);
      const played = await tile.evaluate((figure) => {
        const style = getComputedStyle(figure.querySelector('.nono__eyes'));
        return { name: style.animationName, count: style.animationIterationCount, moving: style.transform };
      });
      const ended = await tile.evaluate(async (figure) => {
        const eyes = figure.querySelector('.nono__eyes');
        const running = eyes.getAnimations().filter((one) => one.animationName === 'nono-read');
        await Promise.race([Promise.all(running.map((one) => one.finished)), new Promise((done) => setTimeout(done, 3000))]);
        return getComputedStyle(eyes).transform;
      });
      await page.mouse.move(0, 0);
      await expectStill(page, 'after a read on the catalogue tile');
      if (rest !== 'none') fail(`the resting read tile declares ${rest}, so it reads with nobody looking`);
      else if (played.name !== 'nono-read') fail(`pointing at the read tile plays ${played.name}, not nono-read`);
      else if (played.count !== '1') fail(`the read tile plays its gesture ${played.count} times, not once`);
      else if (played.moving === 'none') fail(`the read tile does not move while pointed at (${played.moving})`);
      else if (ended !== 'none') fail(`the read tile is left moving after its read (${ended})`);
      else console.log(`nono gallery: a read; the tile looks down once (${played.moving}) and is still after (${ended})`);
    }
  }
  await page.close();

  // A file is read: the pair looks down its lines once, and once only — the
  // gesture says a file was opened, not that the app is working — so it ends by
  // itself and leaves the face still. The chat's own face is used, because the
  // catalogue freezes every tile it shows.
  const reading = await browser.newPage({ viewport: VIEWPORT });
  try {
    await reading.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
    await reading.waitForSelector('.nono__eyes');
    const read = await reading.evaluate(async () => {
      const nono = document.querySelector('.nono');
      if (!nono) return null;
      const eyes = nono.querySelector('.nono__eyes');
      nono.dataset.read = '';
      const style = getComputedStyle(eyes);
      const name = style.animationName, count = style.animationIterationCount;
      await new Promise((done) => setTimeout(done, 150));
      const moving = getComputedStyle(eyes).transform;
      const ended = await Promise.race([
        Promise.all(eyes.getAnimations().filter((one) => one.animationName === 'nono-read').map((one) => one.finished)).then(() => true),
        new Promise((done) => setTimeout(() => done(false), 3000)),
      ]);
      const still = getComputedStyle(eyes).transform;
      nono.removeAttribute('data-read');
      return { name, count, moving, ended, still };
    });
    if (!read) fail('the chat has no face, so the read gesture cannot be measured');
    else if (read.name !== 'nono-read') fail(`reading a file does not play nono-read, but ${read.name}`);
    else if (read.count !== '1') fail(`reading a file plays its gesture ${read.count} times, not once`);
    else if (!read.ended) fail('reading a file never ends its gesture, so it would be a loop');
    else if (read.still !== 'none') fail(`the pair is left moving after a file was read (${read.still})`);
    else console.log(`nono gallery: a file read; the pair looks down once (${read.moving}) and is still after (${read.still})`);
  } finally {
    await reading.close();
  }

  // The app's own Motion switch, with the system still allowing motion: the
  // stillness has to come from `data-motion='reduced'` by itself. Measured only
  // through the OS setting, the switch could stop working unnoticed.
  const switched = await browser.newPage({ viewport: VIEWPORT });
  await openCatalogue(switched);
  await switched.evaluate(() => { document.documentElement.dataset.motion = 'reduced'; });
  await expectStill(switched, "with the app's Motion switch on reduced");
  await pointMoods(switched, false, "with the app's Motion switch on reduced");
  // The read is a moment, and the Motion switch is what silences it: with the
  // pointer on the tile the app still declares no animation.
  {
    const tile = switched.locator('.nono-settings__expression:has(.nono[data-read])');
    await tile.hover();
    const read = await tile.evaluate((figure) => getComputedStyle(figure.querySelector('.nono__eyes')).animationName);
    await switched.mouse.move(0, 0);
    if (read !== 'none') fail(`the read still moves with the app's Motion switch on reduced (${read})`);
    else console.log("nono gallery: with the app's Motion switch on reduced; the read tile is still");
  }
  await expectPoseOnly(switched, "with the app's Motion switch on reduced");
  await switched.close();

  // The system setting, with the app's switch following it.
  const reduced = await browser.newPage({ viewport: VIEWPORT, reducedMotion: 'reduce' });
  await openCatalogue(reduced);
  await expectStill(reduced, 'with motion reduced');
  await pointMoods(reduced, false, 'with motion reduced');
  await expectPoseOnly(reduced, 'with motion reduced');
  await reduced.close();

  // A tap on a touch screen: no pointer can rest on a tile there, so the tap
  // asks it for one breath and the timer takes it back. The browser is told
  // it is a finger, which no mouse page can be.
  const touch = await browser.newPage({ viewport: VIEWPORT, hasTouch: true });
  const cdp = await touch.context().newCDPSession(touch);
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'hover', value: 'none' }, { name: 'pointer', value: 'coarse' }] });
  await openCatalogue(touch);
  await expectStill(touch, 'on a touch screen');
  /* Both animated moods are tapped: `thinking` breathes on the eyes and their
     rings, and `oops` on the two pairs of crosses, which are pseudo-elements —
     the tap on those was never measured. */
  const tapped = await readTiles(touch);
  for (const mood of ANIMATED) {
    const index = tapped.findIndex((tile) => tile.mood === mood);
    if (index === -1) {
      fail(`no tile has a ${mood} mood, so nothing can be tapped`);
      continue;
    }
    await touch.locator(TILE).nth(index).tap();
    await touch.waitForFunction((at) => document.querySelectorAll('.nono-settings__expression')[at]?.hasAttribute('data-look'), index, { timeout: 5000 }).catch(() => {});
    const looked = await readTiles(touch);
    const moving = looked[index].moving;
    if (!moving.length) fail(`a tap does not make "${mood}" look once`);
    for (const [at, other] of looked.entries()) {
      if (at !== index && other.moving.length) fail(`"${other.mood}" moves after a tap on "${mood}": ${other.moving.join('; ')}`);
    }
    console.log(`nono gallery: touch; "${mood}" tapped — ${moving.length ? moving.join('; ') : 'nothing moves'}`);
    /* One breath, not a loop: the timer takes the look back (NonoSettings.tsx,
       LOOK_MS). The loop the page declares is read here and the look is timed
       against it, so a slower animation fails this line instead of passing
       against a number written in this file; the wait's own bound comes from
       that loop too, never from a constant. */
    const slowest = await touch.evaluate((at) => {
      const tile = document.querySelectorAll('.nono-settings__expression')[at];
      let longest = 0;
      /* `oops` breathes on the two pairs of crosses, which are pseudo-elements:
         a measurement that reads only the elements finds no loop there. */
      for (const element of tile?.querySelectorAll('*') ?? []) {
        for (const pseudo of [null, '::before', '::after']) {
          for (const value of getComputedStyle(element, pseudo).animationDuration.split(',')) {
            const seconds = parseFloat(value);
            if (Number.isFinite(seconds)) longest = Math.max(longest, seconds * 1000);
          }
        }
      }
      return longest;
    }, index);
    if (!(slowest > 0)) fail(`"${mood}" declares no animation, so its tap has no loop to time against`);
    const asked = Date.now();
    const ended = await touch.waitForFunction((at) => !document.querySelectorAll('.nono-settings__expression')[at]?.hasAttribute('data-look'), index, { timeout: Math.max(6000, Math.ceil(slowest) * 3) }).then(() => true, () => false);
    const lasted = Date.now() - asked;
    if (!ended) fail(`"${mood}" keeps looking after the tap's breath should have ended`);
    else if (lasted + 100 < slowest) fail(`the tap's look lasts ${lasted} ms, shorter than the ${Math.ceil(slowest)} ms its animation declares, so the breath cuts the loop`);
    else if (lasted > slowest * 1.6) fail(`the tap's look lasts ${lasted} ms, longer than the ${Math.ceil(slowest)} ms one loop its animation declares, so it breathes more than once`);
    else {
      /* One breath and not a second: a re-armed look would put `data-look` back
         after the timer took it, so nothing may ask for it again, and after a
         full loop the tile has to be still (an animation that kept running
         once the loop ended would move there). */
      const again = await touch.waitForFunction((at) => document.querySelectorAll('.nono-settings__expression')[at]?.hasAttribute('data-look'), index, { timeout: Math.ceil(slowest) + 1000 }).then(() => true, () => false);
      if (again) fail(`"${mood}" starts a second breath after the one a tap asks for`);
      else await expectStill(touch, `after the tap's one breath on "${mood}" and a full loop`);
    }
    /* A second tap while the breath runs re-arms it: `lookOnce` clears the
       timer and starts one wait again (NonoSettings.tsx), so the look has to last
       one full loop from the second tap, not end with the first one. */
    await touch.locator(TILE).nth(index).tap();
    await touch.waitForFunction((at) => document.querySelectorAll('.nono-settings__expression')[at]?.hasAttribute('data-look'), index, { timeout: 5000 }).catch(() => {});
    await touch.waitForTimeout(Math.max(400, Math.ceil(slowest) / 2));
    await touch.locator(TILE).nth(index).tap();
    const stillLooking = await touch.evaluate((at) => document.querySelectorAll('.nono-settings__expression')[at]?.hasAttribute('data-look'), index);
    if (!stillLooking) fail(`a second tap on "${mood}" while its breath runs does not re-arm it`);
    const reasked = Date.now();
    const reended = await touch.waitForFunction((at) => !document.querySelectorAll('.nono-settings__expression')[at]?.hasAttribute('data-look'), index, { timeout: Math.max(6000, Math.ceil(slowest) * 3) }).then(() => true, () => false);
    const relasted = Date.now() - reasked;
    if (!reended) fail(`"${mood}" keeps looking after the second tap's breath should have ended`);
    else if (relasted + 100 < slowest) fail(`the second tap's look lasts ${relasted} ms, shorter than the ${Math.ceil(slowest)} ms its animation declares, so the first breath cut it instead of re-arming`);
    else if (relasted > slowest * 1.6) fail(`the second tap's look lasts ${relasted} ms, longer than the ${Math.ceil(slowest)} ms one loop its animation declares, so it breathes more than once`);
    else {
      console.log(`nono gallery: touch; a second tap on "${mood}" re-arms its breath — looking for ${relasted} ms of a ${Math.ceil(slowest)} ms loop`);
      await expectStill(touch, `after the second tap's re-armed breath on "${mood}"`);
    }
  }
  /* The rim is a gauge now, not a pulse: it fills with how far the reply has
     come (`--nono-progress`, written by the component), so a quarter of the
     answer is a quarter of the ring and three quarters are three quarters. */
  const ring = await touch.evaluate(() => {
    const tile = [...document.querySelectorAll('.nono-settings__expression')].find((one) => one.querySelector('.nono')?.dataset.mood === 'thinking');
    if (!tile) return null;
    const read = () => {
      const style = getComputedStyle(tile.querySelector('.nono__eyes'), '::after');
      const arc = style.maskImage.match(/rgb\(0, 0, 0\) ([\d.]+)deg/);
      return { arc: arc ? Number(arc[1]) : null, hairline: /calc\(100% - [\d.]+px\)/.test(style.maskImage), animation: style.animationName };
    };
    tile.style.setProperty('--nono-progress', '0.25');
    const quarter = read();
    tile.style.setProperty('--nono-progress', '0.75');
    const three = read();
    tile.style.removeProperty('--nono-progress');
    return { quarter, three };
  });
  if (!ring) fail('no tile has a thinking mood, so the ring cannot be measured');
  else if (!(ring.quarter.arc > 80 && ring.quarter.arc < 100)) fail(`a quarter of the reply paints ${ring.quarter.arc}deg of ring, not a quarter turn`);
  else if (!(ring.three.arc > 260 && ring.three.arc < 280)) fail(`three quarters of the reply paint ${ring.three.arc}deg of ring, not three quarters`);
  else if (ring.quarter.animation !== 'none' || ring.three.animation !== 'none') fail(`the ring loops on its own (${ring.quarter.animation}) instead of filling with the reply`);
  else if (!ring.quarter.hairline) fail('the ring keeps no hairline, so it paints a pie instead of a rim');
  else console.log(`nono gallery: touch; the ring fills with the reply — ${ring.quarter.arc}deg at a quarter and ${ring.three.arc}deg at three, and it does not loop`);
  // A tap asks for the same wink on a touch screen: a finger has no pointer to
  // hover with, so the moment has to come from the tap.
  {
    const tile = touch.locator('.nono-settings__expression:has(.nono[data-wink])');
    const at = await touch.evaluate(() => [...document.querySelectorAll('.nono-settings__expression')].findIndex((figure) => figure.querySelector('.nono[data-wink]')));
    await tile.tap();
    await touch.waitForTimeout(150);
    const tapped = await tile.evaluate((figure) => {
      const style = getComputedStyle(figure.querySelector('.nono__eye:last-child'));
      return { look: figure.hasAttribute('data-look'), name: style.animationName, count: style.animationIterationCount, shut: style.scale };
    });
    if (!tapped.look) fail('a tap on the wink tile does not ask it for the moment');
    else if (tapped.name !== 'nono-wink') fail(`a tap on the wink tile plays ${tapped.name}, not nono-wink`);
    else if (tapped.count !== '1') fail(`a tap on the wink tile plays ${tapped.count} winks, not one`);
    else if (tapped.shut === '1') fail(`a tap on the wink tile does not shut an eye (${tapped.shut})`);
    else {
      console.log(`nono gallery: touch; a tap on the wink tile plays one wink (${tapped.shut})`);
      // The tap leaves the tile hovered, so the declaration still names the wink
      // after it ends: what is measured is the animation itself, which has to
      // finish and leave the eye where the resting tile draws it.
      const ended = await tile.evaluate(async (figure) => {
        const eye = figure.querySelector('.nono__eye:last-child');
        const running = eye.getAnimations().filter((one) => one.animationName === 'nono-wink');
        await Promise.race([Promise.all(running.map((one) => one.finished)), new Promise((done) => setTimeout(done, 2000))]);
        return { scale: getComputedStyle(eye).scale, play: running.map((one) => one.playState).join(',') };
      });
      if (ended.scale !== '1') fail(`a tap on the wink tile leaves an eye shut (${ended.scale})`);
      else if (/running/.test(ended.play)) fail(`a tap on the wink tile keeps the wink running (${ended.play})`);
      else console.log(`nono gallery: touch; the wink a tap asks for ends by itself (${ended.play || 'finished'}), and the eye rests open (${ended.scale})`);
    }
  }
  // A tap asks for the read the same way: a finger has no pointer to hover
  // with, so the glance has to come from the tap and end by itself.
  {
    const tile = touch.locator('.nono-settings__expression:has(.nono[data-read])');
    await tile.tap();
    await touch.waitForTimeout(150);
    const tapped = await tile.evaluate((figure) => {
      const style = getComputedStyle(figure.querySelector('.nono__eyes'));
      return { look: figure.hasAttribute('data-look'), name: style.animationName, count: style.animationIterationCount, moving: style.transform };
    });
    if (!tapped.look) fail('a tap on the read tile does not ask it for the moment');
    else if (tapped.name !== 'nono-read') fail(`a tap on the read tile plays ${tapped.name}, not nono-read`);
    else if (tapped.count !== '1') fail(`a tap on the read tile plays its gesture ${tapped.count} times, not once`);
    else {
      const ended = await tile.evaluate(async (figure) => {
        const eyes = figure.querySelector('.nono__eyes');
        const running = eyes.getAnimations().filter((one) => one.animationName === 'nono-read');
        await Promise.race([Promise.all(running.map((one) => one.finished)), new Promise((done) => setTimeout(done, 3000))]);
        return { still: getComputedStyle(eyes).transform, play: running.map((one) => one.playState).join(',') };
      });
      if (ended.still !== 'none') fail(`a tap on the read tile leaves it moving (${ended.still})`);
      else if (/running/.test(ended.play)) fail(`a tap on the read tile keeps its gesture running (${ended.play})`);
      else console.log(`nono gallery: touch; a tap on the read tile reads once (${tapped.moving}) and ends by itself`);
    }
  }
  await touch.close();
} catch (error) {
  fail(`the catalogue could not be opened (${short(error)})`);
}

await browser.close();

if (failures.length) {
  console.log(`nono gallery: ${failures.length} failure(s)`);
  for (const message of failures) console.log(`  ${message}`);
  process.exit(1);
}
console.log("nono gallery: every tile is still, the pointed one moves alone, a tap looks once, and neither lesser motion moves anything");
