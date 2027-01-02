// Nono is the assistant beside the composer: two eyes whose expression says what
// the chat is doing, and a tip on click. A wrong mood would speak for the app
// while it is idle or hide a failed reply.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

/* Nono reads the store for the chat and the project; the store watches the theme
   at import time, so the browser globals it expects exist here too. */
globalThis.window ??= globalThis;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
globalThis.document ??= { documentElement: { dataset: {} }, addEventListener() {}, removeEventListener() {} };
const memory = new Map();
globalThis.localStorage ??= { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => { memory.set(k, v); }, removeItem: (k) => memory.delete(k) };
globalThis.navigator ??= { language: 'en' };

const root = resolve(import.meta.dirname, '..');
const entry = [
  "import { setTranslationLanguage } from './src/lib/i18n'; setTranslationLanguage('en');",
  "import React from 'react'; import { renderToStaticMarkup } from 'react-dom/server';",
  "import { Nono, gaze, eyeShift, leanTilt, pointerLean, aimedLook, sideOf, idleGlance, nextBlinkDelay, blinkPattern, idleBlink, projectAnchor, trackTimeout, gazePriority, scheduleLater, cueFor, moodFor, nextTipIndex, readTipState, writeTipState, isLongReply, LONG_SCREENS, closesItself, TIP_LIFETIME, toolWentWrong, cueEnded, whatIsLeft, tipWait, SLEEP_AFTER, SLEEP_SLOW, sleepsAt, sleepyDelay, PAIR_SETTLE, pairSettles, markFor, situationalTip, tips, writesFiles, searchSteps, repoLine, reviewPrompt, lastFault, digestOf, digestLine, waitingElsewhere, waitsHere, answerable, checkCommand, packageManager, checksRanBefore, finishedElsewhere, elsewhereDigestLine, heldBack, SNOOZE_MS, readSaid, writeSaid, STALE_WAIT, TIP_TIRED, readSnoozed, writeSnoozed, liveCues, tipResting, TIP_REST, surfaceTips, allTips, soundForMood } from './src/components/Nono.tsx';",
  "import * as checkRuns from './src/lib/check-run'; export const checkStore = checkRuns;",
  "import { ChatToolbar } from './src/components/ChatToolbar.tsx';",
  "import { readNonoPrefs, NONO_DEFAULTS, NONO_PREFS_KEY, isNonoSilent, inQuietHours, nextSilenceChange } from './src/lib/nono-prefs';",
  "export { setTranslationLanguage as setLanguage } from './src/lib/i18n';",
  "export const page = (props) => renderToStaticMarkup(React.createElement(Nono, props));",
  "import { act } from 'react'; import { createRoot } from 'react-dom/client';",
  "export const node = (props) => React.createElement(Nono, props);",
  "export const flush = act;",
        "export const mount = (el) => createRoot(el);",
  "export const toolbar = () => renderToStaticMarkup(React.createElement(ChatToolbar, { session: null, items: [], selected: null, onSelect() {}, onClose() {}, onCloseTab() {}, inline: false, expanded: false, onExpand() {} }));",
  "export const look = gaze;",
  "export const shift = eyeShift;",
  "export const tilt = leanTilt;",
  "export const pointerTilt = pointerLean;",
  "export const searches = searchSteps;",
  "export const aimed = aimedLook;",
  "export const side = sideOf;",
  "export const glance = idleGlance;",
  "export const blink = nextBlinkDelay;",
  "export const doubleBlink = blinkPattern;",
  "export const oneBlink = idleBlink;",
  "export const anchor = projectAnchor;",
  "export const track = trackTimeout;",
  "export const schedule = scheduleLater;",
  "export const priority = gazePriority;",
  "export const cue = cueFor;",
  "export const mood = moodFor;",
  "export const moodSound = soundForMood;",
  "export const tip = nextTipIndex;",
  "export const cueQueue = liveCues;",
  "export const screenTips = surfaceTips;",
  "export const everyTip = allTips;",
  "export const tipRest = tipResting;",
  "export const tipRestFor = TIP_REST;",
  "export const silentWith = isNonoSilent;",
  "export const quietIn = inQuietHours;",
  "export const nextSilent = nextSilenceChange;",
  "export const readTips = readTipState;",
  "export const saveTips = writeTipState;",
  "export const longEnough = isLongReply;",
  "export const longScreens = LONG_SCREENS;",
  "export const closes = closesItself;",
  "export const toolBad = toolWentWrong;",
  "export const reasonEnded = cueEnded;",
  "export const leftOf = whatIsLeft;",
  "export const waits = tipWait;",
  "export const readNono = readNonoPrefs;",
  "import { setNonoPrefs } from './src/lib/nono-prefs'; export const writeNono = setNonoPrefs;",
  "export const nonoDefaults = NONO_DEFAULTS;",
  "export const nonoKey = NONO_PREFS_KEY;",
  "export const tipLife = TIP_LIFETIME;",
  "export const sleepAfter = SLEEP_AFTER;",
  "export const sleepSlow = SLEEP_SLOW;",
  "export const sleeps = sleepsAt;",
  "export const sleepy = sleepyDelay;",
  "export const settle = PAIR_SETTLE;",
  "export const settles = pairSettles;",
  "export const mark = markFor;",
  "export { writesFiles };",
  "export const situation = situationalTip;",
  "export { tips };",
  "export { repoLine, reviewPrompt, lastFault, digestOf, digestLine, waitingElsewhere, waitsHere, answerable, checkCommand, packageManager, checksRanBefore, finishedElsewhere, elsewhereDigestLine, heldBack, SNOOZE_MS, readSaid, writeSaid, STALE_WAIT, TIP_TIRED, readSnoozed, writeSnoozed };",
].join('\n');
/* The toolbar pulls in the whole chat chrome. Only the header button matters
   here, so its neighbours are stubbed; ChatToolbar itself is the real one. */
const stubs = new Map([
  ['./ui', 'export const Icon = () => null; export const IconBtn = () => null; export const Select = () => null; export const Btn = () => null; export const Dialog = () => null; export const Empty = () => null; export const ErrorNotice = () => null;'],
  ['./Brand', 'export const Brand = () => null;'],
  ['./ChatModelPicker', 'export const ChatModelPicker = () => null;'],
  ['./ArtifactPanel', 'export const ArtifactTabs = () => null;'],
  ['./FloatingMenu', 'export const FloatingMenu = () => null;'],
  ['./Popover', 'export const Popover = () => null;'],
  ['./SubagentRow', 'export const SubagentRow = () => null;'],
  ['../app/SamplingDrawer', 'export const SamplingDrawer = () => null;'],
  ['../lib/session-log', 'export const downloadSessionLog = () => {};'],
  ['../lib/agents', 'export const runningAgents = () => 0;'],
  ['../lib/session-title', 'export const sessionTitle = () => "Test chat";'],
]);
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /.*/ }, args => stubs.has(args.path) ? { path: args.path, namespace: 'test-stub' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'test-stub' }, args => ({ contents: stubs.get(args.path) }));
  } }],
});
const dir = mkdtempSync(join(tmpdir(), 'nostroma-nono-'));
/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = path => { try { rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };
after(() => removeScratch(dir));
const file = join(dir, 'nono.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
/* A second, smaller bundle for the search and helper turns. Its store is a stub
   with one setter: a test can make a count rise and fall, a helper finish, or
   the chat change while the 460 ms turn still runs, without building example
   chats in the real store. */
const momentStore = `
import { useSyncExternalStore } from 'react';
let git = null;
export const workspaceGit = async (id) => typeof git === 'function' ? await git(id) : git;
export function setTestGit(next) { git = next; }
let pkg = null;
export const workspaceText = async () => typeof pkg === 'function' ? await pkg() : pkg;
export function setTestPkg(next) { pkg = next; }
let listing = null;
export const workspaceEntries = async () => typeof listing === 'function' ? await listing() : Array.isArray(listing) ? listing : (pkg ? [{ path: 'package.json' }] : []);
export function setTestListing(next) { listing = next; }
let state = { activeSession: null, sessions: [], agentAsks: {} };
export function getState() { return state; }
const listeners = new Set();
const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
export function useStore(selector) {
  return useSyncExternalStore(subscribe, () => selector(state), () => selector(state));
}
export function setTestState(next) {
  state = { ...state, ...next };
  for (const listener of [...listeners]) listener();
}
const answers = [];
export function takeAnswers() { return answers.splice(0); }
export async function answerAgentAsk(sessionId, callId, given) {
  answers.push({ sessionId, callId, answers: given });
  state = { ...state, agentAsks: { ...state.agentAsks, [sessionId]: (state.agentAsks[sessionId] ?? []).filter((ask) => ask.callId !== callId) } };
  for (const listener of [...listeners]) listener();
}
`;
const momentModules = new Map([
  ['store', momentStore],
  ['plan', 'export const useQueue = () => [];'],
  ['sandbox', 'export const useSandboxAlert = () => null;'],
  ['prefs', `import { useSyncExternalStore } from 'react';
let state = { hidden: false, quiet: false, muted: [], silentUntil: 0 };
const subs = new Set();
const emit = () => { for (const fn of [...subs]) fn(); };
const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };
export const useNonoPrefs = () => useSyncExternalStore(subscribe, () => state, () => state);
export const setNonoPrefs = (patch) => { state = { ...state, ...patch }; emit(); };
export const isTipMuted = (prefs, text) => (prefs.muted ?? []).includes(text);
export const isNonoSilent = (prefs, now = Date.now()) => (prefs.silentUntil ?? 0) > now;
export const nextSilenceChange = (prefs, now = Date.now()) => (prefs.silentUntil ?? 0) > now ? prefs.silentUntil : null;
export const setNonoCue = () => {};
export const prefsLive = { set(patch) { state = { ...state, ...patch }; emit(); }, reset() { state = { hidden: false, quiet: false, muted: [], silentUntil: 0 }; emit(); } };`],
  ['ui', 'export const Icon = () => null;'],
]);
const momentsBundle = await build({
  stdin: {
    contents: [
      "import { setTranslationLanguage } from './src/lib/i18n'; setTranslationLanguage('en');",
      "import React from 'react'; import { act } from 'react'; import { createRoot } from 'react-dom/client';",
      "import { Nono } from './src/components/Nono.tsx';",
      "import { setTestState, setTestGit, setTestPkg, setTestListing, takeAnswers } from './src/lib/store';",
      "import * as checkRuns from './src/lib/check-run';",
      "import { prefsLive } from './src/lib/nono-prefs';",
      "export { React, act, createRoot, Nono, setTestState, setTestGit, setTestPkg, setTestListing, takeAnswers, checkRuns, prefsLive };",
    ].join('\n'),
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  plugins: [{ name: 'moments', setup(b) {
    b.onResolve({ filter: /lib\/store$/ }, () => ({ path: 'store', namespace: 'moments' }));
    b.onResolve({ filter: /lib\/plan$/ }, () => ({ path: 'plan', namespace: 'moments' }));
    b.onResolve({ filter: /lib\/sandbox-alerts$/ }, () => ({ path: 'sandbox', namespace: 'moments' }));
    b.onResolve({ filter: /lib\/nono-prefs$/ }, () => ({ path: 'prefs', namespace: 'moments' }));
    b.onResolve({ filter: /^\.\/ui$/ }, () => ({ path: 'ui', namespace: 'moments' }));
    b.onLoad({ filter: /.*/, namespace: 'moments' }, args => ({ contents: momentModules.get(args.path), loader: 'js', resolveDir: root }));
  } }],
});
const momentsFile = join(dir, 'nono-moments.cjs');
writeFileSync(momentsFile, momentsBundle.outputFiles[0].text);
const moments = createRequire(import.meta.url)(momentsFile);
const { page, toolbar, look, shift, tilt, pointerTilt, aimed, side, glance, blink, doubleBlink, oneBlink, anchor, track, schedule, priority, cue, mood, moodSound, tip, readTips, saveTips, longEnough, longScreens, closes, tipLife, toolBad, readNono, nonoDefaults, nonoKey, reasonEnded, leftOf, waits, sleepAfter, sleepSlow, sleeps, sleepy, settle, settles, mark, node, mount, flush, situation, tips, writesFiles, searches, repoLine, reviewPrompt, lastFault, digestOf, digestLine, waitingElsewhere, waitsHere, answerable, checkCommand, packageManager, checksRanBefore, finishedElsewhere, elsewhereDigestLine, heldBack, SNOOZE_MS, readSaid, writeSaid, STALE_WAIT, TIP_TIRED, readSnoozed, writeSnoozed, setLanguage, cueQueue, tipRest, tipRestFor, silentWith, quietIn, nextSilent, writeNono, screenTips, everyTip } = createRequire(import.meta.url)(file);
const { prefsLive } = createRequire(import.meta.url)(momentsFile);

test('idle Nono has two eyes and no tip open', () => {
  const html = page({});
  assert.match(html, /data-mood="idle"/);
  assert.equal((html.match(/class="nono__eye"/g) ?? []).length, 2);
  assert.doesNotMatch(html, /nono__pupil/, 'the eyes are solid rectangles, with no pupils');
  assert.doesNotMatch(html, /nono__tip/);
  assert.doesNotMatch(html, /data-mark=/, 'nothing stands beside an idle face');
  assert.match(html, /aria-label="Nono, the assistant"/);
  assert.match(html, /title="Nono, the assistant: click for a tip, drag to move, right-click to hide"/, 'the corner says it can be picked up, and put away');
});

test('a question mark or a bulb stands beside the face when there is something to say', () => {
  const html = page({});
  assert.match(html, /class="nono__mark"/, 'the mark is there for the stylesheet to draw');
  /* A question waits for the person: the mark says so even before the bubble
     opens, and it wins over a bubble that is already saying something. */
  assert.equal(mark({ waiting: true, open: false, offer: false }), 'ask', 'an approval or a question is a question mark');
  assert.equal(mark({ waiting: true, open: true, offer: true }), 'ask', 'a question comes before what the bubble says');
  /* Something to say: the tip that is open, or the cue with something to act on. */
  assert.equal(mark({ waiting: false, open: true, offer: false }), 'say', 'an open bubble is a bulb');
  assert.equal(mark({ waiting: false, open: false, offer: true }), 'say', 'and so is the offer, with the bubble shut');
  assert.equal(mark({ waiting: false, open: false, offer: false }), null, 'an idle face has neither');
});

test('the mark is a bulb for words and a question mark for an answer, in the ink and still', () => {
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  const markAt = css.indexOf('.nono__mark {');
  const rules = css.slice(markAt, css.indexOf('.nono__tip {', markAt));
  assert.match(rules, /display: none;/, 'a face with nothing to say draws nothing beside it');
  assert.match(rules, /\.nono\[data-mark='say'\] \.nono__mark::before \{[\s\S]*?mask: radial-gradient\(closest-side, transparent/, 'the glass is a ring cut with a mask, since the app zeroes every radius');
  assert.match(rules, /\.nono\[data-mark='say'\] \.nono__mark::before \{[\s\S]*?clip-path: circle\(closest-side at 50% 50%\);/, 'the glass is a disc, so the square corners stop reading as a padlock');
  assert.match(rules, /\.nono\[data-mark='say'\] \.nono__mark::after \{[\s\S]*?clip-path: polygon/, 'and the screw base is a trapezoid under it');
  assert.match(rules, /\.nono\[data-mark='ask'\] \.nono__mark::before \{\s*content: '\?';/, 'the question is the type the interface already sets, so no language needs a key');
  assert.match(rules, /color: var\(--ns-ink\);/, 'the mark is the ink the rim already uses, with no colour of its own');
  assert.doesNotMatch(rules, /animation/, 'the mark never moves, so no door to less motion has to stop it');
});

test('the eyes look towards the pointer, up to the edge of their sockets', () => {
  assert.deepEqual(look(0, 0), { x: 0, y: 0 });
  assert.deepEqual(look(200, 0), { x: 3, y: 0 });
  assert.deepEqual(look(0, -200), { x: 0, y: -5 });
  const diagonal = look(30, 40);
  assert.ok(diagonal.x > 0 && diagonal.y > 0);
  assert.ok(Math.abs(diagonal.x) <= 3 && Math.abs(diagonal.y) <= 5);
});

test('the eye is its own pupil: the look becomes a travel up, down and to either side', () => {
  assert.deepEqual(shift(0, 0), { x: 0, y: 0 });
  assert.deepEqual(shift(3, 0), { x: 5.2, y: 0 }, 'looking right reaches the edge of the eye\'s place, over half its own width');
  assert.deepEqual(shift(-3, 0), { x: -5.2, y: 0 });
  assert.deepEqual(shift(0, 5), { x: 0, y: 6.4 }, 'looking down travels a little further than sideways');
  assert.deepEqual(shift(0, -5), { x: 0, y: -6.4 });
  assert.deepEqual(shift(3, 5, 0.5), { x: 2.6, y: 3.2 }, 'a lighter look takes half the travel');
  assert.deepEqual(shift(9, -9), { x: 5.2, y: -6.4 }, 'a look beyond the edge is held at it');
  const diagonal = shift(look(30, 40).x, look(30, 40).y);
  assert.ok(diagonal.x > 0 && diagonal.y > 0 && Math.abs(diagonal.x) <= 5.2 && Math.abs(diagonal.y) <= 6.4);
});

test('the pair tips towards the side it looks at, the eye there rising', () => {
  assert.equal(tilt(0), 0, 'looking straight ahead stands the pair up');
  assert.equal(tilt(-3), 16, 'a point on the left lifts the left eye');
  assert.equal(tilt(3), -16, 'a point on the right lifts the right eye');
  assert.equal(tilt(-3, 0.5), 8, 'a lighter look takes half the lean');
  assert.equal(tilt(-9), 16, 'a look past the edge is held at it');
});

test('the pointer tips the pair towards its corner, so the near eye follows it', () => {
  assert.equal(pointerTilt(0, 0), 0, 'a still look has no tip');
  assert.equal(pointerTilt(3, 0), 0, 'straight sideways leaves the pair level');
  assert.equal(pointerTilt(0, 5), 0, 'straight down has no side to tip');
  assert.equal(pointerTilt(3, 5), 16, 'the below-right corner brings the right side down');
  assert.equal(pointerTilt(3, -5), -16, 'the above-right corner lifts it');
  assert.equal(pointerTilt(-3, 5), -16, 'the below-left corner brings the left side down');
  assert.equal(pointerTilt(-3, -5), 16, 'the above-left corner lifts it');
  assert.equal(pointerTilt(1.5, 2.5), 8, 'halfway to the corner is half the tip');
  assert.equal(pointerTilt(1.5, 2.5, 0.82), 6.56, 'and the pointer takes its weight');
  const tsx = readFileSync(resolve(import.meta.dirname, '..', 'src', 'components', 'Nono.tsx'), 'utf8');
  assert.match(tsx, /const tilt = source === 'pointer' \? pointerLean\(look\.x, look\.y, weight\) : leanTilt\(look\.x, weight\);/, 'the pointer gets its own tip');
  assert.match(tsx, /aim\(event\.clientX, event\.clientY, 'pointer'\)/, 'the pointer moves ask for it');
  assert.match(tsx, /aim\(pointer\.current\.x, pointer\.current\.y, 'pointer'\)/, 'and so does the pointer it returns to');
});

test('the travel is turned back by the pair’s lean, so the gaze points where it looks', () => {
  /* The lean rotates the whole pair, and the eye travels inside it: written
     straight, a look left is painted at the lean's own angle above it (13deg
     measured on the stage). The travel is written turned back by the lean, so
     the two compose to the direction asked for. */
  assert.deepEqual(aimed({ x: -5, y: 0 }, 0), { x: -5, y: 0 }, 'with no lean the travel is unchanged');
  const left = aimed({ x: -5, y: 0 }, 13.12);
  assert.ok(Math.abs(left.x + 5 * Math.cos((13.12 * Math.PI) / 180)) < 0.01, 'straight left, turned back by the lean');
  assert.ok(Math.abs(left.y - 5 * Math.sin((13.12 * Math.PI) / 180)) < 0.01, 'and it is written lower, so the lean paints it level');
  for (const tilt of [-16, -8, 7.5, 16]) {
    for (const shift of [{ x: 5.2, y: 0 }, { x: -5.2, y: 0 }, { x: 3, y: 4 }, { x: -2, y: -6.4 }]) {
      const aimedShift = aimed(shift, tilt);
      const radians = (tilt * Math.PI) / 180;
      const painted = {
        x: aimedShift.x * Math.cos(radians) - aimedShift.y * Math.sin(radians),
        y: aimedShift.x * Math.sin(radians) + aimedShift.y * Math.cos(radians),
      };
      assert.ok(Math.abs(painted.x - shift.x) < 0.02 && Math.abs(painted.y - shift.y) < 0.02, `at ${tilt}deg the painted travel is the one asked for`);
    }
  }
});

test('an idle glance goes up, down and to both sides, and never to the very edge', () => {
  const draws = Array.from({ length: 64 }, (_, i) => glance(() => (i % 8) / 8 + 0.01));
  assert.ok(draws.some(g => g.y < 0), 'some glances go up');
  assert.ok(draws.some(g => g.y > 0), 'some go down');
  assert.ok(draws.some(g => g.x > 0), 'some go right');
  assert.ok(draws.some(g => g.x < 0), 'some go left');
  assert.ok(draws.every(g => Math.abs(g.x) <= 5 && Math.abs(g.y) <= 6.2), 'a glance stays inside the eye\'s place');
  const reach = [glance(() => 0.01), glance(() => 0.99)].map(g => Math.hypot(g.x, g.y / 1.24));
  assert.notEqual(reach[0], reach[1], 'each glance is drawn again, not a fixed pattern');
});

test('the gaze priority is typing, a new message, the project, then the pointer', () => {
  assert.equal(priority({ typing: true, message: true, project: true, pointer: true }), 'typing');
  assert.equal(priority({ typing: false, message: true, project: true, pointer: true }), 'message');
  assert.equal(priority({ typing: false, message: false, project: true, pointer: true }), 'project');
  assert.equal(priority({ typing: false, message: false, project: false, pointer: true }), 'pointer');
  assert.equal(priority({ typing: false, message: false, project: false, pointer: false }), null);
});

test('the real chat header button carries the class Nono uses to find it', () => {
  const html = toolbar();
  assert.match(html, /<header[^>]*class="chat-toolbar"/);
  assert.match(html, /<button[^>]*class="chat-workbench-toggle"/);
  assert.equal((html.match(/class="chat-workbench-toggle"/g) ?? []).length, 1);
});

test('the chat header has the switch that hides and shows Nono', () => {
  const html = toolbar();
  assert.match(html, /<button[^>]*class="ns-btn ns-btn--icon nono-switch"/, 'the switch is beside the other chat controls');
  assert.match(html, /title="Hide Nono"/, 'it says what a press does while the face is up');
  assert.match(html, /aria-pressed="true"/, 'and says the face is up');
});

test('the project gaze uses the active row, and the Workbench button when the sidebar is collapsed', () => {
  const row = { className: 'ws__row is-active' };
  const workbench = { className: 'chat-workbench-toggle' };
  assert.equal(anchor({ querySelector: (selector) => selector === '.ws__row.is-active' ? row : null }), row);
  const asked = [];
  const collapsed = { querySelector: (selector) => { asked.push(selector); return selector === '.chat-workbench-toggle' ? workbench : null; } };
  assert.equal(anchor(collapsed), workbench);
  assert.deepEqual(asked, ['.ws__row.is-active', '.chat-workbench-toggle']);
  assert.ok(!asked.some(selector => selector.includes('aria-label')), 'the fallback does not depend on the interface language');
});

test('a timer leaves the set when it fires, so it does not grow for the whole session', () => {
  const timers = new Set();
  let fire;
  const id = track(timers, () => {}, 10, (fn) => { fire = fn; return 7; });
  assert.equal(id, 7);
  assert.deepEqual([...timers], [7]);
  fire();
  assert.equal(timers.size, 0);
});

test('a live scheduled callback runs and can schedule its follow-up', () => {
  const timers = new Set();
  const queue = [];
  let live = true, state = 0, nextId = 0;
  const set = (fn, ms) => { queue.push({ fn, ms }); return ++nextId; };
  const later = (fn, ms) => schedule(() => live, timers, fn, ms, set);
  later(() => { state += 1; later(() => { state += 1; }, 10); }, 100);
  assert.equal(queue.length, 1);
  assert.deepEqual([...timers], [1]);
  queue.shift().fn();
  assert.equal(state, 1);
  assert.equal(queue.length, 1, 'the live callback scheduled its follow-up');
  assert.deepEqual([...timers], [2]);
});

test('a callback already queued when Nono unmounts does not update state or schedule another timer', () => {
  const timers = new Set();
  const queue = [];
  let live = true, state = 0, nextId = 0;
  const set = (fn, ms) => { queue.push({ fn, ms }); return ++nextId; };
  const later = (fn, ms) => schedule(() => live, timers, fn, ms, set);
  later(() => { state += 1; later(() => { state += 1; }, 10); }, 100);
  assert.equal(queue.length, 1);
  assert.deepEqual([...timers], [1]);

  /* The timer has fired and its callback is in the event loop; React has already
     run the cleanup. Clearing the timer cannot take that callback back. */
  const queued = queue.shift();
  live = false;
  timers.clear();
  queued.fn();

  assert.equal(state, 0, 'the queued callback did not update state');
  assert.equal(queue.length, 0, 'the queued callback did not schedule another timer');
  assert.equal(timers.size, 0);
  assert.equal(later(() => { state += 1; }, 10), 0, 'nothing new is scheduled after cleanup');
  assert.equal(queue.length, 0);
});

test('the blink waits short most of the time, longer sometimes, and rests now and then', () => {
  const at = (draw, length) => blink((() => { let first = true; return () => (first ? ((first = false), draw) : length); })());
  assert.equal(at(0, 0), 2200, 'the shortest wait');
  assert.equal(at(0.5, 0.5), 3500, 'inside the common band');
  assert.equal(at(0.8, 0.5), 6500, 'the occasional longer wait');
  assert.equal(at(0.95, 0.5), 11750, 'the rest');
  assert.ok(2200 + 2600 < 5000, 'the three bands do not overlap, so a long pause cannot come out short');
  assert.ok(5000 + 3000 < 9000, 'the three bands do not overlap, so a long pause cannot come out short');
  assert.notEqual(blink(() => 0.1), blink(() => 0.2));
});

test('an idle blink is mostly one lid, sometimes a pair, and one in ten is slow', () => {
  const single = oneBlink(() => 0.1);
  assert.equal(single.lids, 1, 'most blinks close one lid');
  assert.ok(single.first >= 85 && single.first <= 140);
  const pair = oneBlink(() => 0.7);
  assert.equal(pair.lids, 2, 'some come as a pair');
  assert.ok(pair.gap > pair.first, 'the pause clears the first lid, as in a double');
  assert.ok(pair.second >= 90 && pair.second <= 140);
  const slow = oneBlink(() => 0.95);
  assert.equal(slow.lids, 1);
  assert.ok(slow.first >= 170 && slow.first <= 230, 'a heavy lid, not a machine tick');
  assert.notDeepEqual(oneBlink(() => 0.2), oneBlink(() => 0.45), 'no two idle blinks are drawn alike');
});

test('the tip clock only ever loses time, and a long read lands it on zero', () => {
  assert.equal(leftOf(tipLife, 0), tipLife);
  assert.equal(leftOf(tipLife, 3200), tipLife - 3200);
  assert.equal(leftOf(tipLife, tipLife), 0);
  assert.equal(leftOf(tipLife, 30000), 0, 'a read longer than the tip does not go negative');
  assert.equal(leftOf(tipLife, -500), tipLife, 'a clock that stepped backwards gives nothing away');
  let left = tipLife;
  for (const read of [1500, 4000, 900]) left = leftOf(left, read);
  assert.equal(left, tipLife - 6400, 'three pauses add up to what one long pause would cost');
});

test('a tip is on the clock only while nobody is reading it, and a cue is never on it', () => {
  assert.equal(waits(2, false, 5000), 5000, 'the time that was left, when the person has left it alone');
  assert.equal(waits(2, true, 5000), null, 'the countdown holds while the pointer or the keyboard is on it');
  assert.equal(waits(null, false, 5000), null, 'no tip on screen arms nothing; a cue is never on this clock');
  assert.equal(waits(2, false, -10), 0, 'a countdown that already ran out closes at once, not at a negative wait');
  assert.equal(closes('cue'), false, 'the cue is still closed by its reason, never by a clock');
});

test('the blink survives reduced motion as a fade; only Quiet stops it', () => {
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  /* Both doors to less motion — the system's setting and the app's switch — open
     into one room: the fade is the base rule, and a single override, whose
     selector is the two negations at once, gives the squash where motion is
     allowed. A copied block per door would be the thing this pins against. */
  assert.match(css, /\.nono\[data-blink\] \.nono__eye \{\s*opacity: \.32;/, 'the lid fades unless something allows motion');
  assert.equal((css.match(/\.nono\[data-blink\] \.nono__eye \{/g) ?? []).length, 2, 'a base rule and one override, nothing repeated');
  /* Full is a third case, not a copy of a door: it asks for the movement, and
     its face is the one that is not quiet, so the selector is its own. */
  assert.match(css, /:root\[data-motion='full'\] \.nono\[data-blink\]:not\(\[data-quiet\]\) \.nono__eye \{\s*scale: 1 \.08;/, 'Full hands the blink its squash back');
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*:root:not\(\[data-motion='reduced'\]\) \.nono\[data-blink\] \.nono__eye \{[\s\S]*?scale: 1 \.08;/, 'the squash belongs to the one case where motion is allowed');
  assert.doesNotMatch(css, /:root\[data-motion='reduced'\] \.nono\[data-blink\]/, "the app's switch is answered by that same override, not a copy");
  assert.doesNotMatch(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.nono\[data-blink\]/, 'and the reduce side needs no block at all');
  assert.ok(css.indexOf('\.nono[data-mood] .nono__eyes,') < css.indexOf('\.nono[data-blink] .nono__eye {'), 'the gate that turns transitions off comes before the blink, or it snaps the fade');
  const source = readFileSync(resolve(import.meta.dirname, '..', 'src', 'components', 'Nono.tsx'), 'utf8');
  assert.match(source, /useEffect\(\(\) => \{\s*if \(quiet\) return;[\s\S]{0,400}?const episode = idleBlink\(\);/, 'the idle blink is stopped by the Quiet switch and not by the motion gate');
});

test('with no message, answer or pointer for 75 s the lids rest, and a touch starts the clock over', () => {
  assert.equal(sleepAfter, 75_000, 'the wait the person asked for');
  assert.equal(sleeps(0, 74_999), false, 'one millisecond short is still awake');
  assert.equal(sleeps(0, 75_000), true, 'at the wait, asleep');
  assert.equal(sleeps(1000, 76_000), true, 'measured from the last touch');
  assert.equal(sleeps(1000, 1000), false, 'the clock starts over on every touch');
  assert.equal(sleeps(0, 60_000, 30_000), true, 'the wait is a parameter');
});

test('asleep, the same drawn blink comes stretched; awake, it is the drawn one untouched', () => {
  for (const drawn of [2200, 5000, 9000, 19_499]) assert.equal(sleepy(drawn, false), drawn);
  assert.equal(sleepSlow, 2.5);
  assert.equal(sleepy(2200, true), 5500, 'the shortest drawn wait is 5.5 s asleep');
  assert.equal(sleepy(9000, true), 22500);
  assert.equal(sleepy(0, true), 0, 'a zero wait stays zero');
});

test('a double blink draws its own two lids and pause each time', () => {
  const low = doubleBlink(() => 0);
  const high = doubleBlink(() => 0.999);
  assert.deepEqual(low, { first: 80, gap: 110, second: 90 });
  assert.ok(high.first <= 150 && high.gap <= 230 && high.second <= 150);
  assert.ok(high.first > low.first && high.gap > low.gap, 'the pause and the lids vary, not only the arrival');
  assert.notDeepEqual(doubleBlink(() => 0.2), doubleBlink(() => 0.7));
});

/**
 * Mounts the real component in jsdom on a clock someone else drives: `advance`
 * is the only thing that moves time, and Date.now answers from the same place.
 * The tip's clock, the sleep and the blink all need it, so it lives once.
 *
 * `random` fixes the draws for the tests that measure the shortest lids; without
 * it the component draws the way it does in the app. The run gets the window,
 * the clock, `render(props)` and the `.nono` element. The harness unmounts,
 * closes the channels act() opens, restores every global it touched and closes
 * the window, whatever the run does.
 */
async function withLiveNono(run, { random, api = { node, mount, flush }, before } = {}) {
  const jsdom = await import('jsdom');
  const { JSDOM } = jsdom.default ?? jsdom;
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
  const w = dom.window;

  /* The clock: only the component's timers, so `advance` is the only thing that
     moves time and Date.now answers from the same place. */
  let at = 0;
  let seq = 0;
  const pending = new Map();
  w.setTimeout = (fn, ms = 0) => { const id = ++seq; pending.set(id, { at: at + (Number(ms) || 0), fn }); return id; };
  w.clearTimeout = (id) => { pending.delete(id); };
  const realNow = Date.now;
  Date.now = () => 1_700_000_000_000 + at;
  /* A timer due now still costs a millisecond, the way a browser brings a zero
     delay up to about 4 ms once the nesting is deep: without that a loop that
     re-arms itself at 0 would keep running in place and `advance` would never
     return. */
  const advance = async (ms) => {
    const target = at + ms;
    for (;;) {
      const due = [...pending.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      pending.delete(due[0]);
      at = Math.max(at + 1, due[1].at);
      await api.flush(() => due[1].fn());
    }
    at = target;
  };

  /* act() opens a MessageChannel for every call and the open ports keep the
     process alive, so the harness closes the ones it saw on the way out. */
  const ports = [];
  const realNodeChannel = globalThis.MessageChannel;
  globalThis.MessageChannel = class TrackedChannel extends realNodeChannel { constructor(...args) { super(...args); ports.push(this.port1, this.port2); } };
  const realWindowChannel = w.MessageChannel;
  if (realWindowChannel) w.MessageChannel = class TrackedWindowChannel extends realWindowChannel { constructor(...args) { super(...args); ports.push(this.port1, this.port2); } };

  /* React's event plugins and the component's own listeners reach for these by
     bare name, and in a Node process they only live on the jsdom window. */
  const domNames = ['Element', 'Node', 'HTMLElement', 'Event', 'UIEvent', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'PointerEvent', 'getComputedStyle', 'localStorage'];
  const had = { window: globalThis.window, document: globalThis.document, actEnv: globalThis.IS_REACT_ACT_ENVIRONMENT, random: Math.random };
  const hadDom = {};
  for (const name of domNames) {
    hadDom[name] = Object.prototype.hasOwnProperty.call(globalThis, name) ? globalThis[name] : undefined;
    if (w[name] !== undefined) globalThis[name] = w[name];
  }
  globalThis.window = w;
  globalThis.document = w.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  w.matchMedia = globalThis.matchMedia;
  if (random !== undefined) Math.random = () => random;

  let root = null;
  try {
    if (before) await before({ w, advance });
    root = api.mount(w.document.getElementById('root'));
    const face = () => w.document.querySelector('.nono');
    const render = (props) => api.flush(async () => { root.render(api.node(props)); });
    await run({ w, advance, render, face, flush: api.flush });
  } finally {
    if (root) { try { await api.flush(async () => { root.unmount(); }); } catch { /* already gone */ } }
    await new Promise((done) => setTimeout(done, 0));
    for (const port of ports) { try { port.close(); } catch { /* already closed */ } }
    globalThis.MessageChannel = realNodeChannel;
    if (realWindowChannel) w.MessageChannel = realWindowChannel;
    for (const name of domNames) {
      if (hadDom[name] === undefined) delete globalThis[name]; else globalThis[name] = hadDom[name];
    }
    Date.now = realNow;
    Math.random = had.random;
    globalThis.window = had.window;
    globalThis.document = had.document;
    globalThis.IS_REACT_ACT_ENVIRONMENT = had.actEnv;
    w.close();
  }
}

test('a double blink starts the idle wait over, so no autonomous blink lands right after its pair', async () => {
  await withLiveNono(async ({ advance, render, face }) => {
    const blinking = () => face().hasAttribute('data-blink');

    /* Shortest draws all round: the idle wait is 2.2 s from the mount, a single
       autonomous lid lasts 85 ms, and the event's pair is 80 + 110 + 90 ms. The
       reply ends at 1.9 s, early on purpose: the pair is over at 2.18 s and the
       idle blink due at 2.2 s lands just after it, where a stutter shows as a
       lid of its own. (Fired any later, it would overlap the pair's second lid
       and the two would end together, which a lid that is on or off cannot
       tell apart.) */
    await render({ streaming: true });
    await advance(1900);
    assert.equal(blinking(), false, 'the idle blink is not due yet');

    /* The reply ends and the face answers with its own pair. */
    await render({ streaming: false });
    assert.equal(blinking(), true, 'the first lid of the pair comes down at once');
    await advance(80);
    assert.equal(blinking(), false, 'the first lid lifts');
    await advance(110);
    assert.equal(blinking(), true, 'the second lid comes down after the pause');
    await advance(90);
    assert.equal(blinking(), false, 'and lifts at 2.18 s, 280 ms after the pair began');

    /* From here to 2.3 s the face stays still. Without the restart, the idle
       blink fires at 2.2 s and its lid is a third and fourth one, right after
       the pair: this is the stutter, and it is what has to stay gone. */
    for (let step = 1; step <= 24; step += 1) {
      await advance(5);
      assert.equal(blinking(), false, `no autonomous lid after the pair: the face blinked at ${2180 + step * 5} ms`);
    }

    /* Not just pushed aside: the wait is a whole one, counted from the pair. The
       clock sits at 2.3 s, so 2.2 s after 1.9 s is 4.1 s. */
    await advance(4099 - 2300);
    assert.equal(blinking(), false, 'the new wait is not what was left of the old one');
    await advance(1);
    assert.equal(blinking(), true, 'the autonomous blink comes back on its own clock, 2.2 s after the pair');
    await advance(85);
    assert.equal(blinking(), false, 'and it is one lid, not a run of them');
  }, { random: 0 });
});

test('an event pair gives way to a blink of its own that just happened', () => {
  /* The window is the longest the face draws itself, plus a breath: a slow lid
     is 230 ms and a pair of its own about 370. */
  assert.equal(settle, 500);
  assert.equal(settles(0, 10_000), false, 'nothing has blinked yet, so there is nothing to give way to');
  assert.equal(settles(1000, 1000), true, 'the event lands on the lid itself');
  assert.equal(settles(1000, 1370), true, 'a whole pair of its own has just gone by');
  assert.equal(settles(1000, 1500), false, 'half a second later the event speaks for itself');
  assert.equal(settles(1000, 900), false, 'a clock that stepped backwards does not swallow a pair');
});

test('a blink of its own right before an event keeps the event from drawing a pair on top', async () => {
  await withLiveNono(async ({ advance, render, face }) => {
    const blinking = () => face().hasAttribute('data-blink');

    /* The face blinks on its own at 2.2 s. The reply ends at 2.3 s, while that lid
       has just lifted: the event's pair here is the stutter, and the blink that
       just happened has to cover it. */
    await render({ streaming: true });
    await advance(2200);
    assert.equal(blinking(), true, 'the autonomous blink is due at 2.2 s');
    await advance(85);
    assert.equal(blinking(), false, 'and it is a single lid, over at 2.285 s');
    await advance(15);

    await render({ streaming: false });
    for (let step = 1; step <= 120; step += 1) {
      await advance(10);
      assert.equal(blinking(), false, `the event drew nothing of its own: the face blinked at ${2300 + step * 10} ms`);
    }

    /* Dropped, not deferred for ever: the wait starts over from the event, so the
       face is still blinking on its own clock two and a bit seconds later. */
    await advance(4500 - 3500 - 1);
    assert.equal(blinking(), false);
    await advance(1);
    assert.equal(blinking(), true, 'the next autonomous blink is a full wait after the event');
    await advance(85);
    assert.equal(blinking(), false);
  }, { random: 0 });
});

test('a streaming reply narrows the eyes', () => {
  assert.match(page({ streaming: true }), /data-mood="thinking"/);
});

test('a streaming reply twists the 3 × 3 × 3 lattice of dots in the amber inside the ring', () => {
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  /* A streaming reply draws the original 3 × 3 × 3 lattice: three layers of
     nine amber points, each a screen-facing circle, in one shared cube. The
     layers turn a quarter turn one after the other and then the whole cube
     turns, as in the reference GIF (2.73 s). The lattice lives on `.nono__twist`
     and its children, so the ring keeps its place; the two eyes keep their box
     and amber shape for the ring and the audits, and turn transparent.
     scripts/motion.mjs measures the twist in the browser, and
     scripts/nono-gallery.mjs the catalogue's tile. */
  const html = page({ streaming: true });
  assert.match(html, /class="nono__twist" aria-hidden="true"/, 'the working face carries the dot lattice');
  assert.match(html, /class="nono__lattice"/, 'the lattice is the oriented cube');
  assert.equal((html.match(/class="nono__layer nono__layer--/g) ?? []).length, 3, 'three stacked layers');
  assert.equal((html.match(/class="nono__dot"/g) ?? []).length, 27, 'nine dots on every layer');
  assert.match(css, /\.nono\[data-mood='thinking'\] \.nono__eye \{[\s\S]*?background: var\(--ns-warn\);[\s\S]*?opacity: 0;/, 'the eyes keep their amber box for the ring and are transparent');
  assert.match(css, /\.nono__twist \{[\s\S]*?display: none;[\s\S]*?width: 32px;[\s\S]*?height: 32px;[\s\S]*?--nono-step: 9\.5px;[\s\S]*?--nono-dot: 2px;/, 'the lattice box is 32 px, hidden outside thinking, with its own pitch and dot size');
  assert.match(css, /\.nono__lattice \{[\s\S]*?transform-style: preserve-3d;[\s\S]*?matrix3d\(0, -0\.81649658, -0\.57735027, 0,/, 'the cube sits on its body diagonal');
  assert.match(css, /\.nono__layer \{[\s\S]*?grid-template-columns: repeat\(3, var\(--nono-step\)\);[\s\S]*?grid-template-rows: repeat\(3, var\(--nono-step\)\);/, 'each layer is a 3 × 3 grid');
  assert.match(css, /\.nono__layer--back \{ translate: 0 0 calc\(var\(--nono-step\) \* -1\); \}/, 'the back layer sits one step behind');
  assert.match(css, /\.nono__layer--front \{ translate: 0 0 var\(--nono-step\); \}/, 'the front layer sits one step ahead');
  assert.match(css, /\.nono__dot \{[\s\S]*?place-self: center;[\s\S]*?clip-path: circle\(50%\);[\s\S]*?background: var\(--ns-warn\);[\s\S]*?transform: matrix3d\(0, -0\.70710678, 0\.70710678, 0,/, 'each dot is an amber circle facing the screen through the inverse orientation');
  assert.match(css, /\.nono\[data-mood='thinking'\] \.nono__twist \{ display: block; \}/, 'thinking shows the lattice');
  assert.match(css, /\.nono\[data-mood='thinking'\] \.nono__layer--back \{ animation: nono-twist-back 2\.73s linear infinite; \}/, 'the back layer turns');
  assert.match(css, /\.nono\[data-mood='thinking'\] \.nono__layer--mid \{ animation: nono-twist-mid 2\.73s linear infinite; \}/, 'the mid layer turns');
  assert.match(css, /\.nono\[data-mood='thinking'\] \.nono__layer--front \{ animation: nono-twist-front 2\.73s linear infinite; \}/, 'the front layer turns');
  assert.match(css, /\.nono\[data-mood='thinking'\] \.nono__layer--back \.nono__dot \{ animation: nono-twist-face-back 2\.73s linear infinite; \}/, 'the back dots cancel that turn');
  assert.match(css, /\.nono\[data-mood='thinking'\] \.nono__layer--front \.nono__dot \{ animation: nono-twist-face-front 2\.73s linear infinite; \}/, 'the front dots cancel that turn');
  assert.match(css, /@keyframes nono-twist-back \{[\s\S]*?25\.275% \{ rotate: z 90deg; \}[\s\S]*?51\.648% \{ rotate: z 90deg; \}[\s\S]*?93\.407% \{ rotate: z 180deg; \}[\s\S]*?100% \{ rotate: z 180deg; \}\s*\}/, 'the back layer turns a quarter turn, rests, then turns with the cube');
  assert.match(css, /@keyframes nono-twist-front \{[\s\S]*?24\.176% \{ rotate: z 0deg; \}[\s\S]*?49\.451% \{ rotate: z 90deg; \}[\s\S]*?100% \{ rotate: z 180deg; \}\s*\}/, 'the front layer waits its turn before its own quarter turn');
  assert.match(css, /@keyframes nono-twist-face-front \{[\s\S]*?49\.451% \{ rotate: z -90deg; \}[\s\S]*?100% \{ rotate: z -180deg; \}\s*\}/, 'the dots counter-rotate by the same angle');
  assert.match(css, /:root:not\(\[data-motion='full'\]\) \.nono\[data-mood\] :is\(\.nono__layer, \.nono__dot\) \{ animation: none; \}/, 'less motion keeps a still lattice');
  assert.match(css, /\[data-motion='reduced'\] \.nono\[data-mood\] :is\(\.nono__layer, \.nono__dot\) \{ animation: none; \}/, 'the app switch stops it too');
  assert.match(css, /\.nono\[data-quiet\] :is\(\.nono__layer, \.nono__dot\) \{ animation: none; \}/, 'and Nono\u2019s Quiet stops it');
  assert.match(css, /:root\[data-motion='full'\] \.nono\[data-mood='thinking'\]:not\(\[data-quiet\]\) :is\(\.nono__layer, \.nono__dot\) \{\s*animation-iteration-count: infinite !important;/, 'Full gives the twist back over the system');
  assert.match(css, /clip-path var\(--ns-t-control\) var\(--ns-ease\),\s*background var\(--ns-t-control\) var\(--ns-ease\);/, 'the eye keeps its own transitions for the pose change');
  assert.match(css, /\.nono-settings__expression:not\(:hover\) \.nono\[data-mood\] \*/, 'the catalogue freezes the lattice with the rest of the face');
  assert.doesNotMatch(css, /mask-image: radial-gradient\(circle, #000 1\.6px/, 'the flat stencil is gone');
  assert.doesNotMatch(css, /cubic-bezier\(\.4, 0, \.6, 1\)/, 'no curve is left from the breath');
});

test('the catalogue\u2019s wink plays once and leaves both eyes open', () => {
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  /* The tile has no pointer to keep the live wink's state: a still tile that held
     one eye shut for good showed a face Nono never holds. */
  assert.match(css, /\.nono-settings__expression \.nono\[data-wink\] \.nono__eye:last-child \{ scale: 1 1; \}/, 'the resting tile draws both eyes open');
  assert.match(css, /\.nono-settings__expression:hover \.nono\[data-wink\] \.nono__eye:last-child,/, 'pointing at it asks for the moment');
  assert.match(css, /\.nono-settings__expression\[data-look\] \.nono\[data-wink\] \.nono__eye:last-child \{\s*animation: nono-wink var\(--nono-wink\) var\(--ns-ease\) 1;/, 'and a tap asks for it too, one turn');
  assert.match(css, /@keyframes nono-wink \{[\s\S]*?scale: 1 \.1;/, 'the moment is one eye closed');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.nono-settings__expression:hover \.nono\[data-wink\][\s\S]*?animation: none;/, 'less motion silences the moment');
});

test('the catalogue’s read plays once on a point or a tap, and stays still', () => {
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  /* The live attribute is a state for 460 ms; a still tile cannot keep it, so the
     catalogue waits for the moment and then draws nothing. */
  assert.match(css, /\.nono-settings__expression \.nono\[data-read\] \.nono__eyes \{ animation: none; \}/, 'the resting tile reads nothing');
  assert.match(css, /\.nono-settings__expression\[data-look\] \.nono\[data-read\] \.nono__eyes \{\s*animation: nono-read var\(--ns-t-choreo\) var\(--ns-ease\) 1;/, 'a tap asks for it once');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.nono-settings__expression:hover \.nono\[data-read\][\s\S]*?animation: none;/, 'less motion silences it');
});

test('a posing expression arrives at its gesture, from the resting pose', () => {
  const source = readFileSync(resolve(import.meta.dirname, '..', 'src', 'components', 'NonoSettings.tsx'), 'utf8');
  /* Five expressions only change into their pose: a still tile cannot hold a
     change, so pointing at it starts the pair at rest and settles it with the
     transition the live face runs — not a loop the catalogue would invent.
     scripts/nono-gallery.mjs measures that change in the browser; this pins
     the tile that draws the pose it is in rather than only its own. */
  assert.match(source, /const ARRIVING: Mood\[\] = \['idle', 'curious', 'sad', 'waiting', 'annoyed', 'done', 'happy'\];/, 'the seven that only change into their pose');
  assert.match(source, /const ARRIVE_DELAY = 20;/, 'one frame between the resting pose and the expression, so the change is drawn');
  assert.match(source, /data-mood=\{shown\}/, 'the tile draws the pose it is in, not only its own');
  assert.match(source, /setShown\('idle'\);[\s\S]{0,600}?getComputedStyle\(eye\)\.scale;[\s\S]{0,80}?setShown\(mood\);/, 'the arrival rests first, forces the pose, and settles after one frame');
  assert.match(source, /onPointerEnter=\{\(\) => ask\(mood\)\}[\s\S]{0,60}?onPointerDown=\{\(\) => ask\(mood\)\}/, 'pointing at the tile or touching it asks for the change');
  assert.match(source, /<NonoPreview mood=\{mood\} asked=\{asks\[mood\] \?\? 0\}\s+mark=\{markFor\(/, 'the ask reaches the face, and the mark the mood has');
  assert.match(source, /if \(!asked \|\| moment \|\| !ARRIVING\.includes\(mood\)\) return;/, 'the moments and the two loops are not on the arrival clock');
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  /* With less motion the transition is a single frame, so only the pose is
     left: the gate that turns every mood's transition off is what does it. */
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*:root:not\(\[data-motion='full'\]\) \.nono\[data-mood\] \.nono__eyes,[\s\S]*?transition: none; animation: none;/, 'with less motion the change is a single frame');
});

test('reading a file looks down its lines once, and the next one asks again', async () => {
  await withLiveNono(async ({ advance, render, face }) => {
    const reading = () => face().hasAttribute('data-read');

    /* The turn is the face's own clock, one breath of 460 ms: the chat only
       says a file was read, and the face brings the attribute down by itself.
       A second number is a second file, and that one asks again. */
    await render({ read: 0 });
    assert.equal(reading(), false, 'a face that read nothing looks nowhere');
    await render({ read: 1 });
    assert.equal(reading(), true, 'the pair looks down its lines once');
    await advance(459);
    assert.equal(reading(), true, 'one breath, not a flash');
    await advance(1);
    assert.equal(reading(), false, 'and it ends by itself, so the next file can ask');
    await render({ read: 2 });
    assert.equal(reading(), true, 'the next file asks again');
    await advance(460);
    assert.equal(reading(), false);
  });
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  const rule = css.match(/\.nono\[data-read\] \.nono__eyes \{[^}]*\}/)?.[0] ?? '';
  assert.match(rule, /animation: nono-read var\(--ns-t-choreo\) var\(--ns-ease\) 1;/, 'one turn, not a loop, at a token\u2019s length');
  assert.match(css, /@keyframes nono-read \{[\s\S]*?translateY\(2px\)[\s\S]*?translateY\(-1px\)/, 'it looks down, then up, then rests');
  assert.match(css, /\[data-motion='reduced'\] \.nono\[data-mood\] \.nono__eyes,[\s\S]*?animation: none;/, 'less motion silences it with every mood');
  /* Less motion substitutes opacity for movement, so the turn still says
     itself there: a dip in the pair, at the length the face hands over
     (--nono-read), because --ns-t-choreo is a single frame by then. */
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*:root \.nono\[data-read\] \.nono__eyes \{\s*opacity: \.45;/, 'with less motion the turn is a dip, not a silence');
  assert.match(css, /opacity var\(--nono-read\) var\(--ns-ease\)/, 'the dip keeps the turn\u2019s own length, with no fallback duration the motion scale does not know');
  assert.match(css, /\}\s*\.nono-settings__expression \.nono\[data-read\] \.nono__eyes \{\s*opacity: 1;/, 'the still tile keeps the face it draws at rest, because it has no turn to end');
  assert.match(page({ read: 1 }), /--nono-read:460ms/, 'the face hands the fade its length, so the two cannot drift');
  /* Settings → Motion → Full is the person's own answer, and it wins over the
     system's: the dip's two words step aside, the travelling animation is the
     base rule's, and app.css hands the face the scale's lengths back. A page
     that follows the system keeps the dip. */
  const app = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'app.css'), 'utf8');
  assert.match(css, /:root:not\(\[data-motion='full'\]\) \.nono\[data-mood\] \.nono__eyes,/, 'the mood gate steps aside for Full');
  assert.match(css, /:root\[data-motion='full'\] \.nono\[data-read\] \.nono__eyes \{\s*opacity: 1;/, 'the dip steps aside for Full, and the pair is drawn whole');
  assert.match(css, /:root\[data-motion='full'\] \.nono\[data-read\] \.nono__eyes \{[\s\S]{0,400}?rotate var\(--ns-t-control\)/, 'and the eyes keep the travel the dip would replace');
  assert.match(css, /:root\[data-motion='full'\] \.nono\[data-mood='thinking'\][^}]*animation-iteration-count: infinite !important;/, 'the breath keeps looping under Full');
  assert.match(app, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?:root\[data-motion='full'\] \.nono \{[^}]*--ns-t-choreo: 460ms;/, 'Full gives Nono the scale back');
  assert.doesNotMatch(app, /\[data-motion='full'\] \{[^}]*--ns-t-choreo: 460ms;/, 'and the rest of the app still follows the system');
});

test('a step that writes a file is read from the message, not from its words', () => {
  assert.equal(writesFiles(null), false, 'no message, no writing');
  assert.equal(writesFiles({}), false, 'an empty message writes nothing');
  assert.equal(writesFiles({ drafts: [{ scope: 'read' }] }), false, 'a draft of a read is not a file being written');
  assert.equal(writesFiles({ drafts: [{ scope: 'write' }] }), true, 'the model is writing the call for a file');
  assert.equal(writesFiles({ drafts: [{ scope: undefined }] }), false, 'a draft with no scope says nothing');
  assert.equal(writesFiles({ tools: [{ scope: 'write', state: 'running' }] }), true, 'the approved call writes');
  assert.equal(writesFiles({ tools: [{ scope: 'write', state: 'proposed' }] }), false, 'a question is not the writing');
  assert.equal(writesFiles({ tools: [{ scope: 'write', state: 'done' }] }), false, 'a finished call writes nothing');
  assert.equal(writesFiles({ tools: [{ scope: 'shell', state: 'running' }] }), false, 'a command edits no file here');
  assert.equal(writesFiles({ tools: [{ scope: 'read', state: 'running' }] }), false, 'a read is not a write');
});

test('a step writing a file narrows the pair and ticks the far eye twice', () => {
  assert.doesNotMatch(page({}), /data-typing/, 'a face that writes nothing keeps its pose');
  assert.match(page({ writing: true }), /data-typing/, 'the chat says a file is being written');
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  const tick = css.match(/\n\.nono\[data-typing\]\[data-mood\] \.nono__eye:last-child \{[^}]*\}/)?.[0] ?? '';
  assert.match(tick, /animation: nono-type var\(--ns-t-choreo\) var\(--ns-ease\) 1;/, 'one tick, never a loop');
  assert.match(css, /@keyframes nono-type \{[\s\S]*?18%, 58% \{ transform: translateX\(1\.5px\); \}/, 'the far eye ticks twice');
  assert.match(css, /\.nono\[data-typing\] \.nono__eye \{ scale: 1 \.72; \}/, 'the pair narrows while it writes');
  /* A blink still closes the lids: its rule is one part heavier than the narrow
     pose, so the face does not stop blinking while a file is written. */
  assert.match(css, /:root \.nono\[data-blink\] \.nono__eye \{/, 'the blink keeps its own weight');
  /* The catalogue tile is still, and its tick is what the pointer or a tap asks. */
  assert.match(css, /\.nono-settings__expression \.nono\[data-typing\] \.nono__eye:last-child \{ animation: none; \}/, 'the resting tile ticks nothing');
  assert.match(css, /\.nono-settings__expression\[data-look\] \.nono\[data-typing\] \.nono__eye:last-child \{\s*animation: nono-type var\(--ns-t-choreo\) var\(--ns-ease\) 1;/, 'a tap asks for it once');
  /* The three doors: the system, the app's switch and Quiet. */
  assert.match(css, /:root:not\(\[data-motion='full'\]\) \.nono\[data-typing\]\[data-mood\] \.nono__eye:last-child/, 'less motion silences the tick');
  assert.match(css, /\[data-motion='reduced'\] \.nono\[data-typing\]\[data-mood\] \.nono__eye:last-child/, 'so does the app\u2019s switch');
  assert.match(css, /\.nono\[data-quiet\]\[data-typing\]\[data-mood\] \.nono__eye:last-child \{ animation: none; \}/, 'and Quiet keeps the face still');
});

test('the thinking ring fills with how far the reply has come', () => {
  assert.match(page({ streaming: true, progress: 0.45 }), /--nono-progress:0\.45/, 'the ring reads the reply as it arrives');
  assert.match(page({ streaming: true, progress: 2 }), /--nono-progress:1/, 'a reply past its end fills the ring, never more');
  assert.match(page({ streaming: true, progress: -1 }), /--nono-progress:0/, 'a reply before its start leaves it empty, never less');
  assert.match(page({ streaming: true }), /--nono-progress:0/, 'without a progress the ring sits empty');
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  const ring = css.match(/\.nono\[data-mood='thinking'\] \.nono__eyes::after \{[\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(ring, /calc\(var\(--nono-progress, 0\) \* 1turn\)/, 'the ring\u2019s arc is the progress, not a clock');
  assert.doesNotMatch(ring, /animation:/, 'the ring does not loop while it fills');
});

test('the eyes round with the look, on both axes', () => {
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  /* The corners follow the travel the component writes, so a look is drawn on the
     side it is going: up rounds the top edge, down the bottom one, sideways
     rounds the two corners of that side, and looking ahead leaves the bar
     square. A corner takes the larger of its edge's radius and its side's.
     Painted by clip-path, because the skin zeroes every radius app-wide; the
     edges cap at half the eye's 8px width and a side at 3px. */
  assert.match(css, /--nono-round-top: clamp\(0px, calc\(var\(--nono-point-y, 0px\) \* -0\.62\), 4px\)/, 'up rounds the top');
  assert.match(css, /--nono-round-bottom: clamp\(0px, calc\(var\(--nono-point-y, 0px\) \* 0\.62\), 4px\)/, 'down rounds the bottom');
  assert.match(css, /--nono-round-left: clamp\(0px, calc\(var\(--nono-point-x, 0px\) \* -0\.62\), 3px\)/, 'left rounds the left corners');
  assert.match(css, /--nono-round-right: clamp\(0px, calc\(var\(--nono-point-x, 0px\) \* 0\.62\), 3px\)/, 'right rounds the right corners');
  assert.match(css, /clip-path: inset\(0 round\s+max\(var\(--nono-round-top\), var\(--nono-round-left\)\)\s+max\(var\(--nono-round-top\), var\(--nono-round-right\)\)\s+max\(var\(--nono-round-bottom\), var\(--nono-round-right\)\)\s+max\(var\(--nono-round-bottom\), var\(--nono-round-left\)\)\)/, 'each corner takes the larger of its edge and its side');
  assert.match(css, /clip-path var\(--ns-t-control\) var\(--ns-ease\)/, 'the corner eases with the look');
  assert.match(css, /border-radius: 0;/, 'and the radius stays the skin\'s zero');
  assert.match(css, /\.nono\[data-asleep\] \.nono__eye \{[\s\S]*?--nono-round-top: 0px; --nono-round-bottom: 0px; --nono-round-left: 0px; --nono-round-right: 0px;/, 'the closed lid stays flat');
  const tsx = readFileSync(resolve(import.meta.dirname, '..', 'src', 'components', 'Nono.tsx'), 'utf8');
  assert.match(tsx, /const reach = Math\.hypot\(dirX, dirY\);/, 'the component writes the direction, not only the travel');
  assert.match(tsx, /setLook\(aimed\.x, aimed\.y, dir\.x, dir\.y\)/, 'a pointer look hands over its own direction');
  assert.match(css, /\.nono\[data-mood='thinking'\] \.nono__eye \{[\s\S]*?clip-path: inset\(0 round 4px\);/, 'the turning eye keeps both ends equal, not the pointer\u2019s corner');
});

test('the curious expression mirrors with the side of the conversation', () => {
  /* `side()` names the side Nono sits on, from the chat's centre minus its own:
     the chat on its left (the usual corner) is "right", the other placement
     "left". The CSS then shrinks the eye on the conversation's side — the
     near one, which gives way as the face turns — not one fixed eye, so on
     the left the right one shrinks instead, and the other keeps its size. */
  assert.equal(side(-250), 'right', 'the chat on its left: Nono sits on the right');
  assert.equal(side(250), 'left', 'the chat on its right: Nono sits on the left');
  assert.equal(side(0), 'left', 'straight ahead is not to the right');
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  assert.match(css, /\.nono\[data-mood='curious'\] \.nono__eyes \{ gap: 9px; --nono-curious-first: \.7; --nono-curious-last: 1; \}/, 'in the usual corner the left eye, on the chat’s side, shrinks');
  assert.match(css, /\.nono\[data-side='left'\]\[data-mood='curious'\] \.nono__eyes \{ --nono-curious-first: 1; --nono-curious-last: \.7; \}/, 'placed on the left, the right one shrinks and the left stays its own size');
  assert.match(css, /\.nono\[data-mood='curious'\] \.nono__eye:first-child \{ scale: var\(--nono-curious-first, \.7\); \}/, 'the left eye takes the size its side gives it');
  assert.match(css, /\.nono\[data-mood='curious'\] \.nono__eye:last-child \{ scale: var\(--nono-curious-last, 1\); \}/, 'and so does the right one');
  assert.match(css, /\.nono\[data-mood='curious'\] \.nono__eye \{ --nono-round-top: 0px; --nono-round-bottom: 4px; \}/, 'the bottom edge rounds while the face is curious, whatever way it looks');
});

test('the side is written on mount and after a drag, not on every look', () => {
  const tsx = readFileSync(resolve(import.meta.dirname, '..', 'src', 'components', 'Nono.tsx'), 'utf8');
  /* The side is a property of where the face sits, not of where it looks: the
     pane is found again from the face's own column, and the attribute is
     written only when the side changes, so a look never rewrites it. */
  const read = tsx.slice(tsx.indexOf('function chatOf'), tsx.indexOf('function startDrag'));
  assert.match(read, /closest\('\.chatcol'\)/, 'the pane is the one inside Nono’s own column');
  assert.match(read, /querySelector<HTMLElement>\('\.chat'\)/, 'found from that column, not the first chat on the page');
  assert.match(read, /if \(side === sideNow\.current\) return;/, 'the attribute is written only when the side changes');
  const aim = tsx.slice(tsx.indexOf('const aim = (x: number, y: number'), tsx.indexOf('const atChat'));
  assert.doesNotMatch(aim, /querySelector\('\.chat'\)/, 'a pointer move does not query the chat panel');
  const drag = tsx.slice(tsx.indexOf('function endDrag'), tsx.indexOf('const list = tips()'));
  assert.match(drag, /readSide\(\);/, 'a drag ends by reading the side again');
  const mount = tsx.slice(tsx.indexOf('const aim = (x: number, y: number') - 700, tsx.indexOf('const aim = (x: number, y: number'));
  assert.match(mount, /readSide\(\);/, 'and the face reads it when it mounts');
});

test('Nono is dragged sideways only between the conversation’s own edges', () => {
  const tsx = readFileSync(resolve(import.meta.dirname, '..', 'src', 'components', 'Nono.tsx'), 'utf8');
  /* The face belongs to the chat, so a drag never leaves it out over the
     sidebar or the page: the sideways travel is clamped to the chat panel's
     own edges, and only up and down keeps the window's margin. */
  const move = tsx.slice(tsx.indexOf('function moveDrag'), tsx.indexOf('function endDrag'));
  assert.match(move, /const chat = chatOf\(\)\?\.getBoundingClientRect\(\) \?\? null;/, 'the conversation is what bounds the drag');
  assert.match(move, /const first = edges\(wanted, width, chat\);/, 'the sideways travel is measured against those edges');
  assert.match(move, /Math\.min\(Math\.max\(settled\.min, wanted\), settled\.max\)/, 'and it stops where they end');
  assert.match(move, /Math\.min\(Math\.max\(8, current\.top \+ dy\), window\.innerHeight - height - 8\)/, 'up and down keep the window margin');
  /* The chip the count draws hangs outside the face, so the edge of that side
     has to leave it room: without it the `9+` chip read −19 px at 320 px, past
     the window, while both the face and the clause above passed. */
  const bounds = tsx.slice(tsx.indexOf('function edges('), tsx.indexOf('function fitToChat'));
  assert.match(bounds, /const chip = badge\.current\?\.getBoundingClientRect\(\)\.width \?\? 0;/, 'the chip’s own width is what it takes');
  assert.match(bounds, /base\.min \+ room/, 'the left edge loses it when the face sits on the left');
  assert.match(bounds, /base\.max - room/, 'and the right edge loses it when the face sits on the right');
});

test('a saved place is fitted to the chat, and the side is read when the chat resizes', () => {
  const tsx = readFileSync(resolve(import.meta.dirname, '..', 'src', 'components', 'Nono.tsx'), 'utf8');
  /* The drag clamp only runs while the pointer is down; a place saved when the
     chat was wider has to be fitted on its own, and the artifact panel changes
     the chat's width without the window, so the panel itself is watched. */
  const fit = tsx.slice(tsx.indexOf('function fitToChat'), tsx.indexOf('function startDrag'));
  assert.match(fit, /const chat = pane\.getBoundingClientRect\(\);/, 'the chat is measured where the face is now');
  assert.match(fit, /const first = edges\(box\.left, box\.width, chat\);/, 'the saved place is clamped like a drag, chip and all');
  assert.match(tsx, /shiftCommitted\.current = shift/, 'the committed place is what a fit reads');
  assert.match(fit, /const scale = el\.offsetWidth \? box\.width \/ el\.offsetWidth : 1;/, 'the painted delta is turned back by the page scale');
  assert.match(fit, /const next = \{ x: current\.x \+ delta \/ scale, y: current\.y \};/, 'the correction is added to the committed place');
  assert.match(fit, /localStorage\.setItem\(SHIFT_KEY, JSON\.stringify\(next\)\)/, 'the fitted place is what is saved');
  assert.match(fit, /later\(\(\) => readSide\(\), 0\)/, 'the side is read once the face has moved');
  assert.match(tsx, /function chatOf\(\) \{\s*return root\.current\?\.closest\('\.chatcol'\)\?\.querySelector<HTMLElement>\('\.chat'\) \?\? null;/, 'the pane is the one inside Nono’s column');
  const watch = tsx.slice(tsx.indexOf("const column = root.current?.closest('.chatcol')"), tsx.indexOf('const list = tips()'));
  assert.match(watch, /new ResizeObserver\(refit\)/, 'the column is watched for its own width');
  assert.match(watch, /observer\?\.observe\(column\)/, 'the column is observed, not only the window');
  assert.match(watch, /window\.addEventListener\('resize', refit\)/, 'a window resize reads it too');
});

test('the curious lean and the narrowed eye point at the same side of the conversation', () => {
  const root = resolve(import.meta.dirname, '..');
  const css = readFileSync(resolve(root, 'src', 'styles', 'nono.css'), 'utf8');
  const tsx = readFileSync(resolve(root, 'src', 'components', 'Nono.tsx'), 'utf8');
  /* The size follows the chat and the lean follows the pointer, so with the
     pointer on the far side they would point opposite ways. In the curious
     expression the lean takes the chat's side too, with the look's amount:
     the pointer then changes only how much it tips. */
  assert.match(css, /\.nono\[data-side='right'\]\[data-mood='curious'\] \.nono__eyes \{ rotate: calc\(-1 \* var\(--nono-lean, 0deg\)\); \}/, 'on the right, the pair leans left, towards the chat');
  assert.match(css, /\.nono\[data-side='left'\]\[data-mood='curious'\] \.nono__eyes \{ rotate: var\(--nono-lean, 0deg\); \}/, 'and on the left it leans right, the other way');
  const aim = tsx.slice(tsx.indexOf('const aim = (x: number, y: number'), tsx.indexOf('const atChat'));
  assert.match(aim, /--nono-lean', `\$\{Math\.abs\(tilt\)\}deg`/, 'the amount is the look\'s, written without its sign');
  assert.match(aim, /--nono-tilt', `\$\{tilt\}deg`/, 'and the other moods keep the signed lean');
});

test('every line of the Nono settings is translated, and the pointer tip has its own', () => {
  const root = resolve(import.meta.dirname, '..');
  const tsx = readFileSync(resolve(root, 'src', 'components', 'NonoSettings.tsx'), 'utf8');
  const readCatalog = (src) => {
    const merged = {};
    for (const file of [...src.matchAll(/from '\.\.\/locales\/([a-z0-9-]+\.json)'/g)].map((m) => m[1])) {
      Object.assign(merged, JSON.parse(readFileSync(resolve(root, 'src', 'locales', file), 'utf8')));
    }
    return merged;
  };
  const english = readCatalog(readFileSync(resolve(root, 'src', 'lib', 'i18n.ts'), 'utf8'));
  const ids = new Map(Object.entries(english).map(([id, text]) => [text, id]));
  const catalogs = Object.fromEntries(['zh', 'ja', 'de', 'fr', 'es', 'ru', 'pt', 'ko'].map((lang) => [lang, readCatalog(readFileSync(resolve(root, 'src', 'lib', `catalog-${lang}.ts`), 'utf8'))]));
  /* Adding words to a sentence gives it a text no key holds, so it shows in
     English in the other eight languages; a new line needs a key of its own. */
  for (const [, line] of tsx.matchAll(/tr\('([^']+)'\)/g)) {
    const id = ids.get(line);
    assert.ok(id, `"${line}" has a key in en.json`);
    for (const lang of ['zh', 'ja', 'de', 'fr', 'es', 'ru', 'pt', 'ko']) {
      assert.ok(catalogs[lang][id], `"${line}" is translated (${lang})`);
    }
  }
  /* The section keeps the key it already had, and the pointer tip is its own
     line: the sentence that was translated is not extended in place. */
  assert.match(tsx, /tr\('Nono changes its eyes with what the chat is doing\. This is every face it can make\.'\)/, 'the section keeps its key');
  assert.match(tsx, /tr\('Point at an expression, or tap it, to see it\. Follow system: still when the system asks for less motion\. Full moves it even then, and Reduced keeps it still\.'\)/, 'and the pointer tip is its own line, saying what each motion mode plays');
});

test('the settings catalogue moves the expression the pointer is on, and no other', () => {
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  /* One loop at a time: seven faces breathing at once would read as a fault,
     so every tile but the one under the pointer is still, and the moving one
     is the mood's own animation, not a copy declared again here. Written
     over everything in a tile, so a mood that animates something new is
     frozen without a new selector. Only a pointer that can hover is answered:
     a touch screen keeps `:hover` on after a tap, and the tile would breathe
     for good. */
  assert.match(css, /@media \(hover: hover\) \{\s*\.nono-settings__expression:not\(:hover\) \.nono\[data-mood\] \*,\s*\.nono-settings__expression:not\(:hover\) \.nono\[data-mood\] \*::before,\s*\.nono-settings__expression:not\(:hover\) \.nono\[data-mood\] \*::after \{ animation: none; \}\s*\}/, 'every tile but the pointed one waits still, where a pointer can hover');
  assert.doesNotMatch(css, /\.nono-settings__expression:not\(:hover\) \.nono\[data-mood='/, 'and no mood has to be named for it');
});

test('a touch screen asks for one breath with a tap, and never keeps it', () => {
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  assert.match(css, /@media \(hover: none\) \{\s*\.nono-settings__expression:not\(\[data-look\]\) \.nono\[data-mood\] \*,\s*\.nono-settings__expression:not\(\[data-look\]\) \.nono\[data-mood\] \*::before,\s*\.nono-settings__expression:not\(\[data-look\]\) \.nono\[data-mood\] \*::after \{ animation: none; \}\s*\}/, 'without a look, every tile is still');
  const page = readFileSync(resolve(import.meta.dirname, '..', 'src', 'components', 'NonoSettings.tsx'), 'utf8');
  assert.match(page, /if \(!window\.matchMedia\('\(hover: none\)'\)\.matches\)/, 'only a finger asks for it');
  assert.match(page, /figure\.dataset\.look = '';/, 'the tap starts one breath');
  assert.match(page, /delete figure\.dataset\.look;/, 'and takes it back after the loop');
  assert.match(page, /const LOOK_MS = 2900;/, 'one whole loop of the slowest mood');
});

test('every loop on Nono is registered, and its crosses are inside the checks', () => {
  const root = resolve(import.meta.dirname, '..');
  const css = readFileSync(resolve(root, 'src', 'styles', 'nono.css'), 'utf8');
  const audit = readFileSync(resolve(root, 'scripts', 'audit-ui.mjs'), 'utf8');
  const motion = readFileSync(resolve(root, 'scripts', 'motion.mjs'), 'utf8');
  /* Every `nono-` animation that loops has to be on the audit's allowlist, and
     its duration on the audit's token list: a loop the stylesheet adds without
     that is one nobody registered. */
  const loops = new Set([...css.matchAll(/animation:\s*(nono-[a-z-]+)[^;]*infinite/g)].map((m) => m[1]));
  assert.deepEqual([...loops].sort(), ['nono-oops-breathe', 'nono-twist-back', 'nono-twist-face-back', 'nono-twist-face-front', 'nono-twist-face-mid', 'nono-twist-front', 'nono-twist-mid', 'nono-zzz'], 'the loops the stylesheet declares');
  const allow = audit.slice(audit.indexOf('const INFINITE_OK'), audit.indexOf('const LAYOUT_PROPS'));
  for (const name of loops) assert.ok(allow.includes(`'${name}'`), `${name} is on the audit's allowlist`);
  /* The crosses breathe on the eye's pseudos, which a selector of elements
     never sees: the budget reads the two pseudos, and the stage reads a cross
     with motion reduced, or that loop would be the one nobody watches. */
  assert.match(motion, /for \(const pseudo of \[null, '::before', '::after'\]\)/, 'the loop budget reads the two pseudos');
  assert.match(motion, /getComputedStyle\(eye, '::before'\)\.animationName/, 'and the stage reads a cross');
});

test('a failed reply turns the eyes into two red crosses that breathe', () => {
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  /* Two bars on each eye, not a box of their own: a blink has to dim the bars
     with the whole eye, so the breathing is the bars' own fade. The eye itself
     squares from 8×24 into 12×12 to hold them, the one box an expression
     changes, and the pair grows in its own corner rather than laying the
     transcript out again. */
  assert.match(css, /\.nono\[data-mood='oops'\] \.nono__eye::before \{ rotate: 45deg; \}/, 'one bar leans one way');
  assert.match(css, /\.nono\[data-mood='oops'\] \.nono__eye::after \{ rotate: -45deg; \}/, 'and the other crosses it');
  assert.match(css, /animation: nono-oops-breathe 1\.9s var\(--ns-ease-in-out\) infinite/, 'the bars breathe on the app\'s symmetric curve');
  assert.match(css, /@keyframes nono-oops-breathe \{\s*0%, 100% \{ opacity: 1; \}\s*50% \{ opacity: \.42; \}\s*\}/, 'one soft dip of the breath');
  assert.doesNotMatch(css, /@keyframes nono-oops \{/, 'the old two-dip fade is gone');
  assert.match(css, /\.nono\[data-mood='oops'\] \.nono__eye \{[\s\S]{0,120}width: 12px;\s*height: 12px;/, 'the eye squares to hold the two crosses');
  assert.match(css, /\.nono\[data-mood='oops'\] \.nono__eye \{[\s\S]{0,200}background: none;/, 'and the eye itself paints no red box');
  /* The rule's own block, read in full rather than through a window of
     characters: a 900-character window passed wherever the declaration was,
     and kept passing if the rule lost it. Read against the whole rule, it
     fails there too. */
  const oopsEye = css.match(/\.nono\[data-mood='oops'\] \.nono__eye \{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.ok(oopsEye, 'the eye of a failed reply has a rule');
  assert.match(oopsEye, /clip-path: none;/, 'the bars are not cut at the two crossing points');
  /* The glow is added to the crosses, never painted in place of them: a halo
     in the palette's own red around each bar, so the failure glows. It fades
     with the bars' breath, since a bar's opacity dims its shadow too. */
  const oopsBars = css.match(/\.nono\[data-mood='oops'\] \.nono__eye::before,\s*\.nono\[data-mood='oops'\] \.nono__eye::after \{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.ok(oopsBars, 'the crosses of a failed reply have a rule');
  assert.match(oopsBars, /background: var\(--ns-danger\);/, 'the bars keep their own red');
  assert.match(oopsBars, /box-shadow: 0 0 5px 1px color-mix\(in srgb, var\(--ns-danger\) 60%, transparent\);/, 'the bars carry a glow of the palette\u2019s red');
});

test('a happy reply turns the eyes into two triangles in the blue', () => {
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  /* The triangle is the eye's clip, not a rotation: the inset rim follows the
     shape it is painted on, so the edge stays, and the base's clip-path
     transition carries the morph, so the squint arrives and the triangle comes
     with it. The blue is a token of its own (`--nono-happy`), never `--ns-info`:
     the light CRT theme's info is a deep teal, which drew a night sky there. */
  const squint = css.match(/\.nono\[data-mood='happy'\] \.nono__eye,\s*\.nono\[data-mood='done'\] \.nono__eye \{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.ok(squint, 'the happy and done eyes share their squint');
  assert.match(squint, /scale: 1 \.62;/, 'the squint the arrival settles on stays');
  assert.match(squint, /clip-path: polygon\(50% 0%, 100% 100%, 0% 100%\);/, 'the eye is a triangle, point up');
  const happy = css.match(/\.nono\[data-mood='happy'\] \.nono__eye \{ (background:[^;]+;) \}/)?.[1] ?? '';
  assert.ok(happy, 'the happy eye has its paint');
  assert.match(happy, /background: var\(--nono-happy, var\(--ns-info\)\);/, 'the triangles keep the happy blue, with the palette’s info only as a fallback');
  assert.doesNotMatch(happy, /background: var\(--ns-info\);/, 'the deep teal of a palette’s info never paints the smile');
});

test('an answer that came all right is the happy squint in green, nodding yes', () => {
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  /* The confirmation is the same two triangles as the happy face, painted in
     the green of success, and the pair nods twice as if saying yes. The green
     is a token of its own, never the palette's amber accent: on the light CRT
     theme the accent is amber, and the sign would read as a warning. */
  const done = css.match(/\.nono\[data-mood='done'\] \.nono__eye \{ (background:[^;]+;) \}/)?.[1] ?? '';
  assert.ok(done, 'the done eye has its paint');
  assert.match(done, /background: var\(--nono-done, var\(--ns-accent\)\);/, 'the sign is the green, with the accent only as a fallback');
  assert.doesNotMatch(done, /background: var\(--ns-accent\);/, 'the amber accent never paints the confirmation');
  const squint = css.match(/\.nono\[data-mood='happy'\] \.nono__eye,\s*\.nono\[data-mood='done'\] \.nono__eye \{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(squint, /scale: 1 \.62;/, 'the eyes take the happy squint');
  assert.match(squint, /clip-path: polygon\(50% 0%, 100% 100%, 0% 100%\);/, 'each eye is a triangle, point up');
  assert.doesNotMatch(css, /\.nono\[data-mood='done'\] \.nono__eye:(first|last)-child \{ rotate:/, 'the old check strokes are gone');
  const frames = css.match(/@keyframes nono-done-nod \{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(frames, /0%, 100% \{ transform: translateY\(0\); \}/, 'the pair starts and ends where it sits');
  assert.match(frames, /translateY\(2\.5px\)/, 'it dips down, as a nod');
  assert.match(css, /\.nono\[data-mood='done'\] \.nono__eyes \{ --nono-moment: nono-done-nod; \}/, 'the done pair names its nod');
  const live = css.match(/:is\(\.nono\[data-mood='happy'\], \.nono\[data-mood='done'\]\) \.nono__eyes \{\s*animation: var\(--nono-moment\) ([^;]+);\s*\}/)?.[1] ?? '';
  assert.ok(live, 'the two moments share their rule');
  assert.match(live, /var\(--ns-t-choreo\)/, 'the moment keeps the choreo token, so a lesser-motion page collapses it');
  assert.match(live, / 1$/, 'the moment is one iteration, never a loop');
  assert.match(css, /\.nono-settings__expression :is\(\.nono\[data-mood='happy'\], \.nono\[data-mood='done'\]\) \.nono__eyes \{ animation: none; \}/, 'the resting catalogue tile does not nod or bounce');
  for (const gate of [
    /:root:not\(\[data-motion='full'\]\) :is\(\.nono\[data-mood='happy'\], \.nono\[data-mood='done'\]\) \.nono__eyes/,
    /\[data-motion='reduced'\] :is\(\.nono\[data-mood='happy'\], \.nono\[data-mood='done'\]\) \.nono__eyes/,
    /:is\(\.nono\[data-quiet\]\[data-mood='happy'\], \.nono\[data-quiet\]\[data-mood='done'\]\) \.nono__eyes/,
  ]) assert.match(css, gate, `a lesser-motion door stops the moment (${gate})`);
  const layer = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nostroma', 'tokens.css'), 'utf8');
  const crt = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nostroma-crt.css'), 'utf8');
  assert.match(layer, /--nono-done:#12854a;/, 'the layer’s light theme paints it green');
  assert.match(layer, /--nono-done:#34d399;/, 'and its dark theme');
  assert.match(crt, /--nono-done: #12854a;/, 'the CRT’s cream page too');
  assert.match(crt, /--nono-done: #34d399;/, 'and its dark page');
});

test('a happy face arrives with one bounce, and every lesser-motion door stops it', () => {
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  /* The bounce is a greeting, not a loop: one iteration, on the pair's free
     property (`transform`), because a look owns `translate`, the lean owns
     `rotate` and a blink owns `scale`. Its length is the choreo token, so the
     app's own reduced-motion scale collapses it as it does the read. */
  assert.match(css, /\.nono\[data-mood='happy'\] \.nono__eyes \{ --nono-moment: nono-happy-bounce; \}/, 'the happy pair names its bounce');
  const frames = css.match(/@keyframes nono-happy-bounce \{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(frames, /0%, 100% \{ transform: translateY\(0\); \}/, 'the pair comes back to where it was');
  assert.doesNotMatch(frames, /translate:/, 'the bounce never takes the look’s own `translate`');
  /* The catalogue is still at rest: the bounce is asked for by the pointer or
     the tap, and the resting tile declares none. */
  assert.match(css, /\.nono-settings__expression :is\(\.nono\[data-mood='happy'\], \.nono\[data-mood='done'\]\) \.nono__eyes \{ animation: none; \}/, 'the resting catalogue tile does not bounce');
  for (const gate of [
    /:root:not\(\[data-motion='full'\]\) :is\(\.nono\[data-mood='happy'\], \.nono\[data-mood='done'\]\) \.nono__eyes/,
    /\[data-motion='reduced'\] :is\(\.nono\[data-mood='happy'\], \.nono\[data-mood='done'\]\) \.nono__eyes/,
    /:is\(\.nono\[data-quiet\]\[data-mood='happy'\], \.nono\[data-quiet\]\[data-mood='done'\]\) \.nono__eyes/,
  ]) assert.match(css, gate, `a lesser-motion door stops the bounce (${gate})`);
});

test('the happy blue is a token of its own, sky in every palette', () => {
  /* Both palettes, both themes: the token is declared beside `--ns-info` and is
     the same sky blue in the layer. The CRT light page is cream, so its info is
     a deep teal there and the token must override it, or the triangles go
     navy again. Measured with scripts/contrast.mjs (2.51:1 over the cream
     page), and the rim keeps the edge at 3.37:1. */
  const layer = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nostroma', 'tokens.css'), 'utf8');
  const crt = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nostroma-crt.css'), 'utf8');
  const sky = /--nono-happy:\s*#0f97ff;/;
  const dark = /--nono-happy:\s*(#3aa9ff|#5ad7ff);/;
  assert.match(layer, sky, 'the layer’s light theme paints the smile sky blue');
  assert.match(layer, dark, 'and its dark theme too');
  assert.match(crt, sky, 'the CRT’s cream page paints the smile sky blue, not its teal info');
  assert.match(crt, dark, 'and its dark page too');
  const light = crt.slice(crt.indexOf('light: amber paper'), crt.indexOf('/* ------------------------------------------------------- dark'));
  assert.match(light, /--ns-info: #0a5b6b;/, 'the light info is still the deep teal, untouched');
  assert.match(light, sky, 'while the smile keeps the sky blue');
});

test('the face lifts off the page with a shadow of the palette’s ink', () => {
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  /* A filter, not a box-shadow: the eye's clip-path cuts a box-shadow outside
     the shape it draws, so the shadow is painted after the cut and follows the
     two eyes and the ring beside them. The ink is dark on the paper and light
     on the dark page, so one declaration lifts the face on either background,
     and it is a depth cue, never the edge: the rim keeps the boundary. */
  const eyes = css.match(/^\.nono__eyes \{([\s\S]*?)\n\}/m)?.[1] ?? '';
  assert.ok(eyes, 'the pair has a rule');
  assert.match(eyes, /filter:[\s\S]*?drop-shadow\(0 1px 2px color-mix\(in srgb, var\(--ns-ink\) 40%, transparent\)\)/, 'the pair casts a soft shadow of the ink');
  /* A little glow, weaker than the offer's 6px halo, so the resting face has
     light of its own without stealing the halo a cue uses to speak. */
  assert.match(eyes, /drop-shadow\(0 0 3px color-mix\(in srgb, var\(--nono-eye, var\(--ns-white\)\) 40%, transparent\)\)/, 'the pair carries a faint bloom of the eye\u2019s own light');
  /* The prose of the comment names the box-shadow it is not: only the
     declarations are read here. */
  assert.doesNotMatch(eyes.replace(/\/\*[\s\S]*?\*\//g, ''), /box-shadow:/, 'the shadow is not asked of the eye, whose clip-path would cut it');
});

test('a failed reply stays still where motion is off, or Nono is quiet', () => {
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.nono\[data-mood='oops'\] \.nono__eye::before,\s*\.nono\[data-mood='oops'\] \.nono__eye::after \{ animation: none; \}\s*\}/, 'the crosses stay with reduced motion');
  assert.match(css, /\[data-motion='reduced'\] \.nono\[data-mood='oops'\] \.nono__eye::before,[\s\S]{0,200}\.nono\[data-quiet\] .*animation: none;/, 'the app switch and the person\'s quiet stop it too');
});

test('a failed reply wins over a mood, and turns the eyes to the danger colour', () => {
  assert.match(page({ problem: true, streaming: true }), /data-mood="oops"/);
});

test('the offer keeps its halo: the eye is not clipped while it has something to say', () => {
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  /* The base cuts the eye to the shape it draws, so the corner follows a look;
     the halo the offer paints sits outside that shape, so the eye is left
     unclipped while it has something to say. */
  assert.match(css, /\.nono__eye \{[\s\S]{0,1600}?clip-path: inset\(0 round/, 'the resting eye is cut to its corner');
  /* The offer's own block, read in full the way the crosses' is above: a
     window of 1400 characters passed wherever the declaration was, and kept
     passing if the rule lost it. It sits under `:where` so it outranks the
     base eye and yields to every mood's own shape (the triangles a flattened
     clip erased); this reads the rule as it is written. */
  const offerEye = css.match(/\.nono:where\(\[data-offer\]\) \.nono__eye \{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.ok(offerEye, 'the offer has a rule on the eye');
  assert.match(offerEye, /clip-path: none;/, 'and the offer leaves it unclipped for the halo');
});

test('a failed reply is the first thing Nono says, and it offers the retry', () => {
  assert.deepEqual(cue({ problem: true, away: true, long: true, copied: true }), { id: 'problem', action: 'retry' });
});

test('an idle conversation has nothing to say about itself', () => {
  assert.equal(cue({ problem: false, away: false, long: false, copied: false }), null);
});

test('the way back to the end comes before a long answer, which comes before a copy', () => {
  assert.deepEqual(cue({ problem: false, away: true, long: true, copied: true }), { id: 'away', action: 'jump' });
  assert.deepEqual(cue({ problem: false, away: false, long: true, copied: true }), { id: 'long', action: 'copy' });
  assert.deepEqual(cue({ problem: false, away: false, long: false, copied: true }), { id: 'copied', action: 'ask' }, 'a copy is answered by writing the next message');
});

test('the face follows one order: fault, question, finished answer, reply, attention, squint', () => {
  const off = { problem: false, waiting: false, done: false, streaming: false, attentive: false, content: false };
  assert.equal(mood(off), 'idle');
  assert.equal(mood({ ...off, content: true }), 'happy');
  assert.equal(mood({ ...off, attentive: true, content: true }), 'curious');
});

test('the expressions that are moments make one sound each, and the ambient ones stay quiet', () => {
  assert.equal(moodSound('oops'), 'error', 'a failed reply');
  assert.equal(moodSound('annoyed'), 'warn', 'a refused or failed step');
  assert.equal(moodSound('waiting'), 'info', 'a question for the person');
  assert.equal(moodSound('done'), 'success', 'the answer just ended');
  assert.equal(moodSound('sad'), 'stop', 'a long answer let the face down');
  for (const quiet of ['idle', 'curious', 'happy', 'thinking']) {
    assert.equal(moodSound(quiet), null, `${quiet} follows the pointer or says itself, so it stays quiet`);
  }
  const source = readFileSync(resolve(import.meta.dirname, '..', 'src', 'components', 'Nono.tsx'), 'utf8');
  assert.match(source, /const sound = soundForMood\(mood\);\s*if \(sound\) playRetroSound\(sound\);/, 'a change of expression reaches the retro player');
  assert.match(source, /if \(hidden\) \{ lastMood\.current = null; return; \}/, 'a hidden face announces nothing when it comes back');
});

test('a refused step makes the face cross, and a long answer lets it down', () => {
  const root = resolve(import.meta.dirname, '..');
  const css = readFileSync(resolve(root, 'src', 'styles', 'nono.css'), 'utf8');
  const off = { problem: false, waiting: false, tool: false, done: false, streaming: false, long: false, attentive: false, content: false };
  /* A step that failed or was refused comes before the end of the reply, the
     way the cue's own order puts it, but a question the person still has to
     answer is worth more than either. A long answer that has come sits with
     the face until the next turn asks for something else, so typing does not
     cheer it up and the end of the answer does not hide it. */
  assert.equal(mood({ ...off, tool: true }), 'annoyed', 'a refused step: the face is cross');
  assert.equal(mood({ ...off, tool: true, done: true }), 'annoyed', 'the end of the reply does not hide it');
  assert.equal(mood({ ...off, tool: true, waiting: true }), 'waiting', 'a question comes before it');
  assert.equal(mood({ ...off, long: true }), 'sad', 'a long answer that has come: the face is sad');
  assert.equal(mood({ ...off, long: true, attentive: true }), 'sad', 'typing does not cheer it up first');
  assert.equal(mood({ ...off, long: true, done: true }), 'done', 'the end of the answer has its own turn first');
  /* The pair foreshortens only on the side it turns to. The two cross faces
     cut the top of each eye alone, on a diagonal: the inner-top corner is the
     high one when the face is sad, the outer-top corner when it is cross. */
  assert.match(css, /\.nono\[data-mood='sad'\] \.nono__eye:first-child \{ clip-path: polygon\(0 4px, 100% 0, 100% 100%, 0 100%\); \}/, 'sad: the left eye drops towards the outside');
  assert.match(css, /\.nono\[data-mood='sad'\] \.nono__eye:last-child \{ clip-path: polygon\(0 0, 100% 4px, 100% 100%, 0 100%\); \}/, 'and the right one too');
  assert.match(css, /\.nono\[data-mood='annoyed'\] \.nono__eye:first-child \{ clip-path: polygon\(0 0, 100% 4px, 100% 100%, 0 100%\); \}/, 'annoyed: the left eye drops towards the middle');
  assert.match(css, /\.nono\[data-mood='annoyed'\] \.nono__eye:last-child \{ clip-path: polygon\(0 4px, 100% 0, 100% 100%, 0 100%\); \}/, 'and the right one too');
  assert.equal(mood({ ...off, streaming: true, attentive: true }), 'thinking');
  assert.equal(mood({ ...off, done: true, streaming: true }), 'done');
  assert.equal(mood({ ...off, waiting: true, done: true }), 'waiting');
  assert.equal(mood({ ...off, problem: true, waiting: true }), 'oops', 'a failure still comes first');
});

test('anticipation cues sit after changed files and before a long answer, and are listed once', () => {
  const advisory = { name: 'lodash', version: '4.17.20', advisories: [{ id: 'GHSA-abcd-1234-efgh', summary: 'Prototype pollution', url: 'https://osv.dev/vulnerability/GHSA-abcd-1234-efgh' }], at: 1 };
  const stale = { id: 'chat-2', title: 'Other chat', key: 'chat-2:1' };
  const state = { problem: false, waiting: false, other: false, checks: false, rerun: false, tool: false, model: false, console: false, queued: false, away: false, changes: 2, long: true, finished: false, copied: false, unrun: 'npm run test', contextfull: 82, advisory, stale };
  assert.deepEqual(cueQueue(state).map((one) => one.id), ['changes', 'unrun', 'contextfull', 'advisory', 'stale', 'long'], 'the anticipation cues follow changed files and come before a long answer');
  assert.deepEqual(cue(state), { id: 'changes', action: 'show', count: 2 });
  assert.deepEqual(cue({ problem: false, changes: 0, long: false, unrun: 'npm run test' }), { id: 'unrun', action: 'checks', detail: 'npm run test' });
  assert.deepEqual(cue({ problem: false, changes: 0, long: false, contextfull: 82 }), { id: 'contextfull', action: 'compact', detail: '82' });
  assert.deepEqual(cue({ problem: false, changes: 0, long: false, advisory }), { id: 'advisory', action: 'websearch', detail: 'lodash 4.17.20 security advisory GHSA-abcd-1234-efgh' });
  assert.deepEqual(cue({ problem: false, changes: 0, long: false, stale }), { id: 'stale', action: 'chat', detail: 'chat-2' });
  assert.equal(cue({ problem: false, changes: 0, long: false }), null, 'with nothing to anticipate the queue falls through as before');
});

test('a cue for what needs the person comes before being away, and a copy offers a reply', () => {
  assert.deepEqual(cue({ problem: false, waiting: true, away: true, long: true, copied: false }), { id: 'waiting', action: 'answer' });
  assert.deepEqual(cue({ problem: false, away: true, long: true, copied: false }), { id: 'away', action: 'jump' });
  assert.deepEqual(cue({ problem: false, away: false, long: true, copied: false }), { id: 'long', action: 'copy' });
  assert.deepEqual(cue({ problem: false, away: false, long: false, copied: false, finished: true }), { id: 'finished' });
  assert.deepEqual(cue({ problem: false, away: false, long: false, copied: true }), { id: 'copied', action: 'ask' });
  assert.equal(cue({ problem: false, away: false, long: false, copied: false }), null);
});

test('Nono is visible and moving unless the person said otherwise, and only the two flags count', () => {
  const quiet = { quietFrom: -1, quietTo: -1, corner: 'bottom', webLookup: false, projectMemory: false, diagnosis: false, anticipation: false, noticeLog: false };
  assert.deepEqual(readNono({ getItem: () => null }), { hidden: false, quiet: false, muted: [], silentUntil: 0, ...quiet }, 'nothing saved: the assistant as it always was');
  assert.deepEqual(readNono({ getItem: () => JSON.stringify({ hidden: true, quiet: true }) }), { hidden: true, quiet: true, muted: [], silentUntil: 0, ...quiet });
  assert.deepEqual(readNono({ getItem: () => JSON.stringify({ hidden: 'yes', quiet: 1 }) }), { hidden: false, quiet: false, muted: [], silentUntil: 0, ...quiet }, 'only booleans count');
  assert.deepEqual(readNono({ getItem: () => '{not json' }), { hidden: false, quiet: false, muted: [], silentUntil: 0, ...quiet });
  assert.deepEqual(readNono(null), { hidden: false, quiet: false, muted: [], silentUntil: 0, ...quiet }, 'private mode, or no browser at all');
  assert.deepEqual(nonoDefaults, { hidden: false, quiet: false, muted: [], silentUntil: 0, ...quiet }, 'the default path is the one that already shipped');
  assert.deepEqual(readNono({ getItem: () => JSON.stringify({ muted: ['old tip', 7, ''], silentUntil: 'soon' }) }).muted, ['old tip'], 'only sentences are tips');
  assert.equal(readNono({ getItem: () => JSON.stringify({ corner: 'top' }) }).corner, 'top', 'the top corner is kept');
  assert.equal(readNono({ getItem: () => JSON.stringify({ corner: 'left' }) }).corner, 'bottom', 'anything else is the bottom corner');
  assert.equal(readNono({ getItem: () => JSON.stringify({ webLookup: true }) }).webLookup, true, 'the web lookup switch is kept when the person turned it on');
  assert.equal(readNono({ getItem: () => JSON.stringify({ webLookup: 'yes' }) }).webLookup, false, 'only a real on counts for web lookups');
  assert.equal(readNono({ getItem: () => JSON.stringify({ projectMemory: true }) }).projectMemory, true, 'the project memory switch is kept when the person turned it on');
  assert.equal(readNono({ getItem: () => JSON.stringify({ projectMemory: 'yes' }) }).projectMemory, false, 'only a real on counts for project memory');
  assert.equal(readNono({ getItem: () => JSON.stringify({ diagnosis: true }) }).diagnosis, true, 'the diagnosis switch is kept when the person turned it on');
  assert.equal(readNono({ getItem: () => JSON.stringify({ diagnosis: 'yes' }) }).diagnosis, false, 'only a real on counts for diagnosis from history');
  assert.equal(readNono({ getItem: () => JSON.stringify({ noticeLog: true }) }).noticeLog, true, 'the notice log switch is kept when the person turned it on');
  assert.equal(readNono({ getItem: () => JSON.stringify({ noticeLog: 'yes' }) }).noticeLog, false, 'only a real on counts for the notice log');
  assert.equal(nonoKey, 'nostroma.nono.prefs.v1', 'the key is the one the browser keeps');
});

test('a lookup offer waits below a failed step and carries its exact query', () => {
  const lookup = { kind: 'docs', query: 'api documentation' };
  assert.deepEqual(cue({ problem: false, tool: true, lookup, model: true }), { id: 'tool', action: 'step' }, 'a failed step still comes first');
  assert.deepEqual(cue({ problem: false, lookup, model: true }), { id: 'lookup', action: 'websearch', detail: 'api documentation' });
  assert.deepEqual(cueQueue({ problem: false, tool: true, lookup, model: true }).map((one) => one.id), ['tool', 'lookup', 'model'], 'each cue is listed once, in order');
});

test('a cue bubble closes when its reason is no longer waiting, never on a clock', () => {
  assert.equal(reasonEnded('problem', ['problem']), false, 'the reason still stands, so the bubble stays');
  assert.equal(reasonEnded('problem', []), true, 'the reply was retried and worked: nothing left to say');
  assert.equal(reasonEnded('problem', ['problem', 'waiting']), false, 'another cue can wait behind it without taking its bubble');
  assert.equal(reasonEnded('tool', ['problem']), true);
  assert.equal(reasonEnded('away', ['problem', 'away']), false, 'Next walked to a cue that is still waiting');
  assert.equal(reasonEnded('away', ['problem']), true, 'the cue the bubble shows is gone, so it closes');
  assert.equal(reasonEnded(null, ['problem']), false, 'a tip is not about a reason, so this rule never closes it');
  assert.equal(reasonEnded(null, []), false);
  assert.equal(closes('cue'), false, 'a cue still has no lifetime of its own');
});

test('a tool that failed or was refused is noticed, and a finished one is not', () => {
  assert.equal(toolBad({ tools: [{ state: 'error' }] }), true, 'a failed step counts');
  assert.equal(toolBad({ tools: [{ state: 'done' }, { state: 'denied' }] }), true, 'a refused step counts beside a finished one');
  assert.equal(toolBad({ tools: [{ state: 'done' }, { state: 'running' }] }), false, 'steps that finished or are running say nothing');
  assert.equal(toolBad({}), false, 'a reply with no steps says nothing');
  assert.equal(toolBad(undefined), false);
});

test('a tool that failed or was refused has its own cue, under a question and a failed reply', () => {
  assert.deepEqual(cue({ problem: false, waiting: false, away: true, long: true, copied: true, tool: true }), { id: 'tool', action: 'step' }, 'a step that went wrong outranks being scrolled away');
  assert.deepEqual(cue({ problem: false, waiting: true, tool: true }), { id: 'waiting', action: 'answer' }, 'a question the person has to answer now comes first');
  assert.deepEqual(cue({ problem: true, tool: true }), { id: 'problem', action: 'retry' }, 'the reply failing is still the first thing said');
  assert.deepEqual(cue({ problem: false, waiting: false, away: false, long: false, copied: false, tool: true, model: true }), { id: 'tool', action: 'step' }, 'a step that went wrong comes before a download');
  assert.equal(cue({ problem: false, away: false, long: false, copied: false, tool: false }), null);
});

test('an answer that touched files speaks about them before calling itself long', () => {
  assert.deepEqual(cue({ problem: false, away: false, long: true, copied: false, changes: 3 }), { id: 'changes', action: 'show', count: 3 });
  assert.deepEqual(cue({ problem: false, away: true, long: false, copied: false, changes: 1 }), { id: 'away', action: 'jump' }, 'a reader far from the end still comes first');
  assert.deepEqual(cue({ problem: false, away: false, long: false, copied: false, finished: true, changes: 2 }), { id: 'changes', action: 'show', count: 2 }, 'a finished reply that wrote files speaks about the files, not about being done');
  assert.equal(cue({ problem: false, away: false, long: false, copied: false, changes: 0 }), null, 'no files, nothing to say');
});

test('a window almost full has a tip of its own, said before the pool', () => {
  assert.deepEqual(situation({ tight: true }), { key: 'The context is almost full. /compact summarises the older messages.', text: 'The context is almost full. /compact summarises the older messages.', action: 'compact', why: 'The window is above 75% full.' });
  assert.equal(situation({ tight: false }), null, 'nothing happened: the general tips have the floor');
  assert.deepEqual(situation({ tight: false, full: true }),
    { key: 'The context is nearly full. Summarise the older messages.', text: 'The context is nearly full. Summarise the older messages.', action: 'compact', why: 'The window is above 90% full.' }, 'a window at its edge says to summarise now');
  assert.equal(situation({ tight: false, messages: 39 }), null, 'a chat that is still short says nothing');
  assert.deepEqual(situation({ tight: false, messages: 40 }),
    { key: 'This chat is long. A new chat starts with a clean context.', text: 'This chat is long. A new chat starts with a clean context.', action: 'newchat', why: 'This chat has 40 messages.' }, 'a long chat offers a clean one');
});

test('a long chat keeps its new-chat offer until the reply has finished', () => {
  assert.equal(situation({ tight: false, messages: 60, busy: true }), null,
    'a reply still arriving is not cut off by a new chat');
  assert.deepEqual(situation({ tight: false, messages: 60, busy: false }),
    { key: 'This chat is long. A new chat starts with a clean context.', text: 'This chat is long. A new chat starts with a clean context.', action: 'newchat', why: 'This chat has 60 messages.' },
    'once the answer is finished, the offer comes back');
  assert.deepEqual(situation({ tight: true, busy: true })?.action, 'compact',
    'the window almost full is still said while an answer arrives');
});

test('each of the thirteen tips carries the action it talks about', () => {
  const list = tips();
  assert.equal(list.length, 13, 'the rotation is thirteen tips');
  for (const one of list)
    assert.ok(one.action, `"${one.text}" has an action`);
  assert.equal(new Set(list.map(one => one.key)).size, 13, 'every tip has its own key');
  assert.equal(list.find(one => one.text.includes('/plan')).action, 'plan', 'the /plan tip writes the command');
  assert.equal(list.find(one => one.text.includes('/goal')).action, 'goal', 'the /goal tip writes the command');
  assert.equal(list.find(one => one.text.includes('general audit')).action, 'audit', 'the audit tip starts the project audit');
  assert.equal(list.find(one => one.text.startsWith('Drop a file')).action, 'ask', 'the attachment tip brings the caret to the box');
  assert.equal(list.find(one => one.text.includes('/research')).action, 'research', 'the research tip writes the command');
});

test('each screen beside the chat has its own advice, and no detour', () => {
  for (const surface of ['tasks', 'models', 'workbench']) {
    const list = screenTips(surface);
    assert.ok(list.length >= 2, `${surface} has advice of its own`);
    assert.ok(list.every(one => one.key.length > 0 && one.text.length > 0), 'each tip is keyed and said');
    assert.ok(list.every(one => one.action === undefined), 'the advice stays on the screen it talks about');
  }
  assert.notEqual(screenTips('tasks')[0].key, screenTips('models')[0].key, 'the screens do not repeat each other');
  assert.ok(everyTip().length > tips().length, 'the settings list meets every screen');
});

test('a tip is keyed by its English sentence, so hiding it survives a language change', async () => {
  const english = tips();
  assert.ok(english.every(one => one.key.length > 0), 'every tip carries a key');
  await setLanguage('es');
  const spanish = tips();
  await setLanguage('en');
  assert.deepEqual(spanish.map(one => one.key), english.map(one => one.key), 'the key does not change with the language');
  assert.notDeepEqual(spanish.map(one => one.text), english.map(one => one.text), 'the sentence does change; it is the translated one');
  assert.equal(english[0].key, 'Run a shell block from an answer in the Workbench terminal, instead of copying it.');
});

test('a tip that is ignored three times stops coming back', () => {
  const state = { last: 0, seen: [0], ignored: { two: TIP_TIRED } };
  const list = ['one', 'two', 'three'];
  const step = tip(list.length, state, () => 0, (i) => (state.ignored[list[i]] ?? 0) >= TIP_TIRED);
  assert.notEqual(list[step.index], 'two', 'the tired tip is not chosen');
  const all = { last: 0, seen: [], ignored: { one: TIP_TIRED, two: TIP_TIRED, three: TIP_TIRED } };
  const back = tip(list.length, all, () => 0, () => true);
  assert.notEqual(back.index, 0, 'with every tip tired the rotation still moves');
});

test('a tip says why it came, and the long-chat one counts the messages', () => {
  assert.match(situation({ tight: true }).why, /75%/, 'the window says how full it is');
  assert.match(situation({ tight: false, full: true }).why, /90%/, 'and the edge says the same');
  assert.equal(situation({ tight: false, messages: 40 }).why, 'This chat has 40 messages.');
  assert.equal(situation({ tight: false, messages: 40, busy: true }), null, 'and still waits for the answer');
});

test('a snoozed cue stays snoozed across a reload', () => {
  const store = new Map();
  const at = Date.now() + SNOOZE_MS;
  writeSnoozed({ problem: at }, { setItem: (k, v) => store.set(k, v) });
  const read = readSnoozed({ getItem: (k) => store.get(k) ?? null });
  assert.equal(read.problem, at, 'the wait was written');
  writeSnoozed({ problem: Date.now() - 1 }, { setItem: (k, v) => store.set(k, v) });
  assert.deepEqual(readSnoozed({ getItem: (k) => store.get(k) ?? null }), {}, 'a wait that passed is gone');
});

test('a right-click hides the face, and the header brings it back', () => {
  const tsx = readFileSync(resolve(root, 'src/components/Nono.tsx'), 'utf8');
  assert.match(tsx, /onContextMenu=\{\(event\) => \{ event\.preventDefault\(\); setSpeech\(null\); setNonoPrefs\(\{ hidden: true \}\); \}\}/,
    'the face handles the right-click itself');
  const header = readFileSync(resolve(root, 'src/components/ChatToolbar.tsx'), 'utf8');
  assert.match(header, /useNonoPrefs\(\)/, 'the header reads the switch');
  assert.match(header, /setNonoPrefs\(\{ hidden: !nono\.hidden \}\)/, 'and flips it');
  assert.match(header, /tr\(nono\.hidden \? 'Show Nono' : 'Hide Nono'\)/, 'saying which way it goes');
});

test('the project has a sentence of its own: its branch and the work not committed', () => {
  assert.equal(repoLine(null), null, 'no repository, nothing to say');
  assert.equal(repoLine({ branch: 'main', changed: 0 }), null, 'a clean tree has nothing to say');
  assert.equal(repoLine({ branch: null, changed: 1 }), 'One file is changed and not committed. Review it?');
  assert.equal(repoLine({ branch: 'main', changed: 3 }), 'On main, 3 files are changed and not committed. Review them?');
  assert.equal(repoLine({ branch: '  ', changed: 2 }), '2 files are changed and not committed. Review them?', 'a branch name that is only spaces is no branch');
});

test('the offer writes a request about the changes that are really there, and never sends it', () => {
  const onMain = reviewPrompt({ branch: 'main', changed: 3 });
  assert.match(onMain, /Review the 3 uncommitted files on main\./);
  assert.match(onMain, /what changed, anything risky, and the smallest next step/);
  assert.match(onMain, /go-ahead/, 'the request stops before changing anything');
  assert.match(reviewPrompt({ branch: null, changed: 1 }), /the one uncommitted file in this project/, 'one file is said in the singular, with no branch invented');
});

test('a downloading model, a sandbox error and a waiting message each have a cue', () => {
  assert.deepEqual(cue({ problem: false, away: true, long: false, copied: false, model: true }), { id: 'model' }, 'the model comes first: nothing else can run yet');
  assert.deepEqual(cue({ problem: false, away: true, long: false, copied: false, console: true }), { id: 'console', action: 'explain' });
  assert.deepEqual(cue({ problem: false, away: false, long: false, copied: true, queued: true }), { id: 'queued', action: 'jump' });
  assert.deepEqual(cue({ problem: false, away: true, long: true, copied: false, queued: true }), { id: 'queued', action: 'jump' }, 'a message waiting outranks being scrolled away: queueing moves the end, so away would take the turn every time');
  assert.deepEqual(cue({ problem: false, away: false, long: false, copied: false, console: true, queued: true }), { id: 'console', action: 'explain' }, 'an error outranks a queue');
});

test('the tips go through the unseen ones first, never repeat the one on screen, and keep going', () => {
  let state = { last: -1, seen: [] };
  const order = [];
  for (let i = 0; i < 6; i += 1) {
    const step = tip(6, state, () => 0);
    state = step.state;
    order.push(step.index);
  }
  assert.deepEqual(order, [0, 1, 2, 3, 4, 5], 'every tip is shown once before any comes back');
  const again = tip(6, state, () => 0);
  assert.notEqual(again.index, 5, 'the tip on screen is never the next one');
  assert.ok(again.index >= 0 && again.index < 6);
  assert.deepEqual(tip(1, { last: 0, seen: [0] }, () => 0.9), { index: 0, state: { last: 0, seen: [0] } }, 'one tip only repeats itself');
});

test('the ledger weighs the tip draw: a used tip comes sooner and a put-off one later', () => {
  const seen = { last: -1, seen: [0, 1, 2], ignored: {}, used: {} };
  const weight = (i) => (i === 2 ? 9 : 1);
  assert.equal(tip(3, seen, () => 0.25, () => false, weight).index, 2, 'the heavier candidate wins a draw inside its share');
  assert.equal(tip(3, seen, () => 0.05, () => false, weight).index, 0, 'the lighter candidates keep their share');
  assert.deepEqual(tip(3, seen, () => 0.1, () => false), { index: 0, state: { last: 0, seen: [0, 1, 2] } }, 'without the ledger the draw is the same as before');
  const zero = tip(3, seen, () => 0.5, () => false, () => 0);
  assert.ok(zero.index >= 0 && zero.index < 3, 'all weights at zero fall back to the plain draw');
});

test('a tip whose button was used rests for a month', () => {
  const now = Date.now();
  assert.equal(tipRest({ last: -1, seen: [] }, 'one', now), false, 'a tip never used is not resting');
  assert.equal(tipRest({ last: -1, seen: [], used: { one: now - 1000 } }, 'one', now), true, 'a used tip rests');
  assert.equal(tipRest({ last: -1, seen: [], used: { one: now - tipRestFor - 1 } }, 'one', now), false, 'and comes back after the rest');
});

test('every cue queues in the order of the one on screen, and the first is what the face picks', () => {
  const state = { problem: true, waiting: true, other: true, checks: true, rerun: true, tool: true, model: true, console: true, queued: true, away: true, changes: 2, long: true, finished: true, copied: true };
  const all = cueQueue(state);
  assert.deepEqual(all.map((one) => one.id), ['problem', 'waiting', 'other', 'checks', 'rerun', 'tool', 'model', 'console', 'queued', 'away', 'changes', 'long', 'finished', 'copied'], 'the queue is the priority, without a gap');
  assert.deepEqual(all[0], cue(state), 'the first of the queue is the one cueFor returns');
  assert.deepEqual(cueQueue({ ...state, problem: false, waiting: false, other: false, checks: false, rerun: false, tool: false, model: false, console: false, queued: false, away: false, long: false, finished: false, copied: false }), [{ id: 'changes', action: 'show', count: 2 }], 'the files count comes with its cue');
});

test('quiet hours cross midnight and wake the face at both edges', () => {
  const at = (h, m) => new Date(2026, 0, 5, h, m).getTime();
  assert.equal(quietIn({ quietFrom: 22 * 60, quietTo: 8 * 60 }, at(23, 0)), true, 'night is inside 22:00-08:00');
  assert.equal(quietIn({ quietFrom: 22 * 60, quietTo: 8 * 60 }, at(7, 59)), true, 'and so is the early morning');
  assert.equal(quietIn({ quietFrom: 22 * 60, quietTo: 8 * 60 }, at(8, 0)), false, 'the window ends at 08:00');
  assert.equal(quietIn({ quietFrom: 9 * 60, quietTo: 17 * 60 }, at(12, 0)), true, 'a window inside one day works too');
  assert.equal(quietIn({ quietFrom: -1, quietTo: 8 * 60 }, at(2, 0)), false, 'off when one edge is empty');
  assert.equal(silentWith({ quietFrom: 22 * 60, quietTo: 8 * 60, silentUntil: 0 }, at(23, 0)), true, 'the window silences Nono');
  assert.equal(nextSilent({ quietFrom: 22 * 60, quietTo: 8 * 60, silentUntil: 0 }, at(12, 0)), at(22, 0), 'the next edge is tonight');
  assert.equal(nextSilent({ quietFrom: 22 * 60, quietTo: 8 * 60, silentUntil: 0 }, at(23, 0)), new Date(2026, 0, 6, 8, 0).getTime(), 'and after midnight it is the morning');
});

test('the tip state survives a reload in the browser store and ignores junk', () => {
  const memory = new Map();
  const store = { getItem: k => memory.get(k) ?? null, setItem: (k, v) => { memory.set(k, v); } };
  assert.deepEqual(readTips(store), { last: -1, seen: [], ignored: {}, used: {} });
  saveTips({ last: 3, seen: [1, 3] }, store);
  assert.deepEqual(readTips(store), { last: 3, seen: [1, 3], ignored: {}, used: {} });
  store.setItem('nostroma.nono.tips.v1', '{"last":"x","seen":[1,"a"]}');
  assert.deepEqual(readTips(store), { last: -1, seen: [1], ignored: {}, used: {} }, 'junk is dropped, what still makes sense is kept');
});

test('a tip closes itself; a cue waits for the person to close it', () => {
  assert.equal(tipLife, 9000, 'a tip stays nine seconds');
  assert.equal(closes('tip'), true, 'a tip goes on its own');
  assert.equal(closes('cue'), false, 'a cue about the conversation never takes itself away');
});

test('a long answer is measured in screens, not characters', () => {
  assert.equal(longScreens, 1.5);
  assert.equal(longEnough({ scrollHeight: 700 }, 800), false);
  assert.equal(longEnough({ scrollHeight: 1201 }, 800), true);
  assert.equal(longEnough(null, 800), false);
  assert.equal(longEnough({ scrollHeight: 5000 }, 0), false, 'no viewport, no claim');
});

/* The tip's clock is wiring, not arithmetic: tipWait, whatIsLeft and closesItself
   are covered above, pure. What no test had was the effect that uses them: that
   a tip arms a setTimeout, that the pointer or the keyboard inside the bubble
   holds the countdown where it is and that leaving re-arms what was left, and
   that a second tip takes the clock over. That needs a DOM and a clock someone
   else drives, which is withLiveNono above. */
test('the tip arms its own clock, holds it while it is being read, and hands it to the next tip', async () => {
  await withLiveNono(async ({ w, advance, render }) => {
    await render({});

    const tip = () => w.document.querySelector('.nono__tip');
    const button = () => w.document.querySelector('.nono__face');
    const clickFace = () => flush(() => { button().dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const pointer = (type) => flush(() => { tip().dispatchEvent(new w.MouseEvent(type, { bubbles: true, relatedTarget: null })); });
    const focus = (type) => flush(() => { tip().dispatchEvent(new w.FocusEvent(type, { bubbles: true, relatedTarget: null })); });

    assert.equal(tip(), null, 'nothing is open before the first click');

    /* 1. It arms: the click opens a tip and it goes on its own clock at 9 s. */
    await clickFace();
    assert.ok(tip(), 'the click opens a tip');
    assert.equal(button().getAttribute('aria-expanded'), 'true');
    await advance(tipLife - 100);
    assert.ok(tip(), 'the tip is still there 100 ms before its lifetime');
    await advance(200);
    assert.equal(tip(), null, 'the tip closes itself once its lifetime is up');

    /* 2. The pointer inside the bubble holds it: 60 s with the pointer there
       and it is still open, then it closes with the second that was left. */
    await clickFace();
    const first = tip().textContent;
    await advance(8000);
    await pointer('pointerover');
    await advance(60000);
    assert.ok(tip(), 'a tip the pointer rests on does not close');
    assert.equal(tip().textContent, first, 'holding the countdown does not swap the tip');
    await pointer('pointerout');
    await advance(500);
    assert.ok(tip(), 'leaving does not finish the countdown at once');
    await advance(700);
    assert.equal(tip(), null, 'it closes with what was left, about a second');

    /* 3. The keyboard inside the bubble holds it the same way. */
    await clickFace();
    await advance(4000);
    await focus('focusin');
    await advance(60000);
    assert.ok(tip(), 'a tip the keyboard is inside does not close');
    await focus('focusout');
    await advance(4500);
    assert.ok(tip(), 'focus leaving does not finish the countdown at once');
    await advance(700);
    assert.equal(tip(), null, 'it closes with what was left, about five seconds');

    /* 4. The next tip takes the clock over. The click shows the next tip, the
       timer the first one armed never fires into it, and what it inherits is
       what was left of the one before: a full lifetime would keep it nine
       seconds, this one closes about a second later. That is what this wiring
       does today -- speak() resets the countdown and then the effect's cleanup
       writes the remainder over it -- so the test pins it rather than claiming
       a fresh lifetime. */
    await clickFace();
    const before = tip().textContent;
    await advance(8000);
    await clickFace();
    assert.notEqual(tip().textContent, before, 'the second click shows the next tip');
    await advance(500);
    assert.ok(tip(), 'the hand-over does not cut the countdown to nothing');
    await advance(1200);
    assert.equal(tip(), null, 'it closes on what was left of the first tip, not a fresh lifetime');
  });
});

/* Silence is a pause, not a dismissal. The tip that was open when the hour
   starts is held, and the screen has to bring it back by itself when that hour
   ends: no reload, no click. This one runs on real timers, not the fake clock
   above, because what it checks is the component's own wait: a short pause is
   the same code path as the hour, and real time is what React and the browser
   timer use. */
test('hiding a tip offers an Undo, and Undo brings the same tip back', async () => {
  await withLiveNono(async ({ w, render }) => {
    await render({});
    const tip = () => w.document.querySelector('.nono__tip');
    const face = () => w.document.querySelector('.nono__face');
    const click = (el) => flush(() => { el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const button = (text) => [...tip().querySelectorAll('button')].find((one) => one.textContent === text);

    await click(face());
    const said = tip().textContent;
    assert.ok(button('Hide this tip'), 'the tip can be put away');

    await click(button('Hide this tip'));
    assert.match(tip().textContent, /Tip hidden/, 'the bubble says it was hidden');
    assert.ok(button('Undo'), 'and offers to take the click back');

    await click(button('Undo'));
    assert.equal(tip().textContent, said, 'the same tip comes back');
  });
});

/* A failure and a question to answer are what silence cannot hold: they are the
   two things that need a person. The face still stays; the bubble does not. */
test('a failed reply keeps its bubble and its Explain it during silence', async () => {
  await withLiveNono(async ({ w, render }) => {
    await render({});
    writeNono({ silentUntil: Date.now() + 60_000 });
    await render({ problem: true, failure: 'the engine stopped' });

    const tip = w.document.querySelector('.nono__tip');
    assert.ok(tip, 'the failure is said during the silence');
    assert.match(tip.textContent, /That reply failed/, 'with its own line');
    assert.match(tip.textContent, /The last reply failed/, 'and the reason under it');
    const explain = [...tip.querySelectorAll('button')].find((one) => one.textContent === 'Explain it');
    assert.ok(explain, 'the failure can be handed to the chat as a question');
    writeNono({ silentUntil: 0 });
  });
});

test('a screen beside the chat says its own advice', async () => {
  await withLiveNono(async ({ w, render, flush }) => {
    await render({ surface: 'tasks' });
    const face = w.document.querySelector('.nono__face');
    assert.ok(face, 'the face is on the tasks screen too');
    assert.equal(face.closest('.nono').dataset.surface, 'tasks');
    await flush(() => { face.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const tip = w.document.querySelector('.nono__tip');
    assert.ok(tip, 'a click opens advice');
    assert.ok(screenTips('tasks').some((one) => tip.textContent.includes(one.text)), 'and it is the tasks advice');
    assert.equal(tip.querySelector('.nono__act'), null, 'with no button that would leave the screen');
  });
});

test('the face sits in the corner the person chose, in the chat and on the screens', () => {
  const chat = readFileSync(join(root, 'src/screens/Chat.tsx'), 'utf8');
  assert.match(chat, /const nonoCorner = useNonoPrefs\(\)\.corner;/, 'the chat reads the chosen corner');
  assert.match(chat, /\{nonoCorner === 'top' \? face : null\}/, 'top draws it under the toolbar');
  assert.match(chat, /\{nonoCorner === 'bottom' \? face : null\}/, 'bottom draws it above the composer');
  const app = readFileSync(join(root, 'src/app/App.tsx'), 'utf8');
  assert.match(app, /<Nono surface="tasks" \/>/, 'tasks has the face');
  assert.match(app, /<Nono surface="models" \/>/, 'models has the face');
  const bench = readFileSync(join(root, 'src/components/Workbench.tsx'), 'utf8');
  assert.match(bench, /<Nono surface="workbench" \/>/, 'the dock has its own');
  assert.match(bench, /data-workbench-open/, 'and the chat waits behind it');
  const css = readFileSync(join(root, 'src/styles/nono.css'), 'utf8');
  const tsx = readFileSync(join(root, 'src/components/Nono.tsx'), 'utf8');
  assert.ok(css.includes(".app[data-focus='true'] .nono:not([data-surface='chat']) { display: none; }"), 'focus keeps the chat face and puts away the other screens');
  assert.match(tsx, /return surface === 'chat' \? kept : \{ \.\.\.kept, x: Math\.min\(0, kept\.x\) \};/, 'a place kept for the chat does not push the dock face over its close button');
  assert.match(css, /\.app:has\(\.nono\[data-surface='tasks'\]\[data-corner='top'\]\) \.main__head,\s*\.app:has\(\.nono\[data-surface='models'\]\[data-corner='top'\]\) \.main__head \{\s*padding-inline-end: 72px;/, 'the screens keep their header controls left of the top face');
  assert.match(css, /\.app:has\(\.nono\[data-surface='tasks'\]\[data-corner='top'\]\) \.mobile-bar,\s*\.app:has\(\.nono\[data-surface='models'\]\[data-corner='top'\]\) \.mobile-bar \{\s*padding-inline-end: 64px;/, 'and the mobile bar keeps New chat left of it');
  assert.match(css, /\[data-frame='none'\] \.nono\[data-surface\]:not\(\[data-surface='chat'\]\)\[data-corner='top'\] \{\s*inset-block-start: calc\(var\(--ns-winbar-h\) \+ 24px\);/, 'the desktop window bar does not cut the top face');
  assert.match(css, /\.nono\[data-surface='workbench'\]\[data-corner='top'\] \{\s*inset-inline-end: 58px;/, 'the dock\'s top face sits beside its close button');
});

test('a tip closed by silence comes back by itself when the hour ends, without a reload', async () => {
  const jsdom = await import('jsdom');
  const { JSDOM } = jsdom.default ?? jsdom;
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
  const w = dom.window;
  const waited = (ms) => new Promise((done) => setTimeout(done, ms));
  const names = ['Element', 'Node', 'HTMLElement', 'Event', 'MouseEvent', 'FocusEvent', 'getComputedStyle', 'localStorage', 'MessageChannel'];
  const had = {};
  for (const name of names) {
    had[name] = Object.prototype.hasOwnProperty.call(globalThis, name) ? globalThis[name] : undefined;
    if (w[name] !== undefined) globalThis[name] = w[name];
  }
  const hadWindow = globalThis.window;
  const hadDocument = globalThis.document;
  const hadActEnv = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = w;
  globalThis.document = w.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;

  /* No act() here: the wait is real, and what the test wants to see is a
     browser doing nothing and then a bubble. A poll after each step is enough. */
  const until = async (yes, ms) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (yes()) return true;
      await waited(20);
    }
    return yes();
  };

  let root = null;
  try {
    /* The component from the moments bundle, so it reads the same prefs stub
       `prefsLive` writes, not the real browser store of the other bundle. */
    root = moments.createRoot(w.document.getElementById('root'));
    root.render(moments.React.createElement(moments.Nono, {}));
    const tip = () => w.document.querySelector('.nono__tip');
    const face = () => w.document.querySelector('.nono__face');
    await until(face, 2000);

    face().click();
    assert.ok(await until(tip, 2000), 'a tip is open before the pause starts');
    const said = tip().textContent;

    /* A third of a second stands in for the chosen hour: the code path is the
       same one wait, and a real hour of real time would take an hour. */
    const pause = 400;
    prefsLive.set({ silentUntil: Date.now() + pause });
    assert.ok(await until(() => !tip(), 2000), 'the pause closes what was open');

    face().click();
    await waited(60);
    assert.equal(tip(), null, 'and nothing opens while the pause runs');
    await waited(pause - 160);
    assert.equal(tip(), null, 'still silent a moment before the end');
    assert.ok(await until(tip, 3000), 'the pause is over: the tip is back with no reload');
    assert.equal(tip().textContent, said, 'the same tip comes back, not a new one');
  } finally {
    prefsLive.reset();
    if (root) root.unmount();
    for (const name of names) {
      if (had[name] === undefined) delete globalThis[name]; else globalThis[name] = had[name];
    }
    globalThis.window = hadWindow;
    globalThis.document = hadDocument;
    globalThis.IS_REACT_ACT_ENVIRONMENT = hadActEnv;
    w.close();
  }
});

/* The sleep is wiring, not arithmetic: a clock that says 75 s have gone by, no
   message, no answer and no pointer, and the lids rest; then one gesture and they
   are up. It mounts the real component on the fake clock of withLiveNono above,
   and waits in 50 ms steps so a blink cannot slip between two samples. */
test('the lids rest after 75 s of nothing, blink slowly while asleep, and lift on the first gesture', async () => {
  await withLiveNono(async ({ w, advance, render, face }) => {
    await render({});

    const asleep = () => face().hasAttribute('data-asleep');

    assert.equal(asleep(), false, 'awake on mount');
    await advance(74_000);
    assert.equal(asleep(), false, 'still awake one second before the wait is up');
    await advance(2_000);
    assert.equal(asleep(), true, 'the lids rest after 75 s of nothing');

    /* Awake the wait can be as short as 2.2 s; asleep 5.5 s is the shortest it
       can be. The blink already armed while awake still fires on its own clock,
       so a quiet stretch proves nothing - what the rhythm guarantees is the gap
       between one blink and the next, which is drawn asleep. Walk 80 s in 50 ms
       steps (a lid lasts at least 85 ms, so no lid falls between samples) and
       keep where every blink starts; a pair's second lid follows within a few
       hundred ms of the first, so the two count as one blink. 80 s holds two
       blinks whatever is drawn: the longest asleep wait is 36.25 s. */
    const starts = [];
    let blinking = face().hasAttribute('data-blink');
    for (let spent = 0; spent < 80_000; spent += 50) {
      await advance(50);
      const now = face().hasAttribute('data-blink');
      if (now && !blinking) starts.push(spent);
      blinking = now;
    }
    const blinks = starts.filter((at, index) => index === 0 || at - starts[index - 1] >= 1_000);
    assert.ok(blinks.length >= 2, 'asleep the lids still come, only slower');
    const waits = blinks.slice(1).map((at, index) => at - blinks[index]);
    assert.ok(waits.every(wait => wait >= 5_400), `asleep every wait is the slowed one, not the awake 2.2 s: ${waits.join(', ')}`);

    await flush(() => { w.dispatchEvent(new w.Event('pointermove')); });
    assert.equal(asleep(), false, 'the first gesture lifts the lids');
    await advance(5_000);
    assert.equal(asleep(), false, 'and the clock starts over from that gesture');
  });
});

/* The z's are what says the resting lids are a nap and not a fault. They are
   decoration on a face whose button already has a name, so they are hidden from
   the reader, and they go with the lids the moment someone comes back. */
test('asleep, three z\u2019s rise from the corner, and the first gesture puts them away', async () => {
  await withLiveNono(async ({ w, advance, render, face }) => {
    await render({});
    const zzz = () => face().querySelector('.nono__zzz');

    assert.equal(zzz(), null, 'an awake face says nothing about sleep');
    await advance(76_000);
    assert.ok(zzz(), 'the z\u2019s arrive with the resting lids');
    assert.equal(zzz().getAttribute('aria-hidden'), 'true', 'the glyph is decoration, not a second name for the button');
    assert.equal(zzz().querySelectorAll('span').length, 3, 'three z\u2019s, each with its own turn');

    /* A streaming reply is company: the face works while an answer arrives, so
       the nap waits for it to end rather than letting the z\u2019s run under a
       reply. */
    await render({ streaming: true });
    assert.equal(zzz(), null, 'a reply arriving takes the z\u2019s away');
    await render({ streaming: false });

    await flush(() => { w.dispatchEvent(new w.Event('pointermove')); });
    assert.equal(zzz(), null, 'waking takes them away with the lids');
  });
});

test('the z\u2019s stay still with motion reduced, and only rise where motion is allowed', () => {
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  assert.match(css, /\.nono__zzz > span \{\s*position: absolute;[\s\S]*?opacity: \.72;/, 'the static diagonal is the base rule');
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*:root:not\(\[data-motion='reduced'\]\) \.nono__zzz > span \{[\s\S]*?animation: nono-zzz/, 'the rising sits behind the one gate both doors to less motion share');
  /* The base rule, the one override the two doors to less motion share, and
     Full — the person's own answer, which lets the z's rise. */
  assert.equal((css.match(/\.nono__zzz > span \{/g) ?? []).length, 3, 'a base rule, one override for the two less-motion doors, and one for Full');
});

test('a search sweeps the pair once, and a helper nods twice', () => {
  assert.equal(searches({ tools: [
    { name: 'grep', state: 'running' },
    { name: 'glob', state: 'done' },
    { name: 'read', state: 'done' },
    { name: 'grep', state: 'proposed' },
    { name: 'web_search', state: 'denied' },
  ] }), 2, 'the two searches that ran; the proposed and the refused ones did not');
  assert.equal(searches({ tools: [] }), 0, 'no tools, no sweep');
  assert.equal(searches(null), 0, 'an empty message has nothing to sweep');
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'styles', 'nono.css'), 'utf8');
  assert.match(css, /\.nono\[data-scan\] \.nono__eyes \{ animation: nono-scan var\(--ns-t-choreo\) var\(--ns-ease\) 1; \}/, 'the sweep is one turn, not a loop');
  assert.match(css, /\.nono\[data-helper\] \.nono__eyes \{ animation: nono-helper var\(--ns-t-choreo\) var\(--ns-ease\) 1; \}/, 'the nod is one turn, not a loop');
  assert.match(css, /@keyframes nono-scan \{[\s\S]*?translateX\(-3px\);[\s\S]*?translateX\(3px\);/, 'the sweep crosses the page');
  assert.match(css, /@keyframes nono-helper \{[\s\S]*?translateY\(2px\);[\s\S]*?translateY\(-1px\);/, 'the nod goes down and up twice');
});

test('a reset from settings puts the face back at its corner', () => {
  const source = readFileSync(join(root, 'src/components/Nono.tsx'), 'utf8');
  assert.match(source, /export const NONO_RESET = 'nostroma:nono:reset';/, 'the event has one name');
  assert.match(source, /export function resetNonoPlace\(\): void \{[\s\S]*?localStorage\.removeItem\(SHIFT_KEY\)[\s\S]*?window\.dispatchEvent\(new Event\(NONO_RESET\)\);/, 'the dialog clears the saved place and tells the face');
  assert.match(source, /window\.addEventListener\(NONO_RESET, back\);/, 'the mounted face listens');
  assert.match(source, /shiftCommitted\.current = \{ x: 0, y: 0 \};/, 'and returns to the corner, not to a fitted place');
});

test('a reset returns the face to the corner and reads the side it landed on', async () => {
  await withLiveNono(async ({ w, advance, render, face, flush }) => {
    await render({});
    const root = face();
    const button = w.document.querySelector('.nono__face');
    let faceLeft = 0;
    button.getBoundingClientRect = () => ({
      left: faceLeft, top: 0, width: 40, height: 40, right: faceLeft + 40, bottom: 40, x: faceLeft, y: 0, toJSON() {},
    });

    assert.equal(root.dataset.side, 'left', 'the mounted face starts left of the chat, from its own geometry');
    assert.notEqual(root.style.transform, 'translate(0px, calc(-50% + 0px))', 'the saved place is away from the corner');
    assert.match(root.style.transform, /12px/, 'and keeps the saved vertical place');

    /* The reset returns the face to the right-hand corner. jsdom lays nothing
       out, so the place it would land is given to the same reader the browser
       uses after the commit; a reset that only clears the shift leaves the side
       left here, and one that reads before the new place would too. */
    await flush(() => { w.dispatchEvent(new w.Event('nostroma:nono:reset')); });
    faceLeft = 600;
    await advance(1);

    assert.equal(root.dataset.side, 'right', 'the reset read the side of the place it landed on');
    assert.match(root.getAttribute('style'), /translate\(0px, calc\(-50% \+ 0px\)\)/, 'and the saved shift is back at zero');
  }, {
    before: ({ w }) => {
      const host = w.document.getElementById('root');
      const column = w.document.createElement('div');
      column.className = 'chatcol';
      const chat = w.document.createElement('div');
      chat.className = 'chat';
      chat.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 800, right: 600, bottom: 800, x: 0, y: 0, toJSON() {} });
      column.append(chat);
      host.replaceWith(column);
      column.append(host);
      w.localStorage.setItem('nostroma.nono.shift.v1', JSON.stringify({ x: -40, y: 12 }));
    },
  });
});

test('the sweep and the nod let go when their count falls, a helper ends or the chat changes', async () => {
  await withLiveNono(async ({ advance, render, face }) => {
    const tools = (count) => Array.from({ length: count }, (_, i) => ({ id: `search-${i}`, name: 'grep', state: 'running' }));
    const agents = (count) => Array.from({ length: count }, (_, i) => ({
      id: `helper-${i}`, name: 'Helper', description: '', status: 'working', durationMs: 0, tokens: 0, updatedAt: 0,
    }));
    const chat = (id, { searches = 0, helpers = 0 } = {}) => ({
      id,
      messages: [{ id: `${id}-message`, role: 'assistant', content: '', tools: tools(searches) }],
      agents: agents(helpers),
    });
    const set = (next) => moments.act(() => moments.setTestState(next));
    const sweeping = () => face().hasAttribute('data-scan');
    const nodding = () => face().hasAttribute('data-helper');

    await set({ activeSession: 'a', sessions: [chat('a'), chat('b', { searches: 1, helpers: 1 })] });
    await render({});
    assert.equal(sweeping(), false, 'counts already in the chat when it opens do not play');
    assert.equal(nodding(), false);

    await set({ sessions: [chat('a', { searches: 1, helpers: 1 }), chat('b', { searches: 1, helpers: 1 })] });
    assert.equal(sweeping(), true, 'a search that ran starts the sweep');
    assert.equal(nodding(), true, 'a helper that started starts the nod');

    await advance(100);
    await set({ sessions: [chat('a'), chat('b', { searches: 1, helpers: 1 })] });
    assert.equal(sweeping(), false, 'the count fell inside the turn: the sweep is taken back');
    assert.equal(nodding(), false, 'the helper ended inside the turn: the nod is taken back');

    await set({ sessions: [chat('a', { searches: 1, helpers: 1 }), chat('b', { searches: 1, helpers: 1 })] });
    assert.equal(sweeping(), true, 'a later search rises again');
    await advance(100);
    await set({ activeSession: 'b' });
    assert.equal(sweeping(), false, 'the chat changed inside the turn: the old sweep stops');
    assert.equal(nodding(), false, 'and the old nod too, even with the same counts');

    await set({ sessions: [chat('a'), chat('b', { searches: 2, helpers: 2 })] });
    assert.equal(sweeping(), true, 'a new rise in the new chat still plays');
    assert.equal(nodding(), true);
    await advance(460);
    assert.equal(sweeping(), false, 'and ends on its own clock');
    assert.equal(nodding(), false);
  }, { api: { mount: moments.createRoot, node: (props) => moments.React.createElement(moments.Nono, props), flush: moments.act } });
});

/* The project's own sentence is wiring, not arithmetic: the branch and the
   uncommitted files are read from the host, said once, and the button beside
   them hands the request to the chat. The chat here only records what it is
   asked for, so the test shows the offer writes the words and sends nothing. */
test('Nono says what the project really holds, and its offer writes the request without sending it', async () => {
  const asked = [];
  await withLiveNono(async ({ w, render }) => {
    await moments.act(() => moments.setTestGit({ repo: true, branch: 'main', changed: 3, remote: null }));
    await render({ onCue: (action, prompt) => asked.push({ action, prompt }) });
    /* The project arrives after the face is on screen, and the read answers on
       a promise: the microtasks are awaited inside the same act, so the state
       update is the test's and not a warning afterwards. */
    const settle = (run) => moments.act(async () => {
      if (run) run();
      await Promise.resolve();
      await Promise.resolve();
    });
    await settle(() => moments.setTestState({ activeWorkspace: 'w1' }));

    const face = w.document.querySelector('.nono__face');
    assert.equal(w.document.querySelector('.nono').hasAttribute('data-offer'), true, 'the bulb says there is something to say before the bubble opens');
    assert.match(face.getAttribute('aria-label'), /Needs attention/, 'and the face says it in words, for whoever cannot see the bulb');
    await settle(() => { face.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.equal(w.document.querySelector('.nono').hasAttribute('data-offer'), false, 'the open bubble is the offer');
    const tip = w.document.querySelector('.nono__tip');
    assert.match(tip.textContent, /On main, 3 files are changed and not committed\. Review them\?/, 'the sentence comes from the project, not the pool');
    const offer = tip.querySelector('.nono__act');
    assert.equal(offer.textContent, 'Review changes', 'the sentence carries the one thing it asks for');

    await moments.act(() => { offer.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.deepEqual(asked, [{
      action: 'review',
      prompt: 'Review the 3 uncommitted files on main. Tell me what changed, anything risky, and the smallest next step. Then wait for my go-ahead before changing anything.',
    }], 'the request names the branch and the files that are there, and asks for no change yet');
    assert.equal(w.document.querySelector('.nono__tip'), null, 'the bubble closes when the offer is taken');
  }, { api: { mount: moments.createRoot, node: (props) => moments.React.createElement(moments.Nono, props), flush: moments.act } });
});

/* A switch to another folder reads git again. The answers can come back in any
   order, and the one of the folder that was left must not land on the new one:
   it would say the old branch as if it were the tree in front of the person. */
test('a git answer that arrives after the folder changed is dropped', async () => {
  let releaseOld, releaseNew;
  moments.setTestGit((id) => new Promise((resolve) => {
    if (id === 'w1') releaseOld = resolve;
    else releaseNew = resolve;
  }));
  await withLiveNono(async ({ w, render }) => {
    await render({ onCue: () => {} });
    const settle = (run) => moments.act(async () => {
      if (run) run();
      await Promise.resolve();
      await Promise.resolve();
    });
    await settle(() => moments.setTestState({ activeWorkspace: 'w1' }));
    await settle(() => moments.setTestState({ activeWorkspace: 'w2' }));

    /* The new folder answers first, and the one that was left answers late. */
    await moments.act(async () => {
      releaseNew({ repo: true, branch: 'other', changed: 1 });
      await Promise.resolve();
      await Promise.resolve();
    });
    await moments.act(async () => {
      releaseOld({ repo: true, branch: 'main', changed: 3 });
      await Promise.resolve();
      await Promise.resolve();
    });

    const face = w.document.querySelector('.nono__face');
    await settle(() => { face.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const tip = w.document.querySelector('.nono__tip');
    assert.match(tip.textContent, /On other, one file is changed and not committed/, 'the late answer of the old folder is dropped');
    assert.doesNotMatch(tip.textContent, /On main/, 'and its branch is not said');
  }, { api: { mount: moments.createRoot, node: (props) => moments.React.createElement(moments.Nono, props), flush: moments.act } });
});

/* --- The conversation beyond the last message: a fault that outlives it, a
   question in another chat, the project's own checks, and the line said on
   return. --- */
const liveApi = { mount: moments.createRoot, node: (props) => moments.React.createElement(moments.Nono, props), flush: moments.act };

test('a failed step is remembered until an answer after it says otherwise', () => {
  const user = (id) => ({ id, role: 'user', content: 'again' });
  const reply = (id, tools) => ({ id, role: 'assistant', content: '', ...(tools ? { tools } : {}) });
  assert.equal(lastFault(undefined), null);
  assert.equal(lastFault([]), null, 'an empty conversation has nothing to go back to');
  const failed = [user('u1'), reply('a1', [{ state: 'done' }, { state: 'error' }])];
  assert.deepEqual(lastFault(failed), { messageId: 'a1', state: 'error' });
  assert.deepEqual(lastFault([...failed, user('u2')]), { messageId: 'a1', state: 'error' }, 'writing again does not hide the step that failed');
  assert.deepEqual(lastFault([...failed, user('u2'), reply('a2', [{ state: 'denied' }])]), { messageId: 'a2', state: 'denied' }, 'a newer fault takes the cue');
  assert.equal(lastFault([...failed, user('u2'), reply('a3', [{ state: 'done' }])]), null, 'a later answer that worked clears it');
  assert.equal(lastFault([...failed, user('u2'), reply('a4')]), null, 'and so does one that used no tool');
});

test('a step that failed keeps its cue after a message is written, until an answer says otherwise', async () => {
  await withLiveNono(async ({ w, render }) => {
    const reply = (id, tools) => ({ id, role: 'assistant', content: '', tools, agents: [] });
    const user = (id) => ({ id, role: 'user', content: 'again', agents: [] });
    const failed = [reply('a1', [{ state: 'error' }])];
    const set = (messages) => moments.act(() => moments.setTestState({ activeSession: 'a', sessions: [{ id: 'a', messages, agents: [] }] }));
    await set(failed);
    await render({});
    const face = w.document.querySelector('.nono__face');
    const click = () => moments.act(() => { face.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    await click();
    assert.match(w.document.querySelector('.nono__tip').textContent, /A step failed or was refused/);
    await set([...failed, user('u2')]);
    await click();
    assert.match(w.document.querySelector('.nono__tip').textContent, /A step failed or was refused/, 'writing again does not hide it');
    await set([...failed, user('u2'), reply('a2', [{ state: 'done' }])]);
    await click();
    const tip = w.document.querySelector('.nono__tip');
    assert.ok(!tip || !/A step failed or was refused/.test(tip.textContent), 'a later answer that worked ends it');
  }, { api: liveApi });
});

test('a question in another chat is found, and this chat is left out', () => {
  const waiting = { id: 'b', title: 'Tides', messages: [{ tools: [{ state: 'proposed' }] }] };
  const working = { id: 'c', title: 'Other', messages: [{ tools: [{ state: 'running' }] }] };
  assert.deepEqual(waitingElsewhere([waiting, working], 'a'), { id: 'b', title: 'Tides', count: 1 });
  assert.deepEqual(waitingElsewhere([{ id: 'a', title: 'Here', messages: [{ tools: [{ state: 'proposed' }] }] }, waiting], 'a'), { id: 'b', title: 'Tides', count: 1 }, 'the chat on screen answers its own card here');
  assert.equal(waitingElsewhere([working], 'a'), null);
  assert.equal(waitingElsewhere(undefined, 'a'), null);
  /* A helper's question waits too, and it is not in the message's tools. */
  const asked = { id: 'd', title: 'Asks', messages: [{ tools: [] }] };
  assert.deepEqual(waitingElsewhere([asked], 'a', { d: [{ callId: 'call-1' }] }), { id: 'd', title: 'Asks', count: 1 });
  assert.equal(waitingElsewhere([asked], 'a', { d: [] }), null, 'a chat with no question left is not waiting');
  assert.deepEqual(waitingElsewhere([asked, waiting], 'a', { d: [{ callId: 'call-1' }] }), { id: 'd', title: 'Asks', count: 2 }, 'both are counted, and the first one is the one opened');
  assert.equal(waitingElsewhere([asked], 'd', { d: [{ callId: 'call-1' }] }), null, 'the chat on screen answers its own question here');
  assert.equal(waitingElsewhere([asked], 'a', undefined), null);
  /* An archived chat's card is behind a row the sidebar hides, so it is not said. */
  assert.equal(waitingElsewhere([{ ...waiting, archived: true }], 'a'), null);
  assert.equal(waitingElsewhere([{ ...asked, archived: true }], 'a', { d: [{ callId: 'call-1' }] }), null);
  /* The one waiting longest is the one the button opens. */
  const now = Date.parse('2026-02-01T12:00:00.000Z');
  const older = { id: 'e', title: 'Older', updatedAt: '2026-02-01T00:00:00.000Z', messages: [{ tools: [{ state: 'proposed' }] }] };
  const newer = { id: 'f', title: 'Newer', updatedAt: '2026-02-01T06:00:00.000Z', messages: [{ tools: [{ state: 'proposed' }] }] };
  assert.deepEqual(waitingElsewhere([newer, older], 'a', undefined, now), { id: 'e', title: 'Older', count: 2 });
  assert.equal(waitingElsewhere([newer, older], 'a', undefined, now)?.title, 'Older');
});

test('a waiting chat elsewhere comes after this one and before a failed step', () => {
  const base = { problem: false, waiting: false, other: false, tool: false, model: false, console: false, away: false, long: false, finished: false, changes: 0, queued: false, copied: false };
  assert.deepEqual(cue({ ...base, other: true, tool: true }), { id: 'other', action: 'chat' });
  assert.deepEqual(cue({ ...base, waiting: true, other: true }), { id: 'waiting', action: 'answer' }, 'the card on this screen is answered here');
  assert.deepEqual(cue({ ...base, tool: true }), { id: 'tool', action: 'step' });
});

test('a question in another chat is said here, and its button opens that chat', async () => {
  const asked = [];
  await withLiveNono(async ({ w, render }) => {
    const question = { id: 'b', title: 'Tides paragraph', messages: [{ id: 'b1', role: 'assistant', content: '', tools: [{ state: 'proposed' }] }], agents: [] };
    const here = { id: 'a', title: 'Here', messages: [{ id: 'a1', role: 'assistant', content: '', tools: [], agents: [] }], agents: [] };
    await moments.act(() => moments.setTestState({ activeSession: 'a', sessions: [here, question] }));
    await render({ onCue: (action, detail) => asked.push({ action, detail }) });
    const face = w.document.querySelector('.nono__face');
    await moments.act(() => { face.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const tip = w.document.querySelector('.nono__tip');
    assert.match(tip.textContent, /Another chat is waiting for your answer: Tides paragraph/, 'the chat it is about is named');
    const button = tip.querySelector('.nono__act');
    assert.equal(button.textContent, 'Go to that chat');
    await moments.act(() => { button.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.deepEqual(asked, [{ action: 'chat', detail: 'b' }], 'the chat id travels with the action, so the one that waits is opened');
  }, { api: liveApi });
});

test('the project names its own check command, and a file that says nothing says so', () => {
  assert.equal(checkCommand('{"scripts":{"check":"tsc --noEmit"}}'), 'npm run check');
  assert.equal(checkCommand('{"scripts":{"test":"node --test"}}'), 'npm run test');
  assert.equal(checkCommand('{"scripts":{"check":"  ","test":"node --test"}}'), 'npm run test', 'a blank script is not a command');
  assert.equal(checkCommand('{"scripts":{"lint":"eslint ."}}'), 'npm run lint');
  assert.equal(checkCommand('{"scripts":{}}'), null);
  assert.equal(checkCommand('{"name":"x"}'), null);
  assert.equal(checkCommand('not json'), null);
  assert.equal(checkCommand(null), null);
});

test('the project check command becomes an offer, and its button runs it in the terminal', async () => {
  const asked = [];
  await withLiveNono(async ({ w, render }) => {
    await moments.act(() => moments.setTestState({ activeSession: null, sessions: [] }));
    /* A repository with a clean tree: the branch says nothing, so the check
       command is the offer that is left. */
    moments.setTestGit({ repo: true, branch: 'main', changed: 0 });
    moments.setTestPkg('{"scripts":{"check":"tsc --noEmit"}}');
    await render({ onCue: (action, detail) => asked.push({ action, detail }) });
    const settle = (run) => moments.act(async () => {
      if (run) run();
      /* git, the listing, then the file: ten turns of the microtask queue, all three inside. */
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });
    await settle(() => moments.setTestState({ activeWorkspace: 'w1' }));
    const face = w.document.querySelector('.nono__face');
    await settle(() => { face.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const tip = w.document.querySelector('.nono__tip');
    assert.match(tip.textContent, /The checks are npm run check\. Run them\?/, 'the script runs through the manager, not as its body');
    const button = tip.querySelector('.nono__act');
    assert.equal(button.textContent, 'Run the checks');
    await moments.act(() => { button.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.deepEqual(asked, [{ action: 'checks', detail: 'npm run check' }], 'the manager runs the script, so the tools it names resolve');
  }, { api: liveApi });
});

test('the offer reads the lockfile, and a pnpm project runs its script through pnpm', async () => {
  const asked = [];
  await withLiveNono(async ({ w, render }) => {
    await moments.act(() => moments.setTestState({ activeSession: null, sessions: [] }));
    moments.setTestGit({ repo: true, branch: 'main', changed: 0 });
    moments.setTestPkg('{"scripts":{"check":"tsc --noEmit"}}');
    moments.setTestListing([{ path: 'package.json' }, { path: 'pnpm-lock.yaml' }]);
    await render({ onCue: (action, detail) => asked.push({ action, detail }) });
    const settle = (run) => moments.act(async () => {
      if (run) run();
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });
    await settle(() => moments.setTestState({ activeWorkspace: 'w1' }));
    const face = w.document.querySelector('.nono__face');
    await settle(() => { face.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const tip = w.document.querySelector('.nono__tip');
    assert.match(tip.textContent, /The checks are pnpm run check\. Run them\?/, 'the folder\u2019s lockfile picks the manager, not npm');
    await moments.act(() => { tip.querySelector('.nono__act').dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.deepEqual(asked, [{ action: 'checks', detail: 'pnpm run check' }]);
    moments.setTestListing(null);
  }, { api: liveApi });
});

test('no offer is made while an answer cannot be sent', async () => {
  await withLiveNono(async ({ w, render }) => {
    await moments.act(() => moments.setTestState({ activeSession: null, sessions: [] }));
    moments.setTestGit({ repo: true, branch: 'main', changed: 1 });
    moments.setTestPkg(null);
    await render({ canAsk: false });
    const settle = (run) => moments.act(async () => {
      if (run) run();
      await Promise.resolve();
      await Promise.resolve();
    });
    await settle(() => moments.setTestState({ activeWorkspace: 'w1' }));
    const face = w.document.querySelector('.nono__face');
    assert.equal(w.document.querySelector('.nono').hasAttribute('data-offer'), false, 'no bulb for an offer that could not be sent');
    assert.equal(face.getAttribute('aria-label'), 'Nono, the assistant', 'and nothing in words either');
    await settle(() => { face.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.doesNotMatch(w.document.querySelector('.nono__tip').textContent, /On main/, 'the pool speaks instead of the project');
  }, { api: liveApi });
});

test('coming back says what the answer that finished left, never its words', () => {
  assert.equal(digestOf(undefined), null);
  assert.equal(digestOf({ role: 'user' }), null);
  assert.equal(digestOf({ role: 'assistant', streaming: true, deliverables: ['a.ts'] }), null, 'a reply still being written is not a summary');
  assert.deepEqual(digestOf({ role: 'assistant', deliverables: ['a.ts', 'b.ts'], tools: [{ state: 'error' }, { state: 'done' }] }), { files: 2, failed: 1 });
  assert.equal(digestLine(null), null);
  assert.equal(digestLine({ files: 1, failed: 0 }), 'While you were away: one file changed');
  assert.equal(digestLine({ files: 3, failed: 1 }), 'While you were away: 3 files changed · one step failed');
  assert.equal(digestLine({ files: 0, failed: 2 }), 'While you were away: 2 steps failed');
});

test('coming back to the window says what finished while it was hidden', async () => {
  await withLiveNono(async ({ w, render }) => {
    const answer = (at) => ({ id: 'a1', role: 'assistant', content: 'done', at, deliverables: ['one.ts', 'two.ts'], tools: [{ state: 'error' }], agents: [] });
    await moments.act(() => moments.setTestState({ activeSession: 'a', sessions: [{ id: 'a', messages: [answer(new Date(0).toISOString())], agents: [] }] }));
    await render({});
    const hide = (visibility) => moments.act(() => {
      Object.defineProperty(w.document, 'visibilityState', { configurable: true, get: () => visibility });
      w.document.dispatchEvent(new w.Event('visibilitychange'));
    });
    await hide('hidden');
    const at = new Date(Date.now() + 1000).toISOString();
    await moments.act(() => moments.setTestState({ sessions: [{ id: 'a', messages: [answer(at)], agents: [] }] }));
    await hide('visible');
    const tip = w.document.querySelector('.nono__tip');
    assert.match(tip.textContent, /While you were away: 2 files changed · one step failed/);
  }, { api: liveApi });
});
test('a question a helper left in another chat is said here too', async () => {
  const asked = [];
  await withLiveNono(async ({ w, render }) => {
    const here = { id: 'a', messages: [{ id: 'a1', role: 'assistant', content: '', tools: [], agents: [] }], agents: [] };
    const busy = { id: 'b', messages: [{ id: 'b1', role: 'assistant', content: '', tools: [], agents: [] }], agents: [] };
    await moments.act(() => moments.setTestState({
      activeSession: 'a', sessions: [here, busy], agentAsks: { b: [{ callId: 'call-1', questions: [] }] },
    }));
    await render({ onCue: (action, detail) => asked.push({ action, detail }) });
    const face = w.document.querySelector('.nono__face');
    await moments.act(() => { face.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const tip = w.document.querySelector('.nono__tip');
    assert.match(tip.textContent, /Another chat is waiting for your answer/, 'a helper question is an answer that waits, like a proposed card');
    await moments.act(() => { tip.querySelector('.nono__act').dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.deepEqual(asked, [{ action: 'chat', detail: 'b' }], 'and its button opens the chat the helper asked in');
  }, { api: liveApi });
});
test('a proposed card or a helper question in the chat on screen waits for the person', () => {
  assert.equal(waitsHere([{ tools: [{ state: 'proposed' }] }], undefined), true, 'a proposed card waits, as it always did');
  assert.equal(waitsHere([{ tools: [{ state: 'running' }] }], undefined), false);
  assert.equal(waitsHere([{ tools: [] }], [{ callId: 'x' }]), true, 'a helper question waits too');
  assert.equal(waitsHere([{ tools: [] }], []), false, 'a list with no question left does not wait');
  assert.equal(waitsHere(undefined, undefined), false);
  assert.equal(waitsHere([{ tools: [{ state: 'done' }] }, { tools: [{ state: 'proposed' }] }], undefined), true, 'the last message decides');
  assert.equal(waitsHere([{ tools: [{ state: 'proposed' }] }], [{ callId: 'x' }]), true, 'either reason is enough');
});

test('a helper question in the chat on screen is said here, and the face asks for it', async () => {
  await withLiveNono(async ({ w, render }) => {
    const here = { id: 'a', messages: [{ id: 'a1', role: 'assistant', content: '', tools: [], agents: [] }], agents: [] };
    await moments.act(() => moments.setTestState({
      activeSession: 'a', sessions: [here], agentAsks: { a: [{ callId: 'call-1', questions: [] }] },
    }));
    await render({});
    assert.equal(w.document.querySelector('.nono').dataset.mark, 'ask', 'the mark says an answer waits before the bubble opens');
    const face = w.document.querySelector('.nono__face');
    await moments.act(() => { face.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const tip = w.document.querySelector('.nono__tip');
    assert.match(tip.textContent, /Nostroma needs your answer/, 'the helper question is the reason for the cue');
  }, { api: liveApi });
});
test('the review request names the files git reported, up to a sentence', () => {
  assert.match(reviewPrompt({ branch: 'main', changed: 2, files: ['src/a.ts', 'src/b.ts'] }), /^Review the 2 uncommitted files on main: src\/a\.ts, src\/b\.ts\. Tell me/);
  assert.match(reviewPrompt({ branch: null, changed: 1, files: ['a.ts'] }), /^Review the one uncommitted file in this project: a\.ts\./);
  assert.match(reviewPrompt({ branch: 'main', changed: 2 }), /^Review the 2 uncommitted files on main\. Tell me/, 'with no names the old sentence stands');
  const many = reviewPrompt({ branch: 'main', changed: 20, files: Array.from({ length: 20 }, (_, i) => `f${i}.ts`) });
  assert.match(many, /f7\.ts\. Tell me/, 'eight names are enough to name the work');
  assert.doesNotMatch(many, /f8\.ts/, 'the rest are counted, not listed');
});

test('the bubble answers a single question with a few choices, and leaves the rest to the card', () => {
  const one = (labels, extra = {}) => ({
    callId: 'c1',
    questions: [{ id: 'q1', question: 'Which?', options: labels.map((label) => ({ label })), ...extra }],
  });
  assert.deepEqual(answerable(one(['One', 'Two'])), {
    callId: 'c1', questionId: 'q1', question: 'Which?', options: [{ label: 'One' }, { label: 'Two' }],
  });
  assert.equal(answerable(one([])), null, 'no choices, nothing to tap');
  assert.equal(answerable(one(['a', 'b', 'c', 'd', 'e'])), null, 'five choices are a list, not a bubble');
  assert.equal(answerable({ callId: 'c1', questions: [{ id: 'q1', question: 'A?', options: [{ label: 'One' }] }, { id: 'q2', question: 'B?', options: [{ label: 'Two' }] }] }), null, 'two questions need the card');
  assert.equal(answerable(undefined), null);
});

test('the bubble answers the question a helper left, in one tap', async () => {
  await withLiveNono(async ({ w, render }) => {
    await moments.act(() => moments.setTestState({
      activeSession: 'a',
      sessions: [{ id: 'a', messages: [{ id: 'a1', role: 'assistant', content: '', tools: [], agents: [] }], agents: [] }],
      agentAsks: { a: [{ callId: 'call-9', questions: [{ id: 'q1', question: 'Which file?', options: [{ label: 'One' }, { label: 'Two' }], multiSelect: false }] }] },
    }));
    moments.takeAnswers();
    await render({});
    await moments.act(() => { w.document.querySelector('.nono__face').dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const choices = [...w.document.querySelectorAll('.nono__asks .nono__act')].map((button) => button.textContent);
    assert.deepEqual(choices, ['One', 'Two'], "the question's choices are the bubble's buttons");
    await moments.act(() => { w.document.querySelectorAll('.nono__asks .nono__act')[1].dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.deepEqual(moments.takeAnswers(), [{ sessionId: 'a', callId: 'call-9', answers: [{ id: 'q1', selected: ['Two'] }] }], 'the tap sends that choice, and only it');
    assert.equal(w.document.querySelector('.nono__asks'), null, 'the bubble closes with the answer');
  }, { api: liveApi });
});

test('a failed reply and a chat blocked elsewhere are said together', async () => {
  await withLiveNono(async ({ w, render }) => {
    const failed = { id: 'a', title: 'Here', messages: [{ id: 'a1', role: 'assistant', content: '', error: 'boom', tools: [], agents: [] }], agents: [] };
    const blocked = { id: 'b', title: 'Tides', messages: [{ id: 'b1', role: 'assistant', content: '', tools: [{ state: 'proposed' }] }], agents: [] };
    await moments.act(() => moments.setTestState({ activeSession: 'a', sessions: [failed, blocked], agentAsks: {} }));
    await render({ problem: true });
    await moments.act(() => { w.document.querySelector('.nono__face').dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const tip = w.document.querySelector('.nono__tip');
    assert.match(tip.textContent, /That reply failed\. Ask again\?/, 'the reply that failed keeps the turn');
    assert.match(tip.textContent, /Another chat is waiting for your answer: Tides/, 'and the blocked chat is said beside it, since nothing else will');
  }, { api: liveApi });
});

test('a failed reply is announced at once, and a tip politely', async () => {
  await withLiveNono(async ({ w, render }) => {
    const click = () => moments.act(() => { w.document.querySelector('.nono__face').dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    await moments.act(() => moments.setTestState({
      activeSession: 'a',
      sessions: [{ id: 'a', messages: [{ id: 'a1', role: 'assistant', content: '', error: 'boom', tools: [], agents: [] }], agents: [] }],
      agentAsks: {},
    }));
    await render({ problem: true });
    await click();
    assert.equal(w.document.querySelector('.nono__tip').getAttribute('role'), 'alert', 'a failure interrupts');
    await moments.act(() => moments.setTestState({
      activeSession: 'c',
      sessions: [{ id: 'c', messages: [{ id: 'c1', role: 'assistant', content: 'done', tools: [], agents: [] }], agents: [] }],
    }));
    /* The chat is not failing any more, so the prop says so too. */
    await render({ problem: false });
    await moments.act(() => { w.document.querySelector('.nono__close')?.click(); });
    await click();
    assert.equal(w.document.querySelector('.nono__tip').getAttribute('role'), 'status', 'a tip waits for a pause');
  }, { api: liveApi });
});

test('coming back to a failed reply still says what finished while the window was away', async () => {
  await withLiveNono(async ({ w, render }) => {
    const answer = (at) => ({ id: 'a1', role: 'assistant', content: 'done', at, error: 'boom', deliverables: ['one.ts'], tools: [], agents: [] });
    await moments.act(() => moments.setTestState({ activeSession: 'a', sessions: [{ id: 'a', messages: [answer(new Date(0).toISOString())], agents: [] }], agentAsks: {} }));
    await render({ problem: true });
    const hide = (visibility) => moments.act(() => {
      Object.defineProperty(w.document, 'visibilityState', { configurable: true, get: () => visibility });
      w.document.dispatchEvent(new w.Event('visibilitychange'));
    });
    await hide('hidden');
    const at = new Date(Date.now() + 1000).toISOString();
    await moments.act(() => moments.setTestState({ sessions: [{ id: 'a', messages: [answer(at)], agents: [] }] }));
    await hide('visible');
    const tip = w.document.querySelector('.nono__tip');
    assert.equal(tip.getAttribute('role'), 'alert');
    assert.match(tip.textContent, /That reply failed/, 'the failure is still the subject');
    assert.match(tip.textContent, /While you were away: one file changed/, 'and what finished meanwhile is added, not dropped');
  }, { api: liveApi });
});
test('the check offer hands Chat the command, and Chat runs it in the project folder', () => {
  const chat = readFileSync(join(root, 'src/screens/Chat.tsx'), 'utf8');
  assert.match(chat, /action === 'checks' && detail/);
  assert.match(chat, /runInTerminal\(detail, state\.workspaces\.find\(workspace => workspace\.id === state\.activeWorkspace\)\?\.path, 'checks'\)/, 'the command runs in the project, not in whatever folder the terminal was left in, and the result comes back');
  assert.match(chat, /action === 'terminal' \|\| action === 'shell'\)\s+openTerminal\(\)/, 'the outcome, and a tip about a shell block, open the terminal without starting anything');
  assert.match(readFileSync(join(root, 'src/components/Workbench.tsx'), 'utf8'), /runCommand\(pending\.command, pending\.cwd, pending\.source\)/, 'the dock passes the folder and the source along');
  assert.match(readFileSync(join(root, 'src/lib/workbench-bridge.ts'), 'utf8'), /runInTerminal\(command: string, cwd\?: string, source\?: 'checks'\)/, 'the hand-off carries the folder and the source');
});
/* A card nobody has touched in a day belongs to a run that is gone: counting it
   would hold the other-chat cue up for good and hide every other offer. */
test('a card nobody has touched in a day is left behind, not counted as waiting', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const card = (id, age) => ({ id, title: id, updatedAt: new Date(now - age).toISOString(), messages: [{ tools: [{ state: 'proposed' }] }] });
  assert.equal(waitingElsewhere([card('old', STALE_WAIT + 60_000)], null, undefined, now), null, 'a day-old card is not a run waiting for an answer');
  assert.deepEqual(
    waitingElsewhere([card('fresh', 60_000), card('edge', STALE_WAIT)], null, undefined, now),
    { id: 'edge', title: 'edge', count: 2 },
    'the boundary still counts, and the one waiting longest is the one opened',
  );
  assert.equal(
    waitingElsewhere([{ id: 'bare', messages: [{ tools: [{ state: 'proposed' }] }] }], null, undefined, now)?.count,
    1,
    'a card with no timestamp is no more than a guess, so it still counts',
  );
});

/* The run happens in the Workbench, so its code comes back here: Nono says
   whether the checks passed and offers the output, once, and the cue goes away
   when the person takes it. */
test('the checks the person ran say how they ended, and the outcome opens the output', async () => {
  const asked = [];
  await withLiveNono(async ({ w, render }) => {
    await render({ onCue: (action, detail) => asked.push({ action, detail }) });
    const face = w.document.querySelector('.nono__face');
    const bubble = () => w.document.querySelector('.nono__tip');
    const click = (el) => moments.act(() => { el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });

    await moments.act(() => {
      moments.checkRuns.publishCheckRun({ command: 'npm test', ok: false, exitCode: 1, at: 1 });
    });
    assert.equal(w.document.querySelector('.nono').getAttribute('data-offer'), 'true', 'the bulb says the run ended');
    await click(face);
    assert.match(bubble().textContent, /The checks failed \(exit 1\)\./);
    assert.match(w.document.querySelector('.nono__act').textContent, /Show the output/);
    await click(w.document.querySelector('.nono__act'));
    assert.deepEqual(asked, [{ action: 'terminal', detail: undefined }], 'the button opens the output, and asks nothing of the model');
    assert.equal(moments.checkRuns.checkRunOf()?.acknowledged, true, 'said and acted on, the cue is taken away and the run stays for the comparison');

    await moments.act(() => {
      moments.checkRuns.publishCheckRun({ command: 'npm test', ok: true, exitCode: 0, at: 2 });
    });
    await click(face);
    assert.match(bubble().textContent, /The checks passed\./);
  }, { api: liveApi });
});

test('a check run belongs to the folder it started in, and another project does not hear it', async () => {
  await withLiveNono(async ({ w, render }) => {
    moments.setTestGit(null);
    moments.setTestPkg(null);
    moments.setTestListing(null);
    const idle = { id: 'a', messages: [{ id: 'a1', role: 'assistant', content: '', tools: [], agents: [] }], agents: [] };
    await moments.act(() => moments.setTestState({
      activeSession: 'a',
      sessions: [idle],
      workspaces: [{ id: 'w1', name: 'Tides', path: '/repo-a' }, { id: 'w2', name: 'Sand', path: '/repo-b' }],
      activeWorkspace: 'w1',
      agentAsks: {},
    }));
    await render({});
    const root = w.document.querySelector('.nono');
    const face = root.querySelector('.nono__face');
    /* The run happened in the other project: its red is not this project's news,
       and its output is already in that project's terminal. */
    await moments.act(() => moments.checkRuns.publishCheckRun({ command: 'npm test', ok: false, exitCode: 1, at: Date.now(), root: '/repo-b', tail: 'Error: boom' }));
    assert.equal(root.hasAttribute('data-offer'), false, 'a run from another folder raises no bulb here');
    /* This project's own run, written with the trailing slash the host may add: it
       is the same folder, so it is said. */
    await moments.act(() => moments.checkRuns.publishCheckRun({ command: 'npm test', ok: false, exitCode: 1, at: Date.now(), root: '/repo-a/', tail: 'Error: boom' }));
    assert.equal(root.hasAttribute('data-offer'), true, 'the run of the folder on screen is said');
    await moments.act(() => { face.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.match(w.document.querySelector('.nono__tip').textContent, /The checks failed \(exit 1\)\./);
  }, { api: liveApi });
});

test('a check command comes from whichever manifest the project has', () => {
  assert.equal(checkCommand({ pyproject: '[tool.pytest.ini_options]\ntestpaths = ["tests"]' }), 'python -m pytest');
  assert.equal(checkCommand({ cargo: '[package]\nname = "x"' }), 'cargo test');
  assert.equal(checkCommand({ makefile: 'all:\n\techo\ncheck:\n\tpytest' }), 'make check');
  assert.equal(checkCommand({ makefile: 'test:\n\tpytest' }), 'make test');
  assert.equal(checkCommand({ justfile: 'check:\n  pytest' }), 'just check');
  assert.equal(checkCommand({ justfile: 'test:\n  pytest' }), 'just test');
  assert.equal(checkCommand({ deno: '{"tasks":{"check":"deno check ."}}' }), 'deno task check');
  assert.equal(checkCommand({ deno: '{"tasks":{"test":"deno test"}}' }), 'deno task test');
  assert.equal(checkCommand({ packageJson: '{"scripts":{"test":"node --test"}}', cargo: '[package]' }), 'npm run test', 'npm keeps the answer it always gave');
  /* A folder with several manifests answers in the order the app documents:
     npm, then pyproject, Cargo, Make, just and Deno last. */
  const every = {
    packageJson: '{"scripts":{"test":"node --test"}}',
    pyproject: '[tool.pytest.ini_options]',
    cargo: '[package]',
    makefile: 'check:\r\n\tpytest',
    justfile: 'check:\r\n  pytest',
    deno: '{"tasks":{"check":"deno check ."}}',
  };
  assert.equal(checkCommand(every), 'npm run test', 'npm still speaks first');
  assert.equal(checkCommand({ ...every, packageJson: null }), 'python -m pytest', 'pytest comes before Cargo, Make, just and Deno');
  assert.equal(checkCommand({ ...every, packageJson: null, pyproject: null }), 'cargo test', 'Cargo comes before Make, just and Deno');
  assert.equal(checkCommand({ ...every, packageJson: null, pyproject: null, cargo: null }), 'make check', 'Make comes before just and Deno');
  assert.equal(checkCommand({ ...every, packageJson: null, pyproject: null, cargo: null, makefile: null }), 'just check', 'just comes before Deno');
  assert.equal(checkCommand({ deno: every.deno, pyproject: null, cargo: null, makefile: null, justfile: null }), 'deno task check', 'Deno speaks when it is the only one');
  assert.equal(checkCommand({ pyproject: '[project]\nname = "x"' }), null, 'a manifest with no check says nothing');
  assert.equal(checkCommand({ makefile: 'all:\n\techo' }), null);
});

test('a script runs through the manager its lockfile names, never as its body', () => {
  assert.equal(packageManager(['package.json', 'pnpm-lock.yaml']), 'pnpm');
  assert.equal(packageManager(['package.json', 'yarn.lock']), 'yarn');
  assert.equal(packageManager(['package.json', 'bun.lockb']), 'bun');
  assert.equal(packageManager(['package.json', 'bun.lock']), 'bun');
  assert.equal(packageManager(['package.json', 'package-lock.json']), 'npm');
  assert.equal(packageManager(['package.json']), 'npm', 'no lockfile: npm, the manager the ecosystem assumes');
  /* npm, pnpm, yarn and bun all put the folder's own binaries on the PATH for a
     script; the body alone finds none of them when the tool lives only in
     node_modules/.bin. */
  const pkg = '{"scripts":{"check":"tsc --noEmit"}}';
  for (const manager of ['npm', 'pnpm', 'yarn', 'bun'])
    assert.equal(checkCommand({ packageJson: pkg }, manager), `${manager} run check`);
  assert.equal(checkCommand({ packageJson: pkg }, 'pnpm'), 'pnpm run check', 'the body is not what runs');
});

test('a check run older than the files the answer changed asks to run again', () => {
  const at = (ms) => new Date(ms).toISOString();
  assert.equal(checksRanBefore({ at: 1000 }, at(2000), 2), true);
  assert.equal(checksRanBefore({ at: 3000 }, at(2000), 2), false, 'a run after the answer covers it');
  assert.equal(checksRanBefore({ at: 1000 }, at(2000), 0), false, 'a reply that changed nothing asks for nothing');
  assert.equal(checksRanBefore(null, at(2000), 2), false);
  assert.equal(checksRanBefore({ at: 1000 }, '', 2), false, 'a reply with no clock says nothing about its age');
});

test('chats that finished out of sight are counted, not read', () => {
  const at = (ms) => new Date(ms).toISOString();
  const here = { id: 'a', messages: [{ role: 'assistant', at: at(9000) }] };
  const done = { id: 'b', messages: [{ role: 'assistant', at: at(6000) }] };
  const writing = { id: 'c', messages: [{ role: 'assistant', at: at(6000), streaming: true }] };
  assert.equal(finishedElsewhere([here, done], 'a', 4000), 1, 'the chat on screen is not counted twice');
  assert.equal(finishedElsewhere([here, done], 'a', 7000), 0, 'an answer from before the wait is not news');
  assert.equal(finishedElsewhere([here, writing], 'a', 0), 0, 'a reply still being written has not finished');
  assert.equal(finishedElsewhere(undefined, 'a', 0), 0);
  assert.equal(elsewhereDigestLine(0), null);
  assert.equal(elsewhereDigestLine(1), 'A chat finished while you were away.');
  assert.equal(elsewhereDigestLine(3), '3 chats finished while you were away.');
});

test('what the face already said survives a reload, and a cue can be put off', () => {
  let stored = null;
  const store = { getItem: () => stored, setItem: (_key, value) => { stored = value; } };
  assert.deepEqual(readSaid(store), { repo: null, checks: null, situations: [], memory: null, advisory: null, stale: null });
  const said = { repo: 'On main, 2 files are changed', checks: null, situations: ['The context is almost full.'], memory: null, advisory: null, stale: null };
  writeSaid(said, store);
  assert.deepEqual(readSaid(store), said);
  writeSaid({ ...said, situations: Array.from({ length: 30 }, (_, i) => `tip ${i}`) }, store);
  assert.equal(readSaid(store).situations.length, 20, 'the list of what was said stays bounded');
  assert.deepEqual(readSaid({ getItem: () => '{' }), { repo: null, checks: null, situations: [], memory: null, advisory: null, stale: null }, 'a blob someone edited says nothing');

  assert.equal(SNOOZE_MS, 10 * 60 * 1000);
  assert.equal(heldBack(1000, 999), true);
  assert.equal(heldBack(1000, 1000), false, 'the wait is over at its own moment');
  assert.equal(heldBack(undefined, 5), false, 'a cue with no wait is not held back');
});

test('how many chats wait is on the face, and a cue can be put off for a while', async () => {
  await withLiveNono(async ({ w, render, advance }) => {
    moments.setTestGit(null);
    moments.setTestPkg(null);
    moments.setTestListing(null);
    /* An earlier test can leave a failed check behind, which is a cue of its
       own; this test is about the two chats, so that one is taken away. */
    await moments.act(() => moments.checkRuns.clearCheckRun());
    const idle = { id: 'a', messages: [{ id: 'a1', role: 'assistant', content: '', tools: [], agents: [] }], agents: [] };
    const one = { id: 'b', title: 'Tides', messages: [{ tools: [{ state: 'proposed' }] }] };
    const two = { id: 'c', title: 'Sand', messages: [{ tools: [{ state: 'proposed' }] }] };
    await moments.act(() => moments.setTestState({ activeSession: 'a', sessions: [idle, one, two], agentAsks: {} }));
    await render({});
    const root = w.document.querySelector('.nono');
    assert.equal(root.querySelector('.nono__count').textContent, '2', 'the face says how many without a click');
    assert.match(root.querySelector('.nono__face').getAttribute('aria-label'), /2 chats are waiting/, 'and says it in words');
    const face = root.querySelector('.nono__face');
    await moments.act(() => { face.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const tip = w.document.querySelector('.nono__tip');
    assert.match(tip.textContent, /2 chats are waiting for your answer/);
    const later = [...tip.querySelectorAll('button')].find((button) => button.textContent === 'Later');
    assert.ok(later, 'a cue can wait for later');
    await moments.act(() => { later.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.equal(w.document.querySelector('.nono__tip'), null, 'the bubble goes');
    assert.equal(root.hasAttribute('data-offer'), false, 'and the bulb goes with it');
    await advance(SNOOZE_MS - 1000);
    assert.equal(root.hasAttribute('data-offer'), false, 'the wait is the whole ten minutes, not a shorter one');
    await advance(1100);
    assert.equal(root.hasAttribute('data-offer'), true, 'it comes back when the wait is over');
  }, { api: liveApi });
});

test('one chat waiting is on the face too, counted and said by name', async () => {
  await withLiveNono(async ({ w, render }) => {
    moments.setTestGit(null);
    moments.setTestPkg(null);
    moments.setTestListing(null);
    const idle = { id: 'a', messages: [{ id: 'a1', role: 'assistant', content: '', tools: [], agents: [] }], agents: [] };
    const one = { id: 'b', title: 'Tides', messages: [{ tools: [{ state: 'proposed' }] }] };
    await moments.act(() => moments.setTestState({ activeSession: 'a', sessions: [idle, one], agentAsks: {} }));
    await render({});
    const root = w.document.querySelector('.nono');
    assert.equal(root.querySelector('.nono__count').textContent, '1', 'a single chat waiting is a number on the face');
    assert.match(root.querySelector('.nono__face').getAttribute('aria-label'), /Another chat is waiting for your answer: Tides/, 'and it is named in words, which a lone 1 does not say');
    const face = root.querySelector('.nono__face');
    await moments.act(() => { face.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.match(w.document.querySelector('.nono__tip').textContent, /Another chat is waiting for your answer: Tides/, 'the bubble says what the number counts');
  }, { api: liveApi });
});

test('a failed check can be handed to the chat with the end of what it printed', async () => {
  const asked = [];
  await withLiveNono(async ({ w, render }) => {
    moments.setTestGit(null);
    moments.setTestPkg(null);
    moments.setTestListing(null);
    await moments.act(() => moments.setTestState({ activeSession: 'a', sessions: [{ id: 'a', messages: [], agents: [] }], agentAsks: {} }));
    await render({ onCue: (action, detail) => asked.push({ action, detail }) });
    await moments.act(() => moments.checkRuns.publishCheckRun({ command: 'npm test', ok: false, exitCode: 1, at: Date.now(), tail: 'Error: boom' }));
    const face = w.document.querySelector('.nono__face');
    await moments.act(() => { face.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const tip = w.document.querySelector('.nono__tip');
    assert.match(tip.textContent, /The checks failed \(exit 1\)/);
    const buttons = [...tip.querySelectorAll('button')].map((button) => button.textContent).filter(Boolean);
    assert.deepEqual(buttons, ['Show the output', 'Look into it', 'Later'], 'the outcome, the look into it, and not now');
    const look = [...tip.querySelectorAll('.nono__later')][0];
    await moments.act(() => { look.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.equal(asked.length, 1);
    assert.equal(asked[0].action, 'checkerror');
    assert.match(asked[0].detail, /Find the cause and fix it\./);
    assert.match(asked[0].detail, /Error: boom/, 'the end of the output travels with the request');
  }, { api: liveApi });
});

test('a green older than the answer changes offers the checks again', async () => {
  const asked = [];
  await withLiveNono(async ({ w, render }) => {
    moments.setTestGit(null);
    moments.setTestPkg(null);
    moments.setTestListing(null);
    const at = new Date().toISOString();
    await moments.act(() => moments.setTestState({
      activeSession: 'a',
      sessions: [{ id: 'a', messages: [{ id: 'a1', role: 'assistant', content: 'done', at, deliverables: ['src/a.ts'], tools: [], agents: [] }], agents: [] }],
      agentAsks: {},
    }));
    await moments.act(() => moments.checkRuns.publishCheckRun({ command: 'npm test', ok: true, exitCode: 0, at: Date.now() - 60_000 }));
    /* The outcome was read and acted on: the cue is gone, the run stays. */
    await moments.act(() => moments.checkRuns.clearCheckRun());
    await render({ onCue: (action, detail) => asked.push({ action, detail }) });
    const face = w.document.querySelector('.nono__face');
    await moments.act(() => { face.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const tip = w.document.querySelector('.nono__tip');
    assert.match(tip.textContent, /The checks ran before these changes\. Run them again\?/);
    await moments.act(() => { tip.querySelector('.nono__act').dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    assert.deepEqual(asked, [{ action: 'checks', detail: 'npm test' }], 'the same button runs the same command');
  }, { api: liveApi });
});

test('a green that covered the code stops covering it when the next answer changes a file', async () => {
  await withLiveNono(async ({ w, render }) => {
    moments.setTestGit(null);
    moments.setTestPkg(null);
    moments.setTestListing(null);
    const answered = new Date(Date.now() - 60_000).toISOString();
    const session = (at, files) => ({
      id: 'a',
      messages: [{ id: 'a1', role: 'assistant', content: 'done', at, deliverables: files, tools: [], agents: [] }],
      agents: [],
    });
    await moments.act(() => moments.setTestState({ activeSession: 'a', sessions: [session(answered, ['src/a.ts'])], agentAsks: {} }));
    /* The run came after the answer, so it covers the files that answer changed. */
    await moments.act(() => moments.checkRuns.publishCheckRun({ command: 'npm test', ok: true, exitCode: 0, at: Date.now() - 30_000 }));
    await moments.act(() => moments.checkRuns.clearCheckRun());
    await render({ onCue: () => {} });
    const face = w.document.querySelector('.nono__face');
    await moments.act(() => { face.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const first = w.document.querySelector('.nono__tip');
    assert.doesNotMatch(first.textContent, /The checks ran before/, 'a green from after the change covers it');
    await moments.act(() => { first.querySelector('.nono__close').dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });

    /* The answer on screen is replaced by one that changed a file after the run:
       the same green says nothing about it, without a remount. */
    const changed = new Date(Date.now()).toISOString();
    await moments.act(() => moments.setTestState({ sessions: [session(changed, ['src/a.ts', 'src/b.ts'])] }));
    await moments.act(() => { face.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    const tip = w.document.querySelector('.nono__tip');
    assert.match(tip.textContent, /The checks ran before these changes\. Run them again\?/, 'the offer comes back when the code moved under the green');
  }, { api: liveApi });
});

test('coming back says when other chats finished while the window was hidden', async () => {
  await withLiveNono(async ({ w, render }) => {
    moments.setTestGit(null);
    moments.setTestPkg(null);
    moments.setTestListing(null);
    const here = { id: 'a', messages: [{ id: 'u1', role: 'user', content: 'hi', at: new Date(0).toISOString() }], agents: [] };
    await moments.act(() => moments.setTestState({ activeSession: 'a', sessions: [here], agentAsks: {} }));
    await render({});
    const hide = (visibility) => moments.act(() => {
      Object.defineProperty(w.document, 'visibilityState', { configurable: true, get: () => visibility });
      w.document.dispatchEvent(new w.Event('visibilitychange'));
    });
    await hide('hidden');
    const at = new Date(Date.now() + 1000).toISOString();
    await moments.act(() => moments.setTestState({
      sessions: [here, { id: 'b', messages: [{ id: 'b1', role: 'assistant', content: 'done', at, deliverables: ['x.ts'], tools: [], agents: [] }], agents: [] }],
    }));
    await hide('visible');
    assert.match(w.document.querySelector('.nono__tip').textContent, /A chat finished while you were away/);
  }, { api: liveApi });
});
