#!/usr/bin/env node
/**
 * Reading-measure check.
 *
 *   node scripts/measure.mjs
 *
 * Long-form reading wants 45–75 characters per line, and ~66 is the classic
 * target. This asserts the transcript stays inside that band at every content
 * font size the settings offer, in both normal and focus mode — the property
 * most likely to silently regress when a width or a padding changes.
 *
 * Note: `--ns-measure` is expressed in `ch`, but `ch` is the width of the "0"
 * glyph, which is narrower than average running text in proportional fonts. Measured
 * characters therefore run ~1.2× the ch value, which is why the assertion is on
 * the rendered result rather than on the token.
 *
 * Requires the dev server. Exits non-zero if any size falls outside 45–75.
 */
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { requireChromium } from './browser.mjs';
import { envVar } from '../server/env-compat.mjs';
import { waitForAttribute, waitForMissing, waitForScreen, waitForStyle, watchProgress } from './waits.mjs';

const BASE = envVar('URL') ?? 'http://localhost:5199';
const MIN = 45;
const MAX = 75;

const executablePath = requireChromium();

if (!executablePath) {
  console.error('No cached Chromium found.');
  process.exit(2);
}

/* Measured on this machine: the longest this probe goes without a line in a
   full green run is 1 s, between the sizes. The ceiling is 30 s, with room for a CI
   runner that is slower; a run that stops moving ends here with the last line
   it printed instead of waiting forever. */
watchProgress(30);

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1512, height: 1110 } });
/* First run opens the tour over the transcript; the probe drives focus mode itself. */
await page.addInitScript(() => localStorage.setItem('nostroma.app-tour.v1', 'done'));
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

/** Characters per line of assistant prose, measured from the rendered element. */
const measure = async () => {
  await page.locator('.ns-msg--assistant .ns-bubble p').first().scrollIntoViewIfNeeded();
  return page.evaluate(() => {
    const para = document.querySelector('.ns-msg--assistant .ns-bubble p');
    if (!para) return null;
    const fs = getComputedStyle(para).fontSize;
    const span = document.createElement('span');
    span.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:400 ${fs} var(--ns-font)`;
    span.textContent = 'abcdefghijklmnopqrstuvwxyz'.repeat(8);
    document.body.appendChild(span);
    const avg = span.getBoundingClientRect().width / 208;
    span.remove();
    return { chars: Math.round(para.getBoundingClientRect().width / avg), fontSize: fs };
  });
};

async function setSize(px) {
  await page.goto(`${BASE}/#/settings`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.ns-slider');
  // React tracks the previous value of a controlled input, so assigning .value
  // directly is ignored. Go through the native setter, then dispatch.
  await page.evaluate((value) => {
    const el = document.querySelector('.ns-slider');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, String(value));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, px);
  /* The setting took when the token the transcript reads says so; the wait says
     the property by name if it never does, so this can not pass vacuously. */
  await waitForStyle(page, '--ns-content-fs', `${px}px`);
}

/**
 * The transcript the measure is read from.
 *
 * It used to be typed and then answered: "read the readme", and six seconds of
 * waiting for a reply. That made a check about line length depend on an engine
 * and on whatever length the model chose, so on a machine with no model it could
 * only time out. The chat is seeded instead, and drawn by the same message
 * component an answer is drawn with: the width and the prose are the whole
 * subject of this check.
 *
 * It is written to the host, through the app's own transport and serialiser, and
 * not into the browser's storage: as soon as the host holds chats of its own the
 * app reads those and drops what the page had, so a chat seeded in localStorage
 * disappears between two reloads — which is exactly what happened to the first
 * version of this fixture.
 */
const CHAT_ID = 'measure-chat';
async function prepareConversation() {
  /* The app hydrates its chats from the host a moment after it starts; a chat
     written while that read is still in flight is overwritten by the list it
     brings back. The list's own answer is the condition. */
  const hydrated = page.waitForResponse(
    (answer) => answer.request().method() === 'GET' && new URL(answer.url()).pathname === '/api/chats',
    { timeout: 20000 },
  ).catch(() => null);
  await page.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.chat__inner', { timeout: 15000 });
  if (!(await hydrated)) throw new Error('the app never read its chats from the host');
  const saved = await page.evaluate(async (id) => {
    const [sync, persist] = await Promise.all([import('/src/lib/chat-sync.ts'), import('/src/lib/session-persist.ts')]);
    const at = new Date().toISOString();
    const answer = {
      id: `${id}-answer`,
      at,
      role: 'assistant',
      content: '## Reading\n\n' + 'A line of the answer, long enough to wrap, so the measure has something to read. '.repeat(6),
    };
    const session = { id, title: 'Measure', createdAt: at, updatedAt: at, messages: [answer], workspace: '' };
    const transport = sync.createHttpTransport();
    /* A chat left by an interrupted run is replaced rather than refused. */
    const existing = await transport.get(id).catch(() => null);
    await transport.put(id, persist.serializeSession(session), existing ? existing.rev : null);
    return true;
  }, CHAT_ID).catch((error) => String(error));
  if (saved !== true) throw new Error(`the chat could not be written to the host: ${saved}`);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForScreen(page, '.ns-msg--assistant .ns-bubble p');
}

/** The chat above is the probe's own: it goes when the run does, pass or fail. */
async function dropConversation() {
  await page.evaluate(async (id) => {
    const sync = await import('/src/lib/chat-sync.ts');
    await sync.createHttpTransport().remove(id);
  }, CHAT_ID).catch(() => { /* already gone, or the host went away */ });
}

const rows = [];
await prepareConversation();

for (const size of [10, 16, 22]) {
  await setSize(size);
  await page.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
  await waitForScreen(page, '.ns-msg--assistant .ns-bubble p');
  rows.push([`${size}px · normal`, await measure()]);

  await page.keyboard.press('Meta+Shift+F');
  await waitForAttribute(page, '.app', 'data-focus', 'true');
  rows.push([`${size}px · focus`, await measure()]);
  await page.keyboard.press('Escape');
  await waitForMissing(page, '.app[data-focus="true"]');
}

await dropConversation();
await browser.close();

let failures = 0;
/** Three sizes, normal and focus: a run that measured fewer is not a pass. */
const FLOOR = 6;
if (rows.length < FLOOR) {
  failures += 1;
  console.log(`  only ${rows.length} of the ${FLOOR} sizes and modes a real run measures were measured`);
}
console.log('reading measure (target 45–75 characters per line)\n');
for (const [label, m] of rows) {
  if (!m) {
    console.log(`  ${label.padEnd(16)} no prose found`);
    failures += 1;
    continue;
  }
  const ok = m.chars >= MIN && m.chars <= MAX;
  if (!ok) failures += 1;
  console.log(`  ${label.padEnd(16)} ${String(m.chars).padStart(3)} chars/line at ${m.fontSize}  ${ok ? 'PASS' : 'FAIL'}`);
}
if (errors.length) {
  failures += errors.length;
  console.log(`\n  page errors: ${errors.join('; ')}`);
}
console.log(failures ? `\nreading measure: ${failures} failure(s)` : '\nreading measure: every size inside the comfortable band');
process.exit(failures ? 1 : 0);
