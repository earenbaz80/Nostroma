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
import { installColour } from './colour.mjs';
import { waitForAnimationTime, watchProgress } from './waits.mjs';
import { longestDeclared, requireDeclaration } from './declarations.mjs';

const BASE = envVar('URL') ?? 'http://localhost:5199';
const VIEWPORT = { width: 1180, height: 1000 };
/** The eighteen tiles the catalogue draws: nine moods, the offer and eight moments. */
const TILES = 18;
const TILE = '.nono-settings__expression';
/** The moods whose rule declares a loop. */
const ANIMATED = ['thinking', 'oops'];

const failures = [];
const fail = (message) => failures.push(message);
/**
 * The floors a real run gives, so a run that finds nothing cannot pass: the
 * catalogue is read with its eighteen tiles, every animated mood is tapped
 * three times (once, again while its breath runs, and once more to time it),
 * and the wink and read tiles are tapped once each.
 */
const FLOOR = { tiles: TILES, taps: ANIMATED.length * 3 + 2, declarations: 7 };
let tilesRead = 0;
let taps = 0;
const short = (error) => (error instanceof Error ? error.message.split('\n')[0] : String(error));
/** Whether two scale declarations name the same pose: `1` and `1 1` do, and a
 *  keyframe's `1 .1` does not. */
const samePose = (one, other) => {
  const parts = (value) => String(value).trim().split(/\s+/).map(Number);
  const [ax = 1, ay = ax] = parts(one);
  const [bx = 1, by = bx] = parts(other);
  return ax === bx && ay === by;
};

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

/** Whether a server answers at all: with none, there is nothing to measure. */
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
  const opener = page.locator('#settings-panel-Appearance details:has(.settings-subgroup) .field__control:not(.field__control--wide) button.ns-btn');
  /* The row is waited for as a condition, on Playwright's own ceiling: the
     pages the earlier passes used are closed before this one opens, and the
     catalogue opened in 0.6–0.9 s on the sixth page of this machine. */
  await opener.first().waitFor();
  const openers = await opener.count();
  if (openers !== 1) throw new Error(`the Nono settings row has ${openers} openers, not 1`);
  await opener.click();
  await page.waitForSelector(TILE);
  /* Opening the dialogue leaves the pointer over the row's opener, which sits
     under one of the tiles: a hover there would play that tile's moment before
     the pass that says the whole catalogue is still. */
  await page.mouse.move(0, 0);
  /* The shared colour maths, installed once for the page: the checking arc's
     paint is read with it, the same definition the contrast probe uses. */
  await installColour(page);
  /* The happy tile's arrival is recorded from before any pointer touches it,
     synchronously: inside a mutation observer, every change of the mood is
     read with the eye's pose at that very frame. The change travels if the
     squint is still drawn when the resting mood is set, and a jump draws the
     resting pose there — the eye's own pose says which, with nothing timed. */
  await page.evaluate(() => {
    window.__nonoArrive = [];
    const tile = document.querySelector('.nono-settings__expression[data-expression="happy"]');
    const nono = tile?.querySelector('.nono');
    const eye = tile?.querySelector('.nono__eye');
    if (!nono || !eye) return;
    new MutationObserver(() => {
      window.__nonoArrive.push({ mood: nono.dataset.mood, scale: getComputedStyle(eye).scale });
    }).observe(nono, { attributes: true, attributeFilter: ['data-mood'] });
  });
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
 * Watch a wink from its own first frame, before the pointer or the finger asks
 * for it: the pose the keyframes hold (30% to 70% of the wink) is recorded while
 * the animation runs, so a read that arrives after the 300 ms wink is over still
 * has the evidence. The progress is the one the browser computes for the
 * iteration; a CSS animation's computed duration is "auto", so a duration read
 * here would divide by nothing.
 */
/**
 * Time a tap's look on the page's own clock, from the tap to the moment the
 * timer takes `data-look` back. Timed from before the tap, the check counted
 * Playwright's own dispatch (a 1900 ms loop was reported at 3410 ms on a busy
 * frame), which is not the breath at all; the click's own moment and the
 * attribute's removal are both page events, so their difference is.
 */
function watchLook(locator) {
  return locator.evaluate((figure) => {
    const record = { asked: null, shown: null, ended: null };
    window.__nonoLook = record;
    const ask = () => { if (record.asked === null) record.asked = performance.now(); };
    figure.addEventListener('pointerdown', ask, { capture: true });
    figure.addEventListener('click', ask, { capture: true });
    new MutationObserver(() => {
      if (figure.hasAttribute('data-look')) {
        if (record.shown === null) record.shown = performance.now();
      } else if (record.shown !== null && record.ended === null) {
        record.ended = performance.now();
      }
    }).observe(figure, { attributes: true, attributeFilter: ['data-look'] });
  });
}

function watchWink(locator) {
  return locator.evaluate((figure) => {
    const eye = figure.querySelector('.nono__eye:last-child');
    /* What the wink is, read from the animation while it is still there: the
       look a tap asks for can be over before a loaded page lets the check read
       the declaration again, and a finished wink leaves no animation-name to
       read. `declared` is the shut pose the keyframes hold, kept for a frame
       clock that skipped the stretch the pose is drawn in (0.2222 then 0.7778
       was measured here). */
    const rest = getComputedStyle(eye).scale;
    const parts = (value) => String(value).trim().split(/\s+/).map(Number);
    const same = (one, other) => {
      const [ax = 1, ay = ax] = parts(one);
      const [bx = 1, by = bx] = parts(other);
      return ax === bx && ay === by;
    };
    const record = { started: false, shut: null, at: null, name: null, count: null, declared: null, rest };
    window.__nonoWink = record;
    const describe = (wink) => {
      record.started = true;
      record.name = wink.animationName;
      record.count = wink.effect?.getComputedTiming().iterations ?? null;
      if (record.declared === null) {
        const shut = (wink.effect?.getKeyframes() ?? []).map((frame) => frame.scale).find((scale) => scale && !same(scale, rest));
        record.declared = shut ?? rest;
      }
    };
    /* The browser's own word that the animation began, whether or not a frame
       sampled the 300 ms it runs for. */
    eye.addEventListener('animationstart', (event) => {
      if (event.animationName !== 'nono-wink') return;
      const wink = eye.getAnimations().find((one) => one.animationName === 'nono-wink');
      if (wink) describe(wink);
      else { record.started = true; record.name = event.animationName; }
    });
    const deadline = performance.now() + 4000;
    const sample = () => {
      if (record.shut !== null || performance.now() > deadline) return;
      const wink = eye.getAnimations().find((one) => one.animationName === 'nono-wink');
      if (wink) {
        describe(wink);
        /* The progress is the one the browser computes for the iteration; the
           keyframes hold the eye shut from 30% to 70% of the wink. This
           machine's frame clock skips that whole stretch (0.2222 then 0.7778
           was measured), so the pose is recorded wherever the progress is
           between the open and the shut keyframes, and the check below still
           requires it to be off the rest pose. */
        const at = wink.effect?.getComputedTiming().progress ?? -1;
        record.at = at;
        if (at >= 0.25) {
          record.shut = getComputedStyle(eye).scale;
          return;
        }
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

/** The frames a declaration is given to appear before it counts as missing. */
const DECLARATION_FRAMES = 5;
/** Every declaration read once this run, by selector and property, for the log. */
const declarations = new Map();
let declaredReads = 0;

/**
 * How long the page says an element's own animation or transition lasts, in ms:
 * the longest of the times it declares. A wait bounded by this is a wait for
 * something the page says it does; a number written here instead would be the
 * probe guessing how fast the page is, which is what the gate in
 * tests/probe-waits.test.mjs watches for.
 *
 * The read is retried over a few frames, both page-paced: a declaration can
 * appear a frame after the gesture that sets it (`declaredSoon` is that first
 * read), and a busy frame can put it a frame later still. After that it is a
 * failure, never a zero: Playwright reads a zero timeout as no limit, so a wait
 * built on it would never end, with nothing saying which read came back empty.
 */
async function declared(page, selector, property = 'animationDuration') {
  let raw = null;
  for (let frame = 0; frame < DECLARATION_FRAMES; frame += 1) {
    raw = await page.evaluate(({ selector, property }) => {
      const element = document.querySelector(selector);
      return element ? getComputedStyle(element)[property] : null;
    }, { selector, property });
    if (raw !== null && longestDeclared(raw)) break;
    if (frame + 1 < DECLARATION_FRAMES) {
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(true))));
    }
  }
  const longest = requireDeclaration({ selector, property, raw });
  declaredReads += 1;
  declarations.set(`${selector} · ${property}`, longest);
  return longest;
}

/**
 * The same read one frame later, for a declaration that only exists once the
 * gesture has started: a tile at rest declares no wink, and the tap sets it.
 */
async function declaredSoon(page, selector, property = 'animationDuration') {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
  return declared(page, selector, property);
}

/**
 * A wait whose expiry is a finding, not a silence: `what` names the gesture and
 * the time it was given from the page. Discarding the rejection was how a wait
 * that never came read as one that did; the reading after this call still runs,
 * so the log says what the page did instead of only what it did not.
 */
async function waitOrFail(what, wait) {
  try {
    await wait;
    return true;
  } catch {
    fail(`did not come: ${what}`);
    return false;
  }
}

/**
 * A posing expression arrives at its gesture. Happy only changes into its
 * squint, so the pointer on the tile starts the pair in the resting pose and
 * settles it with the transition the live face runs (NonoSettings.tsx). The
 * change is a transition, not an animation: a loop counter would report every
 * tile as still and pass against nothing, and a fixed 150 ms window read the
 * settled pose alone, so the eye's own pose is read as the mood changes.
 */
async function arrives(page) {
  /* The tile is found by its expression, not by the pose it shows: the pose
     leaves `happy` for the resting one while the change runs, so looking for
     the pose read the tile as gone halfway through its arrival. */
  const tile = page.locator('.nono-settings__expression[data-expression="happy"]');
  const happies = await tile.count();
  if (happies !== 1) {
    fail(`the catalogue holds ${happies} happy tiles, not 1`);
    return;
  }
  const rest = await tile.evaluate((figure) => figure.querySelector('.nono')?.dataset.mood ?? '(no mood)');
  /* The pointer is set elsewhere first: a checker that left it where it was
     made several runs read no change at all. The record is cleared after that,
     and the arrival is awaited on its own changes, never on a fixed delay. */
  await page.mouse.move(0, 0);
  await page.evaluate(() => { window.__nonoArrive = []; });
  await tile.hover();
  /* The bound is the transition the arrival runs, not a guess at it: the two
     changes the record keeps are read inside it. */
  const carry = await declared(page, '.nono-settings__expression[data-expression="happy"] .nono__eye', 'transitionDuration');
  const arrived = await page.waitForFunction(() => (window.__nonoArrive?.length ?? 0) >= 2, null, { timeout: carry * 4 }).then(() => 'met', () => 'timeout');
  const arrival = await tile.evaluate(() => window.__nonoArrive ?? []);
  /* The settle is read after the transition that carries it, not as soon as the
     mood changed: at that frame the eye is still travelling (0.628627 of the
     way to the squint was measured), so the settled pose is awaited on the
     animation's own end. */
  const posed = await tile.evaluate(async (figure) => {
    const eye = figure.querySelector('.nono__eye');
    const running = eye.getAnimations().filter((one) => one instanceof CSSTransition && one.transitionProperty === 'scale');
    await Promise.all(running.map((one) => one.finished.catch(() => {})));
    return getComputedStyle(eye).scale;
  });
  const resting = arrival.find((one) => one.mood === 'idle');
  if (rest !== 'happy') fail(`the happy tile rests in "${rest}", not in its own pose`);
  else if (arrived === 'timeout') fail(`the happy tile never rests and returns (${arrival.map((one) => `${one.mood} ${one.scale}`).join(' → ') || 'no change'})`);
  else if (!resting) fail(`the happy tile never passes through its resting pose (${arrival.map((one) => `${one.mood} ${one.scale}`).join(' → ')})`);
  else if (resting.scale !== '1 0.62') fail(`the happy tile jumps to its squint (${resting.mood} ${resting.scale}) instead of arriving`);
  else if (posed !== '1 0.62') fail(`the happy tile settles in "${posed}", not its squint`);
  /* The squint is also a greeting: the pair bounces once when the face reaches
     the mood, and the bounce is a moment on the same pointer the arrival uses.
     It has to be one iteration, never a loop, and the pair has to come back to
     where it was, so a tile the pointer stays on is still afterwards. */
  else {
    const bounceMs = await declared(page, '.nono-settings__expression[data-expression="happy"] .nono__eyes') * 2;
    const bounce = await tile.evaluate(async (figure, limit) => {
      const eyes = figure.querySelector('.nono__eyes');
      const style = getComputedStyle(eyes);
      const running = eyes.getAnimations().filter((one) => one instanceof CSSAnimation && one.animationName === 'nono-happy-bounce');
      await Promise.race([Promise.all(running.map((one) => one.finished)), new Promise((done) => setTimeout(done, limit))]);
      return { name: style.animationName, count: style.animationIterationCount, transform: getComputedStyle(eyes).transform, play: running.map((one) => one.playState).join(',') };
    }, bounceMs);
    /* The pointer leaves before the catalogue is read: the bounce is what the
       pointer asks for, so pointing at the tile keeps the declaration there
       after it ends, the way the wink and the read do. Leaving has to settle
       it again — that is what the read below checks. */
    await page.mouse.move(0, 0);
    await expectStill(page, 'after an expression arrived');
    if (bounce.name !== 'nono-happy-bounce') fail(`the happy tile arrives playing ${bounce.name}, not its bounce`);
    else if (bounce.count !== '1') fail(`the happy tile bounces ${bounce.count} times, not once`);
    else if (/running/.test(bounce.play)) fail(`the happy tile keeps bouncing after its one bounce (${bounce.play})`);
    else if (bounce.transform !== 'none') fail(`the happy pair is left lifted after its bounce (${bounce.transform})`);
    else console.log(`nono gallery: an expression arrives; "happy" still draws the squint when it rests (${arrival.map((one) => `${one.mood} ${one.scale}`).join(' → ')}), settles (${posed}), and bounces once`);
  }
}

/**
 * With less motion the change is a single frame, so an expression is only its
 * pose: `state` names what was asked for. A tile that still travelled there
 * would show two scales, and an assertion that only waits for the pose would
 * pass it.
 */
async function expectPoseOnly(page, state) {
  /* The tile is found by its expression, not by the pose it shows: the pose
     leaves `happy` for the resting one while the change runs, so looking for
     the pose read the tile as gone halfway through its arrival. */
  const tile = page.locator('.nono-settings__expression[data-expression="happy"]');
  if (!(await tile.count())) {
    fail(`no tile has a happy mood, so its pose cannot be measured ${state}`);
    return;
  }
  await tile.hover();
  await page.waitForFunction(() => document.querySelector('.nono-settings__expression[data-expression="happy"] .nono')?.dataset.mood === 'happy');
  /* The arrival's bounce is a moment, and this is one of its doors: with less
     motion the pair has to be still even under the pointer, so the pair's own
     animation is read here and not only the eye's pose. */
  const eyes = await tile.evaluate((figure) => {
    const style = getComputedStyle(figure.querySelector('.nono__eyes'));
    return style.animationName;
  });
  if (eyes !== 'none') fail(`the happy pair still bounces ${state} (${eyes})`);
  const seen = await tile.evaluate(async (figure) => {
    const eye = figure.querySelector('.nono__eye');
    const frames = new Set();
    const started = performance.now();
    while (performance.now() - started < 300) {
      frames.add(getComputedStyle(eye).scale);
      await new Promise((done) => requestAnimationFrame(done));
    }
    return [...frames];
  });
  await page.mouse.move(0, 0);
  /* A still tile may be seen resting and then posed, but never in between:
     the frames where it travelled are the ones this rule is about, and a rule
     that only demanded one frame read the resting pose as a failure. The
     resting pose is printed "1 1" or, when both axes are one, just "1". */
  const restingPose = (scale) => scale === '1 1' || scale === '1';
  const offPose = seen.filter((scale) => !restingPose(scale) && scale !== '1 0.62');
  if (seen.at(-1) !== '1 0.62') fail(`the happy tile ends in ${seen.at(-1)} ${state}, not its squint`);
  else if (offPose.length) fail(`the happy tile shows ${offPose.join(' → ')} ${state}, between poses, so the change travels`);
  else console.log(`nono gallery: ${state}; an expression is only its pose (${seen.join(' → ')})`);
}

/**
 * The shape each mood draws, with and without an offer.
 *
 * The offer's halo rule once declared `clip-path: none` for every mood, so with
 * an offer up happy stopped being two triangles — and the catalogue, whose moods
 * carry no offer, still looked right. So every eye is read twice, as the tile
 * rests and with `data-offer` put on that same face, and three properties make
 * the shape: the `clip-path` that cuts it, the `scale` that poses it, and the
 * `background` that paints it. All three are compared, so a rule that flattens
 * the clip, changes the pose or repaints the eye fails here instead of leaving
 * the catalogue looking right by itself.
 */
const SHAPES = {
  /* The hidden eye box behind the dot grid, with a round cap. */
  thinking: ['inset(0px round 4px)', 'inset(0px round 4px)'],
  /* Two triangles for the eyes' own box. */
  happy: ['polygon(50% 0%, 100% 100%, 0% 100%)', 'polygon(50% 0%, 100% 100%, 0% 100%)'],
  /* One lid cut each, mirrored. */
  sad: ['polygon(0px 4px, 100% 0px, 100% 100%, 0px 100%)', 'polygon(0px 0px, 100% 4px, 100% 100%, 0px 100%)'],
  annoyed: ['polygon(0px 0px, 100% 4px, 100% 100%, 0px 100%)', 'polygon(0px 4px, 100% 0px, 100% 100%, 0px 100%)'],
  /* The happy squint in green: two triangles, point up. */
  done: ['polygon(50% 0%, 100% 100%, 0% 100%)', 'polygon(50% 0%, 100% 100%, 0% 100%)'],
  /* A glance down: the base eye with its bottom edge rounded, whatever the
     look's own travel says. */
  curious: ['inset(0px round 0px 0px 4px 4px)', 'inset(0px round 0px 0px 4px 4px)'],
  /* Two red crosses: the bars turn past the eye on both sides, so its base clip
     would cut their crossing points and the eye is left uncut. */
  oops: ['none', 'none'],
};

/** The clip an offer leaves, where it is not the mood's own.
 *
 *  The halo is painted outside the eye, so the rule that leaves an offered eye
 *  unclipped outranks the base eye. A shape the mood declares itself (an explicit
 *  `clip-path` on a mood rule, as happy, sad, annoyed, done and oops have) keeps
 *  it; a shape that only comes from the base eye yields. Curious is the one face
 *  in between: its rounding is the base clip with a mood's own corners, so an
 *  offer takes it away and the eye rests unclipped, which is what the sheet says
 *  it wants. That is a decision and not an oversight: the halo is a box-shadow,
 *  a clip cuts it to the shape it draws, and an offered eye with its tip kept
 *  would be white on white in the light theme — so the tip is given up for the
 *  glow. Written down here and in `.nono:where([data-offer]) .nono__eye` (the
 *  reason is in nono.css), the difference is expected instead of unnoticed.
 */
const OFFERED = { curious: ['none', 'none'] };

/** The pose each mood gives its eyes, declared order: the computed `scale` of the
 *  first eye and the last. A mood missing here keeps the base eye's `1`. */
const SCALES = {
  /* The near eye shrinks for a glance down. */
  curious: ['0.7', '1'],
  /* One eye up, one down, like a question mark. */
  waiting: ['1 1.15', '1 0.45'],
  /* The squint the green triangles are drawn on. */
  done: ['1 0.62', '1 0.62'],
  /* The squint the triangles are drawn on. */
  happy: ['1 0.62', '1 0.62'],
  /* The eye box behind the dot grid. */
  thinking: ['1 0.62', '1 0.62'],
};

/** The paint each mood declares on its eyes, written as the declaration the sheet
 *  uses so the page resolves it with the same tokens: the check is about the rule
 *  and not about one palette's hex. A mood missing here keeps the base paint. */
const PAINTS = {
  happy: 'var(--nono-happy, var(--ns-info))',
  /* The confirmation is green, the success token. */
  done: 'var(--nono-done, var(--ns-accent))',
  /* The crosses are their two bars, so the eye itself paints nothing. */
  oops: 'transparent',
  /* Working is the palette's own amber. */
  thinking: 'var(--ns-warn)',
};

/** The base eye's own paint, the rule every eye starts from. */
const BASE_PAINT = 'var(--nono-eye, var(--ns-white))';

/** Every mood the catalogue draws. A mood with no rule of its own is cut by the
 *  base eye, and an offer leaves that base eye unclipped so the halo is not cut
 *  with it; a mood with a shape keeps it in both states. Both halves are read, so
 *  the check knows what every face is meant to draw, and a tenth mood added to
 *  the catalogue without an expectation here is a failure, not a gap. */
const MOODS = ['idle', 'curious', 'thinking', 'waiting', 'done', 'happy', 'oops', 'sad', 'annoyed'];

async function shapes(page) {
  const read = await page.evaluate(({ shapes, moods, scales, paints, basePaint }) => {
    const eyesOf = (nono) => [...nono.querySelectorAll('.nono__eye')];
    /* A declaration resolved by the page itself, inside the face it belongs to:
       a token defined on `.nono` or on the theme root reads the same way the
       eye's own background did, and a palette change never fails the check. */
    const resolve = (value, host) => {
      const probe = document.createElement('div');
      probe.style.background = value;
      probe.style.display = 'none';
      host.append(probe);
      const out = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return out;
    };
    /* The eye's own transition carries the change into a mood, so a read taken
       right after `data-offer` goes on still reports the pose it is leaving:
       `scale` and `background-color` interpolate, and a rule that overrode them
       only for an offered eye would pass by being read too early. Transitions
       are off for the one read, so the computed value is where the cascade ends
       and not where it started. The `clip-path` morph is carried by the same
       property, so it is read the same way. */
    const measure = (nono) => eyesOf(nono).map((eye) => {
      const saved = eye.style.transition;
      eye.style.transition = 'none';
      const style = getComputedStyle(eye);
      const out = { clip: style.clipPath, scale: style.scale, paint: style.backgroundColor };
      eye.style.transition = saved;
      return out;
    });
    /* The base eye is the rule the sheet gives every eye before a mood speaks,
       so it is read from a face with no mood at all: the catalogue has none, and
       a clone of the first tile on the page, off screen, is one. Reading it here
       rather than pinning the strings keeps the check about what the faces
       declare and not about a radius or a hex someone changed on purpose. */
    const first = document.querySelector('.nono-settings__expression .nono');
    let base = null;
    if (first) {
      const copy = first.cloneNode(true);
      for (const name of ['data-mood', 'data-moment', 'data-offer']) copy.removeAttribute(name);
      copy.style.position = 'fixed';
      copy.style.left = '-9999px';
      copy.style.top = '0';
      document.body.append(copy);
      const paint = resolve(basePaint, copy);
      base = measure(copy).map((eye) => ({ ...eye, paint }));
      copy.remove();
    }
    const tiles = [...document.querySelectorAll('.nono-settings__expression')]
      .map((tile) => ({ tile, nono: tile.querySelector('.nono') }))
      .filter((one) => one.nono);
    const offer = tiles.find(({ tile, nono }) => !tile.dataset.expression && nono.hasAttribute('data-offer'));
    const rows = tiles
      .map(({ tile, nono }) => ({ mood: tile.dataset.expression, nono }))
      .filter(({ mood }) => mood)
      .map(({ mood, nono }) => {
        const rested = measure(nono);
        const paint = paints[mood] ? resolve(paints[mood], nono) : null;
        const had = nono.hasAttribute('data-offer');
        nono.setAttribute('data-offer', 'true');
        const offered = measure(nono);
        if (!had) nono.removeAttribute('data-offer');
        return { mood, rested, offered, paint };
      });
    return {
      base,
      rows,
      moods,
      shaped: moods.filter((mood) => mood in shapes),
      offerEyes: offer ? measure(offer.nono) : null,
    };
  }, { shapes: SHAPES, moods: MOODS, scales: SCALES, paints: PAINTS, basePaint: BASE_PAINT });

  const same = (got, want) => Array.isArray(got) && got.length === want.length && got.every((one, at) => one === want[at]);
  const drew = (got) => (Array.isArray(got) && got.length ? got.join(' / ') : 'nothing');
  const field = (eyes, name) => (eyes ? eyes.map((eye) => eye[name]) : null);
  const counted = (eyes) => eyes?.length ?? 0;

  /* A base clip of `none` would make every unshaped mood match an unclipped
     expectation and pass while nothing was drawn at all, and a transparent base
     paint would do the same for the paint. */
  if (!read.base) fail('the catalogue has no face to read the base eye from, so no shape was measured');
  else {
    if (counted(read.base) !== 2 || !field(read.base, 'clip').every((one) => one.startsWith('inset(')))
      fail(`the base eye draws ${drew(field(read.base, 'clip'))}, not the inset every eye rests in`);
    if (!field(read.base, 'scale').every((one) => one === '1'))
      fail(`the base eye is posed ${drew(field(read.base, 'scale'))}, not resting at 1`);
    if (field(read.base, 'paint').some((one) => one === 'rgba(0, 0, 0, 0)'))
      fail(`the base eye paints ${drew(field(read.base, 'paint'))}, not the white its rule declares`);
  }

  const onPage = read.rows.map((row) => row.mood);
  for (const mood of MOODS) if (!onPage.includes(mood)) fail(`the catalogue has no "${mood}" tile, so its shape was not measured`);
  for (const mood of onPage) if (!MOODS.includes(mood)) fail(`the catalogue draws a "${mood}" tile this check has no expectation for`);

  if (!read.base) return;
  const base = {
    clip: field(read.base, 'clip'),
    scale: field(read.base, 'scale'),
    paint: field(read.base, 'paint'),
  };

  const reads = [];
  for (const row of read.rows) {
    if (!MOODS.includes(row.mood)) continue;
    const own = SHAPES[row.mood];
    const scale = SCALES[row.mood] ?? base.scale;
    const paint = row.paint ? [row.paint, row.paint] : base.paint;
    const want = {
      rested: { clip: own ?? base.clip, scale, paint },
      offered: { clip: OFFERED[row.mood] ?? own ?? ['none', 'none'], scale, paint },
    };
    let ok = true;
    for (const [state, said] of [['rested', 'at rest'], ['offered', 'with an offer up']]) {
      for (const name of ['clip', 'scale', 'paint']) {
        const got = field(row[state], name);
        if (same(got, want[state][name])) continue;
        ok = false;
        const again = name === 'clip' && state === 'offered' ? '; a rule is flattening the shape again' : '';
        fail(`the "${row.mood}" tile draws ${name} ${drew(got)} ${said}, not ${drew(want[state][name])}${again}`);
      }
    }
    if (ok) reads.push(row.mood);
  }
  if (!read.offerEyes) fail('the catalogue has no offer tile, so the halo face was not measured');
  else {
    if (!same(field(read.offerEyes, 'clip'), ['none', 'none']))
      fail(`the offer tile draws clip ${drew(field(read.offerEyes, 'clip'))}, not the unclipped eyes its halo needs`);
    if (!same(field(read.offerEyes, 'scale'), ['1', '1']))
      fail(`the offer tile is posed ${drew(field(read.offerEyes, 'scale'))}, not resting at 1`);
    if (!same(field(read.offerEyes, 'paint'), base.paint))
      fail(`the offer tile paints ${drew(field(read.offerEyes, 'paint'))}, not the base eye's paint`);
  }
  if (reads.length === MOODS.length && read.offerEyes)
    console.log(`nono gallery: every shape; the ${MOODS.length} moods read for clip-path, scale and paint, at rest and with an offer up (${read.shaped.length} with a shape of their own), and the offer's own eyes unclipped`);
}

/** Read the whole catalogue and fail when any tile moves; returns the tiles. */
async function expectStill(page, state) {
  const tiles = await readTiles(page);
  tilesRead += tiles.length;
  /* Nine moods, the offer, and the eight moments Nono makes on its own. */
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
 * still with the two as without them. The thirteen other tiles draw nothing,
 * which is what a mark on every face would be told wrongly.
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
    /* Where the mark hangs: the top corner of the face, on the side the face
       says it is (the chat's centre, `data-side`), never over the eyes. */
    const face = nono.getBoundingClientRect();
    const across = box.left >= face.right - 0.5 ? 'right' : box.right <= face.left + 0.5 ? 'left' : 'over';
    const down = Math.abs(box.top - face.top) <= 2 ? 'top'
      : Math.abs(box.bottom - face.bottom) <= 2 ? 'bottom' : 'elsewhere';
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
      /* The bulb is a lamp and is lit with the palette's amber; the question is
         type and keeps the ink. */
      lit: style.color,
      glow: style.filter,
      side: across,
      corner: down,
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
  } else if (say.side !== 'right' || ask.side !== 'right') {
    fail(`a mark sits on the ${say.side === 'right' ? ask.side : say.side} of the face ${state} with no side declared, not on its right`);
  } else if (say.corner !== 'top' || ask.corner !== 'top') {
    fail(`a mark hangs at the ${say.corner} ${state}, not over the face's top corner`);
  } else if (!/drop-shadow/.test(say.glow) || say.lit === ask.lit) {
    fail(`the bulb is not lit ${state} (colour ${say.lit}, glow ${say.glow}), so an offer looks like a question`);
  } else {
    /* The mirror: the same face, told it sits on the chat's left, has to put the
       mark on its left. Nothing in the catalogue declares a side, so this is the
       only place the rule is seen, and a rule that stopped mirroring would keep
       the bulb over the window edge it is meant to leave clear. */
    const mirrored = await page.evaluate(() => {
      const tile = [...document.querySelectorAll('.nono-settings__expression')]
        .find((figure) => figure.querySelector('.nono[data-mark=\"say\"]'));
      const nono = tile?.querySelector('.nono');
      const mark = tile?.querySelector('.nono__mark');
      if (!nono || !mark) return null;
      nono.setAttribute('data-side', 'left');
      const box = mark.getBoundingClientRect();
      const face = nono.getBoundingClientRect();
      const across = box.left >= face.right - 0.5 ? 'right' : box.right <= face.left + 0.5 ? 'left' : 'over';
      const down = Math.abs(box.top - face.top) <= 2 ? 'top' : Math.abs(box.bottom - face.bottom) <= 2 ? 'bottom' : 'elsewhere';
      nono.removeAttribute('data-side');
      return { across, down };
    });
    if (!mirrored) fail(`the offer's face is gone ${state}, so the mark's mirror could not be read`);
    else if (mirrored.across !== 'left' || mirrored.down !== 'top')
      fail(`told it sits on the chat's left, the face puts its mark at the ${mirrored.down}-${mirrored.across} ${state}, not at the top-left`);
    else console.log(`nono gallery: ${state}; the offer's bulb (${say.size}, lit) and the waiting face's question (${ask.size}) hang over the top corner, right of the face, and mirror to the left with the side`);
  }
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

/* Measured on this machine: the longest this probe goes without a line in a
   full green run is 8 s, in the shapes pass while the pointer moves tile to tile. The ceiling is 45 s, with room for a CI
   runner that is slower; a run that stops moving ends here with the last line
   it printed instead of waiting forever. */
watchProgress(45);

if (!(await serverIsUp())) {
  /* A URL the caller named is a promise someone made. Nothing there is this
     run's failure; only the built-in default can mean that no dev server was
     started, which is not a catalogue failure. */
  if (process.env.NOSTROMA_URL) {
    console.log(`nono gallery: NOSTROMA_URL is ${BASE}, and nothing answers there`);
    process.exit(1);
  }
  console.log(`nono gallery: no server at ${BASE} — start it with \`npm run dev\`, or point NOSTROMA_URL at one (this is not a catalogue failure, so nothing is reported as one)`);
  process.exit(2);
}

const browser = await chromium.launch({ executablePath: requireChromium(), args: ['--no-sandbox'] });
/** First run opens the tour over the shell; the gallery drives the settings itself. */
const skipTour = (page) => page.addInitScript(() => localStorage.setItem('nostroma.app-tour.v1', 'done'));

try {
  const page = await browser.newPage({ viewport: VIEWPORT });
  await skipTour(page);
  await openCatalogue(page);
  await shapes(page);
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
      /* The watch is set before the pointer so the wink is seen from its own
         first frame; the read itself then waits for the pose the keyframes
         hold, never for a fixed 150 ms, behind which the wink had already
         opened again and a wink that did come was read as a jump. */
      await watchWink(tile);
      await tile.hover();
      /* The bound is the wink's own declared time, read with the pointer on the
         tile: the declaration says how long the moment lasts. */
      const winkMs = await declared(page, '.nono-settings__expression:has(.nono[data-wink]) .nono__eye:last-child');
      await waitOrFail(`the wink tile's shut pose, within ${Math.round(winkMs * 4)} ms of its declared wink`, page.waitForFunction(() => window.__nonoWink?.shut !== null, null, { timeout: winkMs * 4 }));
      const played = await tile.evaluate((figure) => {
        const style = getComputedStyle(figure.querySelector('.nono__eye:last-child'));
        const wink = window.__nonoWink ?? {};
        return {
          /* From the animation while it ran, and from the declaration only when
             the tile still names it: a finished wink names none. */
          name: wink.name ?? style.animationName,
          count: String(wink.count ?? style.animationIterationCount),
          /* The pose the watch saw inside the wink, the one its keyframes
             declare for a frame clock that skipped it, or the eye's own pose
             when no wink started at all (a still eye is not a wink). */
          shut: wink.shut ?? wink.declared ?? style.scale,
          started: wink.started ?? false,
        };
      });
      const ended = await tile.evaluate(async (figure, limit) => {
        const eye = figure.querySelector('.nono__eye:last-child');
        const running = eye.getAnimations().filter((one) => one.animationName === 'nono-wink');
        await Promise.race([Promise.all(running.map((one) => one.finished)), new Promise((done) => setTimeout(done, limit))]);
        return getComputedStyle(eye).scale;
      }, winkMs * 2);
      await page.mouse.move(0, 0);
      await expectStill(page, 'after a wink on the catalogue tile');
      if (played.name !== 'nono-wink') fail(`pointing at the wink tile plays ${played.name}, not nono-wink`);
      else if (played.count !== '1') fail(`the wink tile plays ${played.count} winks, not one`);
      else if (samePose(played.shut, rest)) fail(`the wink tile does not shut an eye while pointed at (${played.shut})`);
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
      /* The read watches the gesture from its own first frame, before the
         pointer: the animation's name and the frame where it moves are
         recorded while it runs, so a slow frame that missed the short turn is
         not read as a tile that never moved. A fixed 120 ms read the turn as
         none, because neither the animation nor its transform had started. */
      await tile.evaluate((figure) => {
        const eyes = figure.querySelector('.nono__eyes');
        const record = { name: 'none', count: '0', moving: 'none' };
        window.__nonoRead = record;
        const deadline = performance.now() + 4000;
        const sample = () => {
          if (performance.now() > deadline) return;
          const style = getComputedStyle(eyes);
          record.name = style.animationName;
          record.count = style.animationIterationCount;
          if (style.transform !== 'none') { record.moving = style.transform; return; }
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      });
      await tile.hover();
      const readMs = await declared(page, '.nono-settings__expression:has(.nono[data-read]) .nono__eyes');
      await waitOrFail(`the read tile's turn, within ${Math.round(readMs * 2)} ms of its declared read`, page.waitForFunction(() => {
        const eyes = document.querySelector('.nono-settings__expression:has(.nono[data-read]) .nono__eyes');
        return !!eyes && getComputedStyle(eyes).animationName === 'nono-read' && window.__nonoRead?.moving !== 'none';
      }, null, { timeout: readMs * 2 }));
      const played = await tile.evaluate((figure) => {
        const style = getComputedStyle(figure.querySelector('.nono__eyes'));
        return { name: style.animationName, count: style.animationIterationCount, moving: window.__nonoRead?.moving ?? style.transform };
      });
      const ended = await tile.evaluate(async (figure, limit) => {
        const eyes = figure.querySelector('.nono__eyes');
        const running = eyes.getAnimations().filter((one) => one.animationName === 'nono-read');
        await Promise.race([Promise.all(running.map((one) => one.finished)), new Promise((done) => setTimeout(done, limit))]);
        return getComputedStyle(eyes).transform;
      }, readMs * 2);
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
  // Writing is a moment in the catalogue too: the resting tile shows the narrow
  // pair and no tick, pointing at it ticks the far eye twice, and leaving it
  // leaves nothing moving.
  {
    const tile = page.locator('.nono-settings__expression:has(.nono[data-typing])');
    const writings = await tile.count();
    if (writings !== 1) fail(`the catalogue holds ${writings} writing tiles, not 1`);
    else {
      const rest = await tile.evaluate((figure) => getComputedStyle(figure.querySelector('.nono__eye:last-child')).animationName);
      await tile.hover();
      const typeMs = await declared(page, '.nono-settings__expression:has(.nono[data-typing]) .nono__eye:last-child');
      await waitOrFail(`the writing tile's tick, within ${Math.round(typeMs * 2)} ms of its declared loop`, page.waitForFunction(() => getComputedStyle(document.querySelector('.nono-settings__expression:has(.nono[data-typing]) .nono__eye:last-child')).animationName === 'nono-type', null, { timeout: typeMs * 2 }));
      const played = await tile.evaluate((figure) => {
        const style = getComputedStyle(figure.querySelector('.nono__eye:last-child'));
        return { name: style.animationName, count: style.animationIterationCount };
      });
      const ended = await tile.evaluate(async (figure, limit) => {
        const eye = figure.querySelector('.nono__eye:last-child');
        const running = eye.getAnimations().filter((one) => one.animationName === 'nono-type');
        await Promise.race([Promise.all(running.map((one) => one.finished)), new Promise((done) => setTimeout(done, limit))]);
        return getComputedStyle(eye).transform;
      }, typeMs * 2);
      await page.mouse.move(0, 0);
      await expectStill(page, 'after a write on the catalogue tile');
      if (rest !== 'none') fail(`the resting writing tile declares ${rest}, so it ticks with nobody looking`);
      else if (played.name !== 'nono-type') fail(`pointing at the writing tile plays ${played.name}, not nono-type`);
      else if (played.count !== '1') fail(`the writing tile ticks ${played.count} times, not once`);
      else if (ended !== 'none') fail(`the writing tile is left moving after its tick (${ended})`);
      else console.log(`nono gallery: a write; the far eye ticks once (${played.count} iteration) and is still after (${ended})`);
    }
  }
  // The checking arc is a moment in the catalogue too: the resting tile draws
  // the full hairline around the pair on its own, and declares no animation —
  // it is a gauge that follows the command's state, not a gesture. A
  // transparent background would pass a stillness check by painting nothing,
  // so the paint's own alpha is read as well.
  {
    const tile = page.locator('.nono-settings__expression:has(.nono[data-check])');
    const checks = await tile.count();
    if (checks !== 1) fail(`the catalogue holds ${checks} checking tiles, not 1`);
    else {
      const arc = await tile.evaluate((figure) => {
        const { parse } = window.nostromaColour;
        const eyes = figure.querySelector('.nono__eyes');
        if (!eyes) return null;
        const ring = getComputedStyle(eyes, '::before');
        const paint = parse(ring.backgroundColor);
        return {
          content: ring.content,
          mask: ring.maskImage,
          alpha: paint?.a ?? 0,
          fill: getComputedStyle(eyes).getPropertyValue('--nono-check').trim(),
          animation: ring.animationName,
        };
      });
      if (!arc) fail('the checking tile has no pair of eyes');
      else if (arc.content === 'none' || !arc.content) fail('the checking tile draws no arc');
      else if (!/conic-gradient/.test(arc.mask)) fail(`the checking arc is not a gauge (${arc.mask})`);
      else if (!(arc.alpha > 0.5)) fail(`the checking arc is painted transparent (alpha ${arc.alpha})`);
      else if (arc.fill !== '1') fail(`the checking tile's arc is ${arc.fill || 'empty'}, not full`);
      else if (arc.animation !== 'none') fail(`the checking arc animates (${arc.animation}), so the catalogue moves with it`);
      else console.log(`nono gallery: a check; the tile draws its full arc (alpha ${arc.alpha}) and is still`);
    }
  }
  await expectStill(page, 'after the checking tile was read');
  await page.close();

  // A file is read: the pair looks down its lines once, and once only — the
  // gesture says a file was opened, not that the app is working — so it ends by
  // itself and leaves the face still. The chat's own face is used, because the
  // catalogue freezes every tile it shows.
  const reading = await browser.newPage({ viewport: VIEWPORT });
  await skipTour(reading);
  try {
    await reading.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
    await reading.waitForSelector('.nono__eyes');
    const read = await reading.evaluate(async () => {
      const nono = document.querySelector('.nono');
      if (!nono) return null;
      const eyes = nono.querySelector('.nono__eyes');
      /* The saved chat can end in any state — a failed reply leaves the face in
         `oops`, whose shake owns the pair — so the face is set neutral for the
         one read: the gesture is measured on its own, whatever the chat shows. */
      const mood = nono.getAttribute('data-mood');
      nono.dataset.mood = 'idle';
      nono.dataset.read = '';
      const style = getComputedStyle(eyes);
      const name = style.animationName, count = style.animationIterationCount;
      /* The gesture waits for its own turn instead of a fixed 150 ms: behind
         it the animation had already ended, and a turn that ran was read as
         none. */
      /* The bound is the gesture's own declaration, twice over: one slow first
         frame is not a turn that never came. */
      const limit = (parseFloat(style.animationDuration) || 0) * 1000 * 2;
      const started = performance.now();
      while (performance.now() - started < limit) {
        if (getComputedStyle(eyes).transform !== 'none') break;
        await new Promise((done) => requestAnimationFrame(done));
      }
      const moving = getComputedStyle(eyes).transform;
      const ended = await Promise.race([
        Promise.all(eyes.getAnimations().filter((one) => one.animationName === 'nono-read').map((one) => one.finished)).then(() => true),
        new Promise((done) => setTimeout(() => done(false), limit)),
      ]);
      const still = getComputedStyle(eyes).transform;
      nono.removeAttribute('data-read');
      if (mood === null) delete nono.dataset.mood; else nono.dataset.mood = mood;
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

  // A file is being written: the far eye ticks twice and then stops, on the
  // chat's own face. The attribute is the step's state, so it stays while the
  // step writes; the tick itself is one animation and the face is still after.
  const writing = await browser.newPage({ viewport: VIEWPORT });
  await skipTour(writing);
  try {
    await writing.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
    await writing.waitForSelector('.nono__eyes');
    const tick = await writing.evaluate(async () => {
      const nono = document.querySelector('.nono');
      if (!nono) return null;
      const eye = nono.querySelector('.nono__eye:last-child');
      nono.dataset.typing = '';
      const style = getComputedStyle(eye);
      const name = style.animationName, count = style.animationIterationCount;
      /* The same bound as the read: the tick's own declared time, twice. */
      const limit = (parseFloat(style.animationDuration) || 0) * 1000 * 2;
      const started = performance.now();
      while (performance.now() - started < limit) {
        if (getComputedStyle(eye).transform !== 'none') break;
        await new Promise((done) => requestAnimationFrame(done));
      }
      const moving = getComputedStyle(eye).transform;
      const ended = await Promise.race([
        Promise.all(eye.getAnimations().filter((one) => one.animationName === 'nono-type').map((one) => one.finished)).then(() => true),
        new Promise((done) => setTimeout(() => done(false), limit)),
      ]);
      const still = getComputedStyle(eye).transform;
      nono.removeAttribute('data-typing');
      return { name, count, moving, ended, still };
    });
    if (!tick) fail('the chat has no face, so the writing tick cannot be measured');
    else if (tick.name !== 'nono-type') fail(`writing a file does not play nono-type, but ${tick.name}`);
    else if (tick.count !== '1') fail(`writing a file ticks ${tick.count} times, not once`);
    else if (tick.moving === 'none') fail(`the far eye does not tick while a file is written (${tick.moving})`);
    else if (!tick.ended) fail('writing a file never ends its tick, so it would be a loop');
    else if (tick.still !== 'none') fail(`the far eye is left moving after a file was written (${tick.still})`);
    else console.log(`nono gallery: a file written; the far eye ticks once (${tick.moving}) and is still after (${tick.still})`);
  } finally {
    await writing.close();
  }

  // The app's own Motion switch, with the system still allowing motion: the
  // stillness has to come from `data-motion='reduced'` by itself. Measured only
  // through the OS setting, the switch could stop working unnoticed.
  const switched = await browser.newPage({ viewport: VIEWPORT });
  await skipTour(switched);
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
  {
    const tile = switched.locator('.nono-settings__expression:has(.nono[data-typing])');
    await tile.hover();
    const tick = await tile.evaluate((figure) => getComputedStyle(figure.querySelector('.nono__eye:last-child')).animationName);
    await switched.mouse.move(0, 0);
    if (tick !== 'none') fail(`the writing tile still ticks with the app's Motion switch on reduced (${tick})`);
    else console.log("nono gallery: with the app's Motion switch on reduced; the writing tile is still");
  }
  await expectPoseOnly(switched, "with the app's Motion switch on reduced");
  await switched.close();

  // The system setting, with the app's switch following it.
  const reduced = await browser.newPage({ viewport: VIEWPORT, reducedMotion: 'reduce' });
  await skipTour(reduced);
  await openCatalogue(reduced);
  await expectStill(reduced, 'with motion reduced');
  await pointMoods(reduced, false, 'with motion reduced');
  await expectPoseOnly(reduced, 'with motion reduced');
  {
    const tile = reduced.locator('.nono-settings__expression:has(.nono[data-typing])');
    await tile.hover();
    const tick = await tile.evaluate((figure) => getComputedStyle(figure.querySelector('.nono__eye:last-child')).animationName);
    await reduced.mouse.move(0, 0);
    if (tick !== 'none') fail(`the writing tile still ticks with motion reduced (${tick})`);
    else console.log('nono gallery: with motion reduced; the writing tile is still');
  }
  await reduced.close();

  // A tap on a touch screen: no pointer can rest on a tile there, so the tap
  // asks it for one breath and the timer takes it back. The browser is told
  // it is a finger, which no mouse page can be.
  const touch = await browser.newPage({ viewport: VIEWPORT, hasTouch: true });
  await skipTour(touch);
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
    /* The breath is timed on the page's clock, from the tap itself: the wait
       for `data-look` came after the timer started, and Playwright's dispatch
       before it, so a slow frame either cut the breath short or stretched it
       on the check's clock. */
    await watchLook(touch.locator(TILE).nth(index));
    await touch.locator(TILE).nth(index).tap();
    taps += 1;
    await waitOrFail(`the tap's look, on the tile ${index} it was asked of`, touch.waitForFunction((at) => document.querySelectorAll('.nono-settings__expression')[at]?.hasAttribute('data-look'), index));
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
    const ended = await touch.waitForFunction((at) => !document.querySelectorAll('.nono-settings__expression')[at]?.hasAttribute('data-look'), index, { timeout: Math.max(6000, Math.ceil(slowest) * 3) }).then(() => true, () => false);
    const timed = await touch.evaluate((at) => window.__nonoLook ?? null);
    const lasted = Math.round((timed?.ended ?? 0) - (timed?.asked ?? 0));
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
    taps += 1;
    await waitOrFail(`the tap's look, on the tile ${index} it was asked of`, touch.waitForFunction((at) => document.querySelectorAll('.nono-settings__expression')[at]?.hasAttribute('data-look'), index));
    /* The second tap has to land while the first breath runs, so the wait is
       the breath's own clock: the running gesture reaches half of the longest
       loop its tile declares, which is the point a constant used to guess at. */
    await waitOrFail(`the re-armed breath to reach half of its ${Math.ceil(slowest)} ms loop`, waitForAnimationTime(touch, TILE, Math.max(400, Math.ceil(slowest) / 2), { index }));
    /* The re-armed breath is timed the same way: a fresh record, the second
       tap's own moment as the start, and the removal of `data-look` as its
       end, so the check measures the timer and not its own round trip. */
    await watchLook(touch.locator(TILE).nth(index));
    await touch.locator(TILE).nth(index).tap();
    taps += 1;
    const stillLooking = await touch.evaluate((at) => document.querySelectorAll('.nono-settings__expression')[at]?.hasAttribute('data-look'), index);
    if (!stillLooking) fail(`a second tap on "${mood}" while its breath runs does not re-arm it`);
    const reended = await touch.waitForFunction((at) => !document.querySelectorAll('.nono-settings__expression')[at]?.hasAttribute('data-look'), index, { timeout: Math.max(6000, Math.ceil(slowest) * 3) }).then(() => true, () => false);
    const retimed = await touch.evaluate(() => window.__nonoLook ?? null);
    const relasted = Math.round((retimed?.ended ?? 0) - (retimed?.asked ?? 0));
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
    /* The watch is set before the tap, so the wink is seen from its own first
       frame: waiting after the tap let a slow frame miss the 300 ms wink, and
       the tile was read as one that never shut an eye. */
    await watchWink(tile);
    await tile.tap();
    taps += 1;
    /* The animation's start, not one of its poses: the browser reports the
       start whether or not a frame draws the 300 ms the wink runs for, and the
       declaration is then read from the record, not from what is left on the
       tile after the tap's look is over. */
    const winkMs = await declaredSoon(touch, '.nono-settings__expression:has(.nono[data-wink]) .nono__eye:last-child');
    await waitOrFail(`the tap's wink to start, within ${Math.round(winkMs * 4)} ms of its declared wink`, touch.waitForFunction(() => window.__nonoWink?.started === true, null, { timeout: winkMs * 4 }));
    /* `data-look` is read in the same frame as the wink: read after the pose
       arrived, the look's 2060 ms could already be over on a slow frame, and
       the tap was reported as one that asked for nothing. */
    await tile.evaluate((figure) => {
      window.__nonoLook = figure.hasAttribute('data-look') || window.__nonoWink?.started === true;
    });
    const tapped = await tile.evaluate((figure) => {
      const style = getComputedStyle(figure.querySelector('.nono__eye:last-child'));
      const wink = window.__nonoWink ?? {};
      return {
        look: window.__nonoLook ?? figure.hasAttribute('data-look'),
        name: wink.name ?? style.animationName,
        count: String(wink.count ?? style.animationIterationCount),
        shut: wink.shut ?? wink.declared ?? style.scale,
        rest: wink.rest ?? style.scale,
        started: wink.started ?? false,
      };
    });
    if (!tapped.look) fail('a tap on the wink tile does not ask it for the moment');
    else if (tapped.name !== 'nono-wink') fail(`a tap on the wink tile plays ${tapped.name}, not nono-wink`);
    else if (tapped.count !== '1') fail(`a tap on the wink tile plays ${tapped.count} winks, not one`);
    else if (samePose(tapped.shut, tapped.rest)) fail(`a tap on the wink tile does not shut an eye (${tapped.shut})`);
    else {
      console.log(`nono gallery: touch; a tap on the wink tile plays one wink (${tapped.shut})`);
      // The tap leaves the tile hovered, so the declaration still names the wink
      // after it ends: what is measured is the animation itself, which has to
      // finish and leave the eye where the resting tile draws it.
      const ended = await tile.evaluate(async (figure, limit) => {
        const eye = figure.querySelector('.nono__eye:last-child');
        const running = eye.getAnimations().filter((one) => one.animationName === 'nono-wink');
        await Promise.race([Promise.all(running.map((one) => one.finished)), new Promise((done) => setTimeout(done, limit))]);
        return { scale: getComputedStyle(eye).scale, play: running.map((one) => one.playState).join(',') };
      }, winkMs * 2);
      if (ended.scale !== '1') fail(`a tap on the wink tile leaves an eye shut (${ended.scale})`);
      else if (/running/.test(ended.play)) fail(`a tap on the wink tile keeps the wink running (${ended.play})`);
      else console.log(`nono gallery: touch; the wink a tap asks for ends by itself (${ended.play || 'finished'}), and the eye rests open (${ended.scale})`);
    }
  }
  // A tap asks for the read the same way: a finger has no pointer to hover
  // with, so the glance has to come from the tap and end by itself.
  {
    const tile = touch.locator('.nono-settings__expression:has(.nono[data-read])');
    /* The gesture is watched from before the tap, for the same reason as the
       wink: read after the tap, a slow frame missed the turn entirely and the
       tile was reported as one that never moved. */
    await tile.evaluate((figure) => {
      const eyes = figure.querySelector('.nono__eyes');
      const record = { name: 'none', count: '0', moving: 'none', look: false };
      window.__nonoRead = record;
      const deadline = performance.now() + 4000;
      const sample = () => {
        if (performance.now() > deadline) return;
        const style = getComputedStyle(eyes);
        record.name = style.animationName;
        record.count = style.animationIterationCount;
        record.look = figure.hasAttribute('data-look') || record.look;
        if (style.transform !== 'none') { record.moving = style.transform; return; }
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await tile.tap();
    taps += 1;
    const readMs = await declaredSoon(touch, '.nono-settings__expression:has(.nono[data-read]) .nono__eyes');
    await waitOrFail(`the tap's read turn, within ${Math.round(readMs * 2)} ms of its declared read`, touch.waitForFunction(() => {
      const eyes = document.querySelector('.nono-settings__expression:has(.nono[data-read]) .nono__eyes');
      return !!eyes && getComputedStyle(eyes).animationName === 'nono-read' && window.__nonoRead?.moving !== 'none';
    }, null, { timeout: readMs * 2 }));
    const tapped = await tile.evaluate((figure) => {
      const style = getComputedStyle(figure.querySelector('.nono__eyes'));
      return { look: window.__nonoRead?.look ?? figure.hasAttribute('data-look'), name: style.animationName, count: style.animationIterationCount, moving: window.__nonoRead?.moving ?? style.transform };
    });
    if (!tapped.look) fail('a tap on the read tile does not ask it for the moment');
    else if (tapped.name !== 'nono-read') fail(`a tap on the read tile plays ${tapped.name}, not nono-read`);
    else if (tapped.count !== '1') fail(`a tap on the read tile plays its gesture ${tapped.count} times, not once`);
    else {
      const ended = await tile.evaluate(async (figure, limit) => {
        const eyes = figure.querySelector('.nono__eyes');
        const running = eyes.getAnimations().filter((one) => one.animationName === 'nono-read');
        await Promise.race([Promise.all(running.map((one) => one.finished)), new Promise((done) => setTimeout(done, limit))]);
        return { still: getComputedStyle(eyes).transform, play: running.map((one) => one.playState).join(',') };
      }, readMs * 2);
      if (ended.still !== 'none') fail(`a tap on the read tile leaves it moving (${ended.still})`);
      else if (/running/.test(ended.play)) fail(`a tap on the read tile keeps its gesture running (${ended.play})`);
      else console.log(`nono gallery: touch; a tap on the read tile reads once (${tapped.moving}) and ends by itself`);
    }
  }
  await touch.close();
} catch (error) {
  /* A declaration the probe needed and the page did not give stops the run
     where it is: every later wait is built on those times, so carrying on
     would measure less and say less than one clear line does. */
  fail(error?.unmeasurable
    ? `the catalogue stopped where it could not be read: ${short(error)}`
    : `the catalogue could not be opened (${short(error)})`);
}

await browser.close();

/* A catalogue that was never read, or a tap loop that found no tile to tap,
   ends with nothing to complain about: the floors say so. */
if (tilesRead < FLOOR.tiles) fail(`the catalogue was read with ${tilesRead} tiles in all, not the ${FLOOR.tiles} a real run gives`);
if (taps < FLOOR.taps) fail(`only ${taps} taps were measured of the ${FLOOR.taps} a real run makes`);
/* A section that skips because its selector is gone leaves fewer declarations
   read and no finding of its own: the floor is what says so. */
if (declaredReads < FLOOR.declarations) fail(`only ${declaredReads} declarations were read of the ${FLOOR.declarations} a real run reads`);
/* Every time read, once: a change of pace in the sheet is visible in the log
   before it fails a wait, and the run says what it waited on. */
if (declarations.size) {
  const read = [...declarations].map(([what, ms]) => `${what} ${Math.round(ms)} ms`).join('; ');
  console.log(`nono gallery: declarations read — ${read}`);
}

if (failures.length) {
  console.log(`nono gallery: ${failures.length} failure(s)`);
  for (const message of failures) console.log(`  ${message}`);
  process.exit(1);
}
console.log("nono gallery: every tile is still, the pointed one moves alone, a tap looks once, and neither lesser motion moves anything");
