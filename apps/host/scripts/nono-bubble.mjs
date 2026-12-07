#!/usr/bin/env node
/**
 * Nono's bubble has to fit.
 *
 *   node scripts/nono-bubble.mjs
 *
 * Needs the dev server (`npm run dev`) and a cached Chromium (scripts/browser.mjs).
 * `NOSTROMA_URL` overrides http://localhost:5199. With no server it says so and
 * exits 2; it exits 1 when the bubble no longer fits, so it can gate `npm run
 * check`.
 *
 * The bubble is 264 px wide and its height is whatever the text needs, so a
 * longer string simply makes it taller: no rule says where it has to stop. A tip
 * long enough reaches past the top of a short window, and a narrow one leaves a
 * word or a button outside the box — and neither the component nor its tests can
 * see it, because a string of 90 characters renders as happily as one of 20.
 *
 * So this opens src/dev/nono-bubble.tsx — the real component over a composer,
 * with the app's own stylesheets and a seeded chat — once per language, window
 * and state, clicks the face the way a reader does, and measures the bubble the
 * browser drew. It fails when a text needs more than three lines, when the
 * bubble leaves the window or is clipped by an ancestor, and when the action
 * button (or the close button) is not fully inside the bubble.
 *
 * The badge the face draws for chats waiting is measured beside it: it has to
 * clear both eyes with one digit and with the two glyphs of `9+`, in every
 * window. It is drawn outside the button, so it can slide over the eyes without
 * anything else in the bubble noticing.
 *
 * A page that never reaches `data-ready` is asked for once more, and the retry
 * is counted: the run prints how many pages needed it and fails above two in a
 * hundred, because a dev server that stalls every page is not a slow page, and
 * the retry would otherwise hide it behind a green run that took twice as long.
 *
 * Three lines is what the nine languages need today: the tallest is 73.14 px
 * (German, three lines) beside the oldest tips, which are three lines too. A
 * fourth line is a warning, not a style choice: the bubble sits above the
 * composer, and every line it gains is a line the conversation loses.
 *
 * A page that says it is drawn and then throws fails its own run, except when
 * the error is the host answering that it has no engine: that is the page's
 * situation and not the bubble's defect (TOLERATED, below).
 *
 * Every wait here is a condition the page itself reports, never a clock: the
 * page sets `data-ready` from its own effect once the language's strings are in
 * and the first paint is committed, and every click is answered when another
 * text is on screen. Guessing at time instead measured a Spanish page's first
 * tip in English and then again translated — the same tip twice, so the count
 * moved between 504 and 506 — and a render that never came ended in a 20 s
 * timeout with no reason. A page that cannot boot now says why.
 */
import { chromium } from 'playwright-core';
import { envVar } from '../server/env-compat.mjs';
import { requireChromium } from './browser.mjs';
import { waitForFonts, waitForReady, waitForTextChange, watchProgress } from './waits.mjs';

const BASE = envVar('URL') ?? 'http://localhost:5199';
const LANGS = ['en', 'es', 'pt', 'fr', 'de', 'ja', 'zh', 'ru', 'ko'];
/** A desktop, a short laptop, a phone and the smallest window worth drawing in. */
const WINDOWS = [
  { width: 1180, height: 1000 },
  { width: 1024, height: 560 },
  { width: 390, height: 700 },
  { width: 320, height: 420 },
];
/** The tips' rotation, the context almost full, the files an answer changed, a
 *  failed check (the one cue with three buttons beside the close), two chats
 *  waiting, a single one and ten: the number on the face has to fit and clear
 *  the eyes with one digit and with the two glyphs of `9+`. */
const STATES = ['pool', 'tight', 'cue', 'checks', 'waiting', 'one', 'many'];
const MAX_LINES = 3;
/** What the seeded state has to make the face count: the badge is read, not assumed. */
const COUNTED = { one: '1', waiting: '2', many: '9+' };
/**
 * What a page may still say after it said it was drawn.
 *
 * The probe can be pointed at the dev server, where no host answers, or at a
 * host with no engine loaded: both are a page that draws its bubble while the
 * rest of the app is unavailable, and the engine's own words are the host's
 * answer, not a defect in what is measured. Every other uncaught error after
 * `data-ready` fails the page it came from, because a bubble measured on a page
 * that threw was measured on a page that was not working.
 */
const TOLERATED = [/The engine is not running/i, /Load a model before applying settings/i];
/**
 * What a real run measures, so a run that measures nothing cannot pass.
 *
 * The pages are the matrix itself: one per language, state and window (9 × 7 ×
 * 4 = 252). The bubbles are the count this build gave (540: nine tips in the
 * pool and one per other state, per page); a pool that loses a tip, or a page
 * that stops answering, drops below it and fails here instead of leaving a
 * shorter run looking green.
 */
const FLOOR = { pages: LANGS.length * STATES.length * WINDOWS.length, bubbles: 540 };
/**
 * How many pages of the run may need the second load.
 *
 * The retry is for the roughly one page in two hundred that stalls on its way up
 * under a loaded machine. A dev server that makes every page stall is not a slow
 * page: the retry would hide it, and the run would stay green while taking twice
 * as long. Two in a hundred leaves the occasional unlucky page alone and fails
 * the pattern.
 */
const RETRY_SHARE = 0.02;
/** Enough clicks to see every tip once and meet the first one again. */
const CLICKS = 16;

const problems = [];
const fail = (where, message) => problems.push(`${where}: ${message}`);
const short = (error) => (error instanceof Error ? error.message.split('\n')[0] : String(error));

/**
 * Open the page and wait for its own word that it booted.
 *
 * One page in two hundred can stall on its way up under a loaded machine and
 * never reach the effect that says `data-ready`. That page says nothing about
 * the bubble, so the same load is asked once more with the same deadline; a page
 * that boots into an error is not asked again, because a broken page is broken
 * twice and the reason it gave is the answer. A second load that also stalls
 * throws the reason, not a bare timeout.
 */
async function bootBubble(page, url, errors) {
  for (let load = 1; ; load += 1) {
    errors.length = 0;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    /* A hidden page throttles its own timers and never paints promptly; in
       front, it is the page the reader would see. */
    await page.bringToFront();
    try {
      await waitForReady(page, { errors });
      /* Which load answered: the run counts the pages that needed the second. */
      return load;
    } catch (error) {
      const said = await page.evaluate(() => document.documentElement.dataset.ready ?? null).catch(() => null);
      if (said === 'error') throw new Error(short(error));
      if (load === 2) throw new Error(`${short(error)} (after two loads)`);
      await page.goto('about:blank');
    }
  }
}

/** Whether the dev server answers at all: with none, there is nothing to measure. */
async function serverIsUp() {
  try {
    const answer = await fetch(BASE, { signal: AbortSignal.timeout(5000) });
    return answer.ok || answer.status < 500;
  } catch {
    return false;
  }
}

/**
 * Everything the check reads, from the browser's own boxes.
 *
 * `lines` is the text's own height over the line height the page computed, so a
 * stylesheet change that makes the type taller is measured, not assumed. The
 * ancestor walk repeats what the bubble would be cut by: a box that looks right
 * inside an `overflow: hidden` column is still not a bubble anyone can read.
 */
const read = () => {
  const tip = document.querySelector('.nono__tip');
  if (!tip) return null;
  const face = document.querySelector('.nono__face');
  const span = tip.querySelector(':scope > span');
  const act = tip.querySelector('.nono__act');
  const close = tip.querySelector('.nono__close');
  const box = tip.getBoundingClientRect();
  const faceBox = face.getBoundingClientRect();
  const style = getComputedStyle(span);
  const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.55;
  const textBox = span.getBoundingClientRect();
  const actionBox = act?.getBoundingClientRect() ?? null;
  const closeBox = close?.getBoundingClientRect() ?? null;
  /* A button squeezed by its neighbours breaks its label into one word a line:
     the box still fits, so no other measure sees it. The text's own line boxes
     do — one rectangle per line it was wrapped onto. */
  /* The number on the face is a badge of its own; a line box taller than the
     badge cut the digit top and bottom, which the bubble's own measures never
     saw. */
  const count = document.querySelector('.nono__count');
  let countFits = null;
  let countClear = null;
  let countGap = null;
  if (count) {
    const range = document.createRange();
    range.selectNodeContents(count);
    const text = range.getBoundingClientRect();
    const badge = count.getBoundingClientRect();
    countFits = text.height > 0 && badge.height > 0
      && text.top >= badge.top - 0.5 && text.bottom <= badge.bottom + 0.5
      && text.left >= badge.left - 0.5 && text.right <= badge.right + 0.5;
    /* The badge sits outside the button, on the face's edge: the eyes are drawn
       inside it, so the two only meet if the badge slides over them. Distance
       is measured on both axes, so a badge beside the eyes and one above them
       both count as apart. */
    const eyes = [...document.querySelectorAll('.nono__eye')]
      .map((eye) => eye.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0);
    if (eyes.length && badge.width > 0 && badge.height > 0) {
      const apart = (one, other) => Math.hypot(
        Math.max(0, one.left - other.right, other.left - one.right),
        Math.max(0, one.top - other.bottom, other.top - one.bottom),
      );
      countGap = +Math.min(...eyes.map((eye) => apart(badge, eye))).toFixed(2);
      countClear = countGap > 0.5;
    }
  }
  const wrappedActions = [...tip.querySelectorAll('.nono__act, .nono__later')]
    .filter((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return [...range.getClientRects()].filter((box) => box.width > 0 && box.height > 0).length > 1;
    })
    .map((el) => el.textContent.trim());
  const inside = (inner, outer) => !!inner && inner.left >= outer.left - 0.5 && inner.top >= outer.top - 0.5 && inner.right <= outer.right + 0.5 && inner.bottom <= outer.bottom + 0.5;
  let clipped = false;
  for (let el = tip.parentElement; el; el = el.parentElement) {
    const parentStyle = getComputedStyle(el);
    if (parentStyle.overflow === 'visible' && parentStyle.overflowX === 'visible' && parentStyle.overflowY === 'visible') continue;
    if (!inside(box, el.getBoundingClientRect())) { clipped = true; break; }
  }
  return {
    text: span.textContent.trim(),
    label: act ? act.textContent.trim() : null,
    width: +box.width.toFixed(2),
    height: +box.height.toFixed(2),
    top: +box.top.toFixed(2),
    lines: Math.round(textBox.height / lineHeight),
    textOverflows: span.scrollWidth > span.clientWidth + 1,
    boxOverflows: tip.scrollWidth > tip.clientWidth + 1 || tip.scrollHeight > tip.clientHeight + 1,
    clipped,
    inWindow: box.top >= 0 && box.left >= 0 && box.right <= innerWidth + 0.5 && box.bottom <= innerHeight + 0.5,
    windowHeight: innerHeight,
    aboveFace: box.bottom <= faceBox.top + 0.5,
    actionInside: actionBox ? inside(actionBox, box) : null,
    actionOverflows: act ? act.scrollWidth > act.clientWidth + 1 : null,
    closeInside: closeBox ? inside(closeBox, box) : null,
    count: count ? count.textContent.trim() : null,
    countFits,
    countClear,
    countGap,
    wrappedActions,
  };
};

/** Every way a measured bubble fails the check, as sentences for the report. */
function judge(got, where, state) {
  if (got.lines > MAX_LINES) fail(where, `“${got.text}” needs ${got.lines} lines; at most ${MAX_LINES} is what the bubble can hold`);
  if (got.textOverflows) fail(where, `“${got.text}” overflows its line box`);
  if (got.boxOverflows) fail(where, `“${got.text}” overflows the bubble's box`);
  if (got.clipped) fail(where, `an ancestor clips the bubble holding “${got.text}”`);
  if (!got.inWindow) fail(where, `the bubble holding “${got.text}” leaves the window (top ${got.top} px, ${got.height} px tall, in ${got.windowHeight} px)`);
  if (got.actionInside === false) fail(where, `the action “${got.label}” is not fully inside the bubble`);
  if (got.actionOverflows) fail(where, `the action “${got.label}” has its label cut`);
  if (got.closeInside === false) fail(where, 'the close button is not fully inside the bubble');
  for (const label of got.wrappedActions) fail(where, `the button “${label}” broke its words onto more than one line`);
  if (got.countFits === false) fail(where, 'the number on the face is cut by its own badge');
  if (got.countFits === null && state in COUNTED) fail(where, 'chats are waiting and the face shows no number');
  if (state in COUNTED && got.count !== COUNTED[state]) {
    fail(where, `the face shows ${got.count ?? 'no number'} with ${state} waiting, not ${COUNTED[state]}`);
  }
  if (got.countClear === false) fail(where, `the badge "${got.count}" is on the eyes (${got.countGap} px apart)`);
  if (state === 'cue' && !got.label) fail(where, 'the cue about changed files has no action button');
  if (!got.aboveFace) fail(where, `the bubble holding “${got.text}” covers the face`);
}

if (!(await serverIsUp())) {
  console.error(`nono bubble: no dev server at ${BASE} — start it with npm run dev`);
  process.exit(2);
}

/* Measured on this machine, with the per-window line the run now prints: the
   longest silence is the first window, 19.9 s from the start, and 17.4–17.8 s
   between window lines on a 74 s run. The ceiling is 60 s, three times that,
   with room for a CI runner that is slower; a run that stops moving ends here
   with the last line it printed instead of waiting forever. */
watchProgress(60);

const browser = await chromium.launch({ executablePath: requireChromium(), headless: true });
/** How many texts the rotation showed on each page: the pool is the same pool
 *  everywhere, so a page that shows one more measured a tip twice. */
const rotations = new Map();
let measured = 0;
let tallest = { height: 0 };
let highest = { top: Infinity };
let closest = { gap: Infinity };
let tipsSeen = 0;
let pages = 0;
let retried = 0;
const windows = [];
try {
  for (const windowSize of WINDOWS) {
    const size = `${windowSize.width}×${windowSize.height}`;
    let tallestHere = { height: 0 }, highestHere = { top: Infinity };
    for (const lang of LANGS) {
      for (const state of STATES) {
        const where = `${lang} · ${state} · ${size}`;
        const page = await browser.newPage({ viewport: windowSize });
        /* What the page said on its way up: a boot that fails names its reason
           instead of leaving the wait to expire in silence. The uncaught ones
           are kept apart, because after `data-ready` any of them is a crash the
           run has to report. */
        const pageErrors = [];
        const crashes = [];
        page.on('pageerror', (error) => { const said = short(error); pageErrors.push(said); crashes.push(said); });
        page.on('console', (message) => { if (message.type() === 'error') pageErrors.push(message.text()); });
        try {
          const loads = await bootBubble(page, `${BASE}/nono-bubble.html?lang=${lang}&state=${state}`, pageErrors);
          /* The page booted: errors up to here are the boot's business, and the
             retry has already cleared them. */
          const crashedAtBoot = crashes.length;
          pages += 1;
          if (loads > 1) retried += 1;
          /* Text is what gets measured, so the fonts it is measured in have to be
             the ones the reader gets. */
          await waitForFonts(page);
          const seen = new Set();
          let previous = null;
          for (let click = 0; click < (state === 'pool' ? CLICKS : 1); click += 1) {
            await page.locator('.nono__face').click({ force: true });
            /* A click is answered when another text is on screen: that is the
               condition, whether it arrives in 60 ms or in a second. */
            await waitForTextChange(page, '.nono__tip > span', previous, { timeout: 20000 });
            const got = await page.evaluate(read);
            if (!got) { fail(where, `no bubble after click ${click + 1}`); break; }
            /* A tip says itself once per rotation: the second time a text comes
               back, every tip has been measured. */
            if (state === 'pool') {
              if (seen.has(got.text)) break;
              seen.add(got.text);
            }
            previous = got.text;
            measured += 1;
            if (got.height > tallest.height) tallest = { height: got.height, where: `${lang} · ${state} · ${size}`, text: got.text };
            if (got.height > tallestHere.height) tallestHere = { height: got.height };
            if (got.top < highest.top) highest = { top: got.top, where: `${lang} · ${state} · ${size}`, window: windowSize.height };
            if (got.top < highestHere.top) highestHere = { top: got.top };
            if (got.countGap !== null && got.countGap < closest.gap) closest = { gap: got.countGap, where };
            judge(got, where, state);
          }
          if (state === 'pool') {
            if (seen.size < 2) fail(where, 'the tips’ rotation did not advance: only one text came out');
            rotations.set(where, seen.size);
            if (lang === 'en') tipsSeen = Math.max(tipsSeen, seen.size);
          }
          /* Nothing may throw once the page says it is drawn: the bubble was
             measured on a page that worked, and a crash after that is a defect
             the heights and the badge never see. */
          for (const said of crashes.slice(crashedAtBoot)) {
            if (TOLERATED.some((one) => one.test(said))) continue;
            fail(where, `a page error after data-ready: ${said}`);
          }
        } catch (error) {
          fail(where, `could not be measured: ${short(error)}`);
        } finally {
          await page.close();
        }
      }
    }
    windows.push({ size, tallest: tallestHere.height, highest: highestHere.top, height: windowSize.height });
    /* One line per window: the run says where it is, so the watchdog above can
       tell a slow window from a stopped run instead of hearing nothing until
       the end. The numbers are the run's own totals so far. */
    console.log(`nono bubble: ${size} measured — ${measured} bubbles over ${pages} pages so far`);
  }
  for (const windowSize of WINDOWS) await atLeftEdge(windowSize);
} finally {
  await browser.close();
}

/**
 * The face dragged to the chat's left edge.
 *
 * The count's chip hangs outside the face, on the side the face is on (see
 * `.nono__count` in nono.css), so an edge that stops at the face's own border
 * leaves the chip past the window: at 320 px the `9+` chip read −19 px. The
 * drag below goes past the edge on purpose, the clamp is what has to stop both
 * the face and the chip, and the chip is read where it landed. Nothing the run
 * already measures changes: this is its own page, its own drag and its own line.
 */
async function atLeftEdge(windowSize) {
  const size = `${windowSize.width}×${windowSize.height}`;
  const where = `en · many · ${size} · at the left edge`;
  const page = await browser.newPage({ viewport: windowSize });
  try {
    await page.goto(`${BASE}/nono-bubble.html?lang=en&state=many`, { waitUntil: 'domcontentloaded' });
    await waitForReady(page);
    const box = await page.locator('.nono__face').boundingBox();
    if (!box) {
      fail(where, 'the face has no box, so it could not be dragged');
      return;
    }
    /* A real drag: the face is grabbed where it is and pulled past the window's
       left edge, so the clamp — not the pointer — decides where it stops. */
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(0, y, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelector('.nono')?.dataset.side === 'left');
    const edge = await page.evaluate(() => {
      const count = document.querySelector('.nono__count');
      const face = document.querySelector('.nono__face');
      if (!count || !face) return null;
      const chip = count.getBoundingClientRect();
      return {
        left: +chip.left.toFixed(2),
        right: +chip.right.toFixed(2),
        width: +chip.width.toFixed(2),
        window: window.innerWidth,
      };
    });
    if (!edge) fail(where, 'the face draws no count, so the chip could not be read');
    else if (edge.left < 0) fail(where, `the chip starts ${edge.left} px left of the window (it is ${edge.width} px wide)`);
    else if (edge.right > edge.window) fail(where, `the chip ends ${+(edge.right - edge.window).toFixed(2)} px past the window`);
    else console.log(`nono bubble: at the left edge in a ${size} window, the chip stays inside (${edge.left}–${edge.right} px of ${edge.window})`);
  } catch (error) {
    fail(where, `could not be measured: ${short(error)}`);
  } finally {
    await page.close();
  }
}

/* A tip counted twice (the page's own English, then the translation) shows up
   here and nowhere else the check reads: the heights all still fit. */
const sizes = [...new Set(rotations.values())];
if (sizes.length > 1) {
  const examples = [...rotations].filter(([, size]) => size !== sizes[0]).slice(0, 3).map(([where, size]) => `${where} showed ${size}`);
  fail('the tips’ rotation', `different pages showed ${sizes.join(' and ')} texts (${examples.join(', ')}); it is one pool for all of them`);
}
for (const windowSize of windows) {
  console.log(`nono bubble: ${windowSize.size} — tallest ${windowSize.tallest} px, highest top ${windowSize.highest} px of ${windowSize.height}`);
}
console.log(`nono bubble: ${measured} bubbles measured over ${pages} pages; tallest ${tallest.height} px (${tallest.where ?? 'none'}), at most ${MAX_LINES} lines allowed`);
console.log(`nono bubble: highest top ${highest.top} px, in a ${highest.window} px window (${highest.where ?? 'none'})`);
console.log(`nono bubble: the count's badge clears the eyes by ${closest.gap} px at its closest (${closest.where ?? 'no badge measured'})`);
console.log(`nono bubble: ${retried} of ${pages} pages needed a second load (${(pages ? (retried / pages) * 100 : 0).toFixed(1)}%)`);
console.log(`nono bubble: the rotation shows ${tipsSeen} tips in english`);
/* The floors a real run gives. A loop that never ran, or a page that answered
   with no tip, would leave a shorter run that still ended without a problem. */
if (pages < FLOOR.pages) fail('the pages', `only ${pages} of the ${FLOOR.pages} pages a real run opens were measured`);
if (measured < FLOOR.bubbles) fail('the bubbles', `only ${measured} of the ${FLOOR.bubbles} bubbles a real run measures; a run that measures less is not a pass`);
/* The retry has a ceiling: above it, the dev server is failing as a whole and
   the second load is covering that up, not recovering one unlucky page. */
if (pages > 0 && retried / pages > RETRY_SHARE) {
  fail('the boot', `${retried} of ${pages} pages needed a second load (${((retried / pages) * 100).toFixed(1)}%), above the ${(RETRY_SHARE * 100).toFixed(0)}% a real run allows`);
}
if (problems.length) {
  console.error(`nono bubble: ${problems.length} problems`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log('nono bubble: the bubble fits in every language and window measured');
