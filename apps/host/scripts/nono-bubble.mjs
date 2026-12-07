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
 * Three lines is what the nine languages need today: the tallest is 73.14 px
 * (German, three lines) beside the oldest tips, which are three lines too. A
 * fourth line is a warning, not a style choice: the bubble sits above the
 * composer, and every line it gains is a line the conversation loses.
 */
import { chromium } from 'playwright-core';
import { envVar } from '../server/env-compat.mjs';
import { requireChromium } from './browser.mjs';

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
 *  waiting and a single one: the number on the face has to fit with one digit
 *  and with two. */
const STATES = ['pool', 'tight', 'cue', 'checks', 'waiting', 'one'];
const MAX_LINES = 3;
/** Enough clicks to see every tip once and meet the first one again. */
const CLICKS = 16;

const problems = [];
const fail = (where, message) => problems.push(`${where}: ${message}`);
const short = (error) => (error instanceof Error ? error.message.split('\n')[0] : String(error));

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
  if (count) {
    const range = document.createRange();
    range.selectNodeContents(count);
    const text = range.getBoundingClientRect();
    const badge = count.getBoundingClientRect();
    countFits = text.height > 0 && badge.height > 0
      && text.top >= badge.top - 0.5 && text.bottom <= badge.bottom + 0.5
      && text.left >= badge.left - 0.5 && text.right <= badge.right + 0.5;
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
    countFits,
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
  if (got.countFits === null && (state === 'waiting' || state === 'one')) fail(where, 'chats are waiting and the face shows no number');
  if (state === 'cue' && !got.label) fail(where, 'the cue about changed files has no action button');
  if (!got.aboveFace) fail(where, `the bubble holding “${got.text}” covers the face`);
}

if (!(await serverIsUp())) {
  console.error(`nono bubble: no dev server at ${BASE} — start it with npm run dev`);
  process.exit(2);
}

const browser = await chromium.launch({ executablePath: requireChromium(), headless: true });
let measured = 0;
let tallest = { height: 0 };
let highest = { top: Infinity };
let tipsSeen = 0;
const windows = [];
try {
  for (const windowSize of WINDOWS) {
    const size = `${windowSize.width}×${windowSize.height}`;
    let tallestHere = { height: 0 }, highestHere = { top: Infinity };
    for (const lang of LANGS) {
      for (const state of STATES) {
        const where = `${lang} · ${state} · ${size}`;
        const page = await browser.newPage({ viewport: windowSize });
        try {
          await page.goto(`${BASE}/nono-bubble.html?lang=${lang}&state=${state}`, { waitUntil: 'domcontentloaded' });
          await page.waitForSelector('.nono__face', { timeout: 20000 });
          await page.waitForTimeout(120);
          const seen = new Set();
          for (let click = 0; click < (state === 'pool' ? CLICKS : 1); click += 1) {
            await page.locator('.nono__face').click({ force: true });
            await page.waitForTimeout(60);
            const got = await page.evaluate(read);
            if (!got) { fail(where, `no bubble after click ${click + 1}`); break; }
            /* A tip says itself once per rotation: the second time a text comes
               back, every tip has been measured. */
            if (state === 'pool') {
              if (seen.has(got.text)) break;
              seen.add(got.text);
            }
            measured += 1;
            if (got.height > tallest.height) tallest = { height: got.height, where: `${lang} · ${state} · ${size}`, text: got.text };
            if (got.height > tallestHere.height) tallestHere = { height: got.height };
            if (got.top < highest.top) highest = { top: got.top, where: `${lang} · ${state} · ${size}`, window: windowSize.height };
            if (got.top < highestHere.top) highestHere = { top: got.top };
            judge(got, where, state);
          }
          if (state === 'pool') {
            if (seen.size < 2) fail(where, 'the tips’ rotation did not advance: only one text came out');
            if (lang === 'en') tipsSeen = Math.max(tipsSeen, seen.size);
          }
        } catch (error) {
          fail(where, `could not be measured: ${short(error)}`);
        } finally {
          await page.close();
        }
      }
    }
    windows.push({ size, tallest: tallestHere.height, highest: highestHere.top, height: windowSize.height });
  }
} finally {
  await browser.close();
}

for (const windowSize of windows) {
  console.log(`nono bubble: ${windowSize.size} — tallest ${windowSize.tallest} px, highest top ${windowSize.highest} px of ${windowSize.height}`);
}
console.log(`nono bubble: ${measured} bubbles measured; tallest ${tallest.height} px (${tallest.where ?? 'none'}), at most ${MAX_LINES} lines allowed`);
console.log(`nono bubble: highest top ${highest.top} px, in a ${highest.window} px window (${highest.where ?? 'none'})`);
console.log(`nono bubble: the rotation shows ${tipsSeen} tips in english`);
if (problems.length) {
  console.error(`nono bubble: ${problems.length} problems`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log('nono bubble: the bubble fits in every language and window measured');
