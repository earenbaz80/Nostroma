#!/usr/bin/env node
/**
 * Nostroma motion budget.
 *
 *   node scripts/motionbudget.mjs
 *
 * What do the scroll-driven effects cost while you scroll? This scrolls one
 * screen twice — once as shipped, once with those animations switched off — and
 * compares the compositor's own draw of each frame. The budget is 1.2x, taken
 * from plan 15. A ratio rather than an absolute figure because absolute times
 * depend on the machine running the check.
 *
 * Earlier metrics saturated and are not coming back: p95 frame deltas sit at
 * the 60fps cap, summing rAF deltas is wall clock under the same cap (it read
 * 0.996x against a deliberately expensive effect), and main-thread counters do
 * not see the cost either. apps/host/docs/BACKLOG.md keeps those numbers.
 *
 * Measures the screen that mounts the header hairline, which is the only
 * scroll-driven effect left in the app. Set MOTION_ROUTE to measure another
 * hash route. Requires the dev server; the screen must scroll, and the check
 * says so rather than reporting a ratio over a page that does not move.
 */
import { chromium } from 'playwright-core';
import { requireChromium } from './browser.mjs';
import { envVar } from '../server/env-compat.mjs';

const BASE = envVar('URL') ?? 'http://localhost:5199';
const BUDGET = 1.2;

// The monitor screen mounts the header hairline and scrolls 745px at 1512x700;
// the conversation view mounts no scroll-driven effect at all.
const ROUTE = envVar('MOTION_ROUTE') ?? '#/monitor';

// The compositor drawing one frame, in a software-composited run. A run that
// does not emit it reports NOT MEASURED rather than switching to an event this
// check has never validated.
const DRAW_EVENT = 'Display::DrawAndSwap';
const TRACE_CATEGORIES = 'devtools.timeline,disabled-by-default-devtools.timeline,cc,gpu,viz,blink';

// When the expected event is missing, what else in the trace could be the frame
// draw. Only used to print a shortlist, never to measure.
const DRAW_LIKE = /draw|swap|present|composit|paint|raster/i;

// Long enough to average out a slow frame, short enough to run in a minute.
const FRAMES = 480;
const PASSES = 3;

// The probe has to be visible in the metric before the metric may report a
// number. It measured 1.741x to 1.797x here; the floor leaves room for a slower
// machine while staying far above the noise the median smooths.
const PROBE_FLOOR = 1.5;

const PROBE_CSS = `@keyframes probe-expensive { from { filter: blur(0px); } to { filter: blur(24px) saturate(3); } }
  .main__body > * { animation: probe-expensive linear both; animation-timeline: --transcript; }`;

/**
 * Marks every element and pseudo-element bound to a scroll timeline, and says
 * which animations they carry.
 *
 * Read from the DOM rather than listed here, so the switch-off below and the
 * "is there anything to measure" check are the same fact read once, and a rule
 * added later is measured instead of silently running on both sides.
 */
const markScrollAnimations = () => {
  const marked = [];
  for (const el of document.querySelectorAll('body *')) {
    for (const pseudo of ['self', 'before', 'after']) {
      const style = pseudo === 'self' ? getComputedStyle(el) : getComputedStyle(el, `::${pseudo}`);
      const timeline = style.animationTimeline;
      if (!timeline || timeline === 'auto' || timeline === 'none') continue;
      const name = style.animationName.trim();
      if (name === 'none') continue;
      el.setAttribute(`data-mb-${pseudo}`, '');
      marked.push(name);
    }
  }
  return marked;
};

// Only the scroll-driven animations, which is what the budget is about. This
// used to switch every animation off, and then the ratio measured the brand
// LED's animated drop-shadow instead: attributing the four scroll rules one by
// one on 27 November 2026 gave 508ms against 510ms with every animation off,
// while the LED alone cost 874ms against the same 510ms.
const NO_EFFECTS_CSS = `[data-mb-self], [data-mb-before]::before, [data-mb-after]::after { animation: none !important; }`;

const browser = await chromium.launch({ executablePath: requireChromium(), args: ['--no-sandbox'] });

const median = (xs) => {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/**
 * Scrolls the screen's body and returns the frame deltas.
 *
 * Deliberately drives the scroll from inside the page on rAF: driving it over
 * the protocol would measure the round-trip rather than the rendering.
 */
async function scrollProfile(page) {
  return page.evaluate(
    (count) =>
      new Promise((resolve) => {
        const el = document.querySelector('.main__body');
        if (!el) return resolve(null);
        const deltas = [];
        let last = performance.now();
        const started = last;
        let dir = 1;
        const step = () => {
          const now = performance.now();
          deltas.push(now - last);
          last = now;
          // sweep down then up, so both directions are represented
          el.scrollTop += dir * 24;
          if (el.scrollTop <= 0) dir = 1;
          if (el.scrollTop >= el.scrollHeight - el.clientHeight) dir = -1;
          if (deltas.length < count) requestAnimationFrame(step);
          else resolve({ frames: deltas.slice(5), wall: performance.now() - started });
        };
        requestAnimationFrame(step);
      }),
    FRAMES,
  );
}

/**
 * One scroll pass with the compositor traced, reduced to the draw total.
 *
 * The events are collected per pass and thrown away, so a pass is independent
 * of the one before it. The rAF side of the same pass is kept for context.
 */
async function traceScroll(page, cdp) {
  const events = [];
  const collect = (e) => events.push(...e.value);
  cdp.on('Tracing.dataCollected', collect);
  const complete = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
  await cdp.send('Tracing.start', { categories: TRACE_CATEGORIES, transferMode: 'ReportEvents' });
  const pass = await scrollProfile(page);
  await cdp.send('Tracing.end');
  await complete;
  cdp.off('Tracing.dataCollected', collect);

  let draw = 0;
  let drawFrames = 0;
  for (const e of events) {
    if (e.name !== DRAW_EVENT || e.ph !== 'X' || typeof e.dur !== 'number') continue;
    draw += e.dur;
    drawFrames += 1;
  }

  // A browser that composites on the GPU may draw through an event this check
  // does not read. The pass is then thrown away, but its events are still here,
  // so list the ones that could be the frame draw instead of leaving the reader
  // with a name that was not in the trace at all.
  let candidates = [];
  if (drawFrames === 0) {
    const totals = new Map();
    for (const e of events) {
      if (e.ph !== 'X' || typeof e.dur !== 'number' || !DRAW_LIKE.test(e.name)) continue;
      const cur = totals.get(e.name) ?? { n: 0, us: 0 };
      cur.n += 1;
      cur.us += e.dur;
      totals.set(e.name, cur);
    }
    candidates = [...totals]
      .map(([name, v]) => ({ name, n: v.n, ms: v.us / 1000 }))
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 12);
  }

  return {
    draw: draw / 1000,
    drawFrames,
    candidates,
    frames: pass?.frames.length ?? 0,
    wall: pass?.frames.reduce((a, b) => a + b, 0) ?? 0,
  };
}

/**
 * Two sides, measured alternately so a machine that slows down halfway affects
 * both, each pass with its own stylesheet so the probe or the switch-off is in
 * place for that pass alone.
 *
 * The first round is thrown away: it pays for a layer and a trace the later
 * ones get free, and it read 1815ms against 1020ms for the same side here.
 */
async function compareSides(page, cdp, sides) {
  const runs = sides.map(() => []);
  const discarded = sides.map(() => 0);
  for (let round = 0; round <= PASSES; round++) {
    for (let i = 0; i < sides.length; i++) {
      const handle = sides[i].css ? await page.addStyleTag({ content: sides[i].css }) : null;
      if (handle) await page.waitForTimeout(150);
      const run = await traceScroll(page, cdp);
      if (round === 0) discarded[i] = run.draw;
      else runs[i].push(run);
      if (handle) await handle.evaluate((el) => el.remove());
    }
  }
  return sides.map((side, i) => ({ ...side, runs: runs[i], discarded: discarded[i], median: median(runs[i].map((r) => r.draw)) }));
}

const report = (side) =>
  `${side.label.padEnd(7)}: ${side.runs.map((r) => `${r.draw.toFixed(0)}ms`).join(', ')} over ${side.runs.map((r) => r.drawFrames).join('/')} frames -> median ${side.median.toFixed(0)}ms (discarded first pass ${side.discarded.toFixed(0)}ms)`;

/** The screen this check measures, and the session its passes are traced on. */
async function openScreen() {
  const page = await browser.newPage({ viewport: { width: 1512, height: 700 } });
  const cdp = await page.context().newCDPSession(page);
  await page.goto(`${BASE}/${ROUTE}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  return { page, cdp };
}

/* ---- run ---------------------------------------------------------------- */

// First: can this harness see a cost at all? It was written after the check
// passed while a deliberately expensive effect was on the page and the old
// metric did not move. A check that cannot detect an effect it was handed
// reports "within budget" with confidence it has not earned.
const probe = await openScreen();
const [base, expensive] = await compareSides(probe.page, probe.cdp, [
  { label: 'base', css: null },
  { label: 'probe', css: PROBE_CSS },
]);
await probe.page.close();

if (base.runs[0].drawFrames === 0) {
  console.log(`compositor draw: the trace carried no ${DRAW_EVENT}, so there is no compositor work to compare.`);
  const candidates = base.runs[0].candidates;
  if (candidates.length) {
    console.log('\ndraw-like events in that pass, by total time:');
    for (const e of candidates) console.log(`  ${e.name} - ${e.n} events, ${e.ms.toFixed(1)}ms`);
    console.log(`\nIf one of these draws the frame, set DRAW_EVENT to it and check the probe still`);
    console.log(`costs ${PROBE_FLOOR}x or more before trusting any number it reports.`);
  } else {
    console.log('\nno event in that pass had draw, swap, present, compositor, paint or raster in its name.');
  }
  console.log('\nmotion budget: NOT MEASURED - no compositor draw events in the trace');
  await browser.close();
  process.exit(3);
}

const probeRatio = base.median > 0 ? expensive.median / base.median : 0;

console.log(`self-check: known-expensive effect (${DRAW_EVENT}, ${FRAMES} frames per pass)`);
console.log(`  ${report(base)}`);
console.log(`  ${report(expensive)} (${probeRatio.toFixed(3)}x)`);

if (probeRatio < PROBE_FLOOR) {
  console.log(`  the harness cannot see an effect that should cost ${PROBE_FLOOR}x or more, so it cannot`);
  console.log('  measure the real one either. Reporting nothing rather than passing.');
  console.log('\nmotion budget: NOT MEASURED - see plan 15');
  await browser.close();
  process.exit(3);
}
console.log('  detected, so the measurement below is meaningful\n');

const { page, cdp } = await openScreen();
// Screens that fill from the host's data can be a viewport tall for a moment
// after load, so the room is given ten seconds to appear before giving up.
const spare = () =>
  page.evaluate(() => {
    const el = document.querySelector('.main__body');
    return el ? el.scrollHeight - el.clientHeight : 0;
  });
let room = 0;
for (let i = 0; i < 40 && room < 200; i++) {
  room = await spare();
  if (room < 200) await page.waitForTimeout(250);
}

if (room < 200) {
  console.log(`motion budget: not enough to scroll on ${ROUTE} (${room}px) - skipped`);
  await browser.close();
  process.exit(0);
}

// Without this the two sides can be the same page, and the ratio reads 1.0 with
// confidence it has not earned: on 27 November 2026 the transcript view mounted
// none of the scroll effects and the 1.0x it printed was exactly that.
const marked = await page.evaluate(markScrollAnimations);

if (!marked.length) {
  console.log('no scroll-driven effect is mounted on this page, so scrolling it with and');
  console.log('without them would compare two identical pages.');
  console.log('\nmotion budget: NOT MEASURED - nothing to measure');
  await browser.close();
  process.exit(3);
}
console.log(`scroll-driven effects compared: ${[...new Set(marked)].join(', ')}\n`);

const [shipped, without] = await compareSides(page, cdp, [
  { label: 'shipped', css: null },
  { label: 'without', css: NO_EFFECTS_CSS },
]);
await browser.close();

const ratio = without.median > 0 ? shipped.median / without.median : 0;

console.log(`scroll room           : ${Math.round(room)}px`);
console.log(`frames                : ${shipped.runs[0].frames} rAF (${Math.round(shipped.runs[0].wall)}ms as shipped), ${without.runs[0].frames} rAF (${Math.round(without.runs[0].wall)}ms without)`);
console.log(`compositor draw       : ${report(shipped)}`);
console.log(`                      : ${report(without)}`);
console.log(`ratio                 : ${ratio.toFixed(3)}x (budget ${BUDGET}x)`);

if (!(ratio > 0)) {
  console.log('\nmotion budget: NOT MEASURED - the without-effects pass drew nothing to compare against');
  process.exit(3);
}

if (ratio > BUDGET) {
  console.log(`\nmotion budget: FAIL - scroll-driven effects cost ${ratio.toFixed(2)}x, over the ${BUDGET}x budget`);
  process.exit(1);
}
console.log('\nmotion budget: within budget');
