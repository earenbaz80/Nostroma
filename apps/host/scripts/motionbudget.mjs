#!/usr/bin/env node
/**
 * Nostroma motion budget.
 *
 *   node scripts/motionbudget.mjs
 *
 * The plans ask for one thing about the scroll-driven effects that a static
 * audit cannot answer: what do they cost while you actually scroll? Six rules
 * are bound to the transcript's scroll timeline, and "it looks smooth" is not a
 * measurement.
 *
 * So this scrolls a real transcript twice — once as shipped, once with the
 * scroll-driven animations switched off — and compares compositor work. The
 * budget is 1.2x, taken from plan 15. A ratio rather than an absolute figure
 * because absolute times depend on the machine running the check.
 *
 * Requires the dev server and a loaded model: with no model the chat shows its
 * start screen, there is nothing to scroll and nothing to measure.
 */
import { chromium } from 'playwright-core';
import { requireChromium } from './browser.mjs';
import { envVar } from '../server/env-compat.mjs';

const BASE = envVar('URL') ?? 'http://localhost:5199';
const BUDGET = 1.2;

/**
 * Two earlier metrics are gone, both for the same reason: they saturated.
 *
 * The first compared p95 frame deltas. p95 sits at the 60fps cap in both runs,
 * so any cost that fits inside a frame read as free: it reported 1.000 between
 * the shipped page and a deliberately expensive effect.
 *
 * The second summed every rAF delta of a fixed scroll, which is wall clock
 * under the same cap (3.93 to 4.00 s on every run here). Measured on
 * 27 November 2026, with four messages on screen and the expensive probe
 * verifiably applied (`animationName: probe-expensive`, `timeline: --probe`),
 * it still read 0.996x: it can only move when frames are dropped.
 *
 * Main-thread counters do not see the cost either, measured the same day over
 * the same scroll through CDP Performance: Task 0.881x, Script 0.865x,
 * Layout 0.973x, RecalcStyle 1.027x. Blur and saturation are compositor work.
 *
 * What does see it is the compositor's own draw of each frame, from a CDP
 * trace: Display::DrawAndSwap measured 447.8 ms as shipped against 1301.2 ms
 * with the expensive probe on the same 239 frames, 2.905x. The frame count is
 * identical on both sides, so the total is work per frame rather than frames
 * per second.
 *
 * Tracing a shorter scroll was noisier than that: the same probe read 1.482x
 * on a 240-frame pass, because a per-pass total swings with whatever else the
 * process is doing. So every figure below is the median of three interleaved
 * passes of 480 frames, and each pass is printed.
 */
const TRACE_CATEGORIES = 'devtools.timeline,disabled-by-default-devtools.timeline,cc,gpu,viz,blink';

// Whichever of these the browser actually emits: a software-composited run
// draws through the display, a GPU-composited one swaps a surface.
const DRAW_EVENTS = ['Display::DrawAndSwap', 'DirectRenderer::DrawFrame', 'SkiaOutputSurfaceImplOnGpu::SwapBuffers', 'SkiaOutputSurfaceImpl::SwapBuffers'];

// Long enough to average out a slow frame, short enough to run in a minute.
const FRAMES = 480;
const PASSES = 3;

// The probe has to be visible in the metric before the metric may report a
// number. It measured 2.905x over 239 frames here; the floor leaves room for a
// slower machine while still being far above the noise the median smooths.
const PROBE_FLOOR = 1.5;

const PROBE_CSS = `@keyframes probe-expensive { from { filter: blur(0px); } to { filter: blur(24px) saturate(3); } }
  .st-msg, .st-bubble { scroll-timeline: --probe block; animation: probe-expensive linear both; animation-timeline: --probe; }`;

const NO_EFFECTS_CSS = `*, *::before, *::after { animation-timeline: none !important; animation-name: none !important; }`;

const executablePath = requireChromium();

if (!executablePath) {
  console.error('No cached Chromium found. Run `npm run shot -- x.png <url>` once to confirm the harness.');
  process.exit(2);
}

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });

const median = (xs) => {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/**
 * Scrolls the transcript and returns the frame deltas.
 *
 * Deliberately drives the scroll from inside the page on rAF: driving it over
 * the protocol would measure the round-trip rather than the rendering.
 */
async function scrollProfile(page, frames) {
  return page.evaluate(
    (count) =>
      new Promise((resolve) => {
        const el = document.querySelector('.main__body.chat');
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
    frames,
  );
}

/**
 * One scroll pass with the compositor traced, reduced to the draw total.
 *
 * The events are collected per pass and thrown away, so a pass is independent
 * of the one before it. Returns the total for the first draw event the browser
 * emits, its frame count, and the rAF side of the same pass for context.
 */
async function traceScroll(page, cdp) {
  const events = [];
  const collect = (e) => events.push(...e.value);
  cdp.on('Tracing.dataCollected', collect);
  const complete = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
  await cdp.send('Tracing.start', { categories: TRACE_CATEGORIES, transferMode: 'ReportEvents' });
  const pass = await scrollProfile(page, FRAMES);
  await cdp.send('Tracing.end');
  await complete;
  cdp.off('Tracing.dataCollected', collect);

  const totals = new Map();
  for (const e of events) {
    if (e.ph !== 'X' || typeof e.dur !== 'number') continue;
    const cur = totals.get(e.name) ?? { us: 0, n: 0 };
    cur.us += e.dur;
    cur.n += 1;
    totals.set(e.name, cur);
  }
  const name = DRAW_EVENTS.find((candidate) => (totals.get(candidate)?.n ?? 0) > 0) ?? null;
  const draw = name ? totals.get(name) : { us: 0, n: 0 };
  return {
    name,
    draw: draw.us / 1000,
    drawFrames: draw.n,
    frames: pass?.frames.length ?? 0,
    wall: pass?.frames.reduce((a, b) => a + b, 0) ?? 0,
  };
}

/**
 * Two sides, measured alternately so a machine that slows down halfway affects
 * both, and each pass has its own stylesheet so the probe or the switch-off is
 * in place for that pass alone.
 */
async function measureSides(page, cdp, sides) {
  const results = sides.map(() => []);
  // Round 0 is thrown away: the first pass of each side pays for a layer and a
  // trace that the later ones get free, and it read 1815ms against 1020ms for
  // the same side here.
  for (let round = 0; round <= PASSES; round++) {
    for (const side of sides) {
      let handle = null;
      if (side.css) {
        handle = await page.addStyleTag({ content: side.css });
        await page.waitForTimeout(150);
      }
      const run = await traceScroll(page, cdp);
      if (round === 0) side.discarded = run.draw;
      else results[sides.indexOf(side)].push(run);
      if (handle) await handle.evaluate((el) => el.remove());
    }
  }
  return sides.map((side, i) => ({ ...side, runs: results[i], median: median(results[i].map((r) => r.draw)) }));
}

const report = (side) =>
  `${side.label.padEnd(7)}: ${side.runs.map((r) => `${r.draw.toFixed(0)}ms`).join(', ')} over ${side.runs.map((r) => r.drawFrames).join('/')} frames -> median ${side.median.toFixed(0)}ms (discarded first pass ${side.discarded?.toFixed(0)}ms)`;

/**
 * Confirms the harness can see a cost at all, before trusting it to report one.
 *
 * This was written after the check passed while a deliberately expensive
 * effect — blur, saturation and scale bound to every message's scroll timeline
 * — was on the page, and the old metric did not move. A budget check that
 * cannot detect an effect it was handed is worse than no check: it reports
 * "within budget" with confidence it has not earned.
 */
async function canDiscriminate() {
  const page = await browser.newPage({ viewport: { width: 1512, height: 700 } });
  const cdp = await page.context().newCDPSession(page);
  await page.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await page.click('button.nav-new');
  await page.waitForTimeout(400);
  for (const m of ['write a paragraph about tides', 'and another about the moon']) {
    await page.fill('textarea', m);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(8000);
    await page.keyboard.press('Enter').catch(() => {});
    await page.waitForTimeout(3500);
  }
  await traceScroll(page, cdp); // warm up
  const sides = await measureSides(page, cdp, [
    { label: 'base', css: null },
    { label: 'probe', css: PROBE_CSS },
  ]);
  await page.close();
  return { base: sides[0], probe: sides[1] };
}

async function makeTranscript() {
  const page = await browser.newPage({ viewport: { width: 1512, height: 700 } });
  const cdp = await page.context().newCDPSession(page);
  await page.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await page.click('button.nav-new');
  await page.waitForTimeout(400);
  for (const m of ['write a paragraph about tides', 'and another about the moon', 'and one about the wind']) {
    await page.fill('textarea', m);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(8000);
    await page.keyboard.press('Enter').catch(() => {});
    await page.waitForTimeout(3500);
  }
  return { page, cdp };
}

/* ---- run ---------------------------------------------------------------- */

// First: can this harness see a cost at all? Without this the check would
// report "within budget" whether or not it was measuring anything.
const probe = await canDiscriminate();

if (!probe.base.runs[0]?.name) {
  console.log('compositor draw: the trace carried none of the draw events this check reads');
  console.log(`  (${DRAW_EVENTS.join(', ')}), so there is no compositor work to compare.`);
  console.log('\nmotion budget: NOT MEASURED - no compositor draw events in the trace');
  await browser.close();
  process.exit(3);
}

const probeRatio = probe.base.median > 0 ? probe.probe.median / probe.base.median : 0;

console.log(`self-check: known-expensive effect (${probe.base.runs[0].name}, ${FRAMES} frames per pass)`);
console.log(`  ${report(probe.base)}`);
console.log(`  ${report(probe.probe)} (${probeRatio.toFixed(3)}x)`);

if (probeRatio < PROBE_FLOOR) {
  console.log(`  the harness cannot see an effect that should cost ${PROBE_FLOOR}x or more, so it cannot`);
  console.log('  measure the real one either. Reporting nothing rather than passing.');
  console.log('\nmotion budget: NOT MEASURED - see plan 15');
  await browser.close();
  process.exit(3);
}
console.log('  detected, so the measurement below is meaningful\n');

const { page, cdp } = await makeTranscript();
const room = await page.evaluate(() => {
  const el = document.querySelector('.main__body.chat');
  return el ? el.scrollHeight - el.clientHeight : 0;
});

if (room < 200) {
  console.log(`motion budget: not enough transcript to scroll (${room}px) - skipped`);
  await browser.close();
  process.exit(0);
}

// warm up so the first pass is not paying for layout the later ones get free
await traceScroll(page, cdp);
const sides = await measureSides(page, cdp, [
  { label: 'shipped', css: null },
  { label: 'without', css: NO_EFFECTS_CSS },
]);
const [shipped, without] = sides;

await browser.close();

const ratio = without.median > 0 ? shipped.median / without.median : 0;

console.log(`scroll room           : ${Math.round(room)}px`);
console.log(`event measured        : ${shipped.runs[0].name}`);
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
