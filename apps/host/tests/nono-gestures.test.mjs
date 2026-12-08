// Two gestures that are moments, not moods: the pair shakes once when a reply
// fails and then only the crosses keep breathing, and it lifts its look at the
// approval card once when that card appears — never on every render of a dock
// that stays open. Both answer to the three doors of less motion, the system,
// the app's Motion switch on Reduced and Quiet, so each one is read here with
// the door that silences it.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };

/* Nono reads the store for the chat and the project; the store watches the theme
   at import time, so the browser globals it expects exist here too. */
globalThis.window ??= globalThis;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
globalThis.document ??= { documentElement: { dataset: {} }, addEventListener() {}, removeEventListener() {} };
const memory = new Map();
globalThis.localStorage ??= { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => { memory.set(k, v); }, removeItem: (k) => memory.delete(k) };
globalThis.navigator ??= { language: 'en' };

const root = resolve(import.meta.dirname, '..');
const stubs = new Map([
  ['./ui', 'export const Icon = () => null; export const IconBtn = () => null; export const Select = () => null;'],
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
const entry = [
  "import { setTranslationLanguage } from './src/lib/i18n'; setTranslationLanguage('en');",
  "import { raisesForCard, WAITING_LOOK } from './src/components/Nono.tsx';",
  "export { raisesForCard, WAITING_LOOK };",
].join('\n');
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /.*/ }, args => stubs.has(args.path) ? { path: args.path, namespace: 'test-stub' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'test-stub' }, args => ({ contents: stubs.get(args.path) }));
  } }],
});
const dir = mkdtempSync(join(tmpdir(), 'nostroma-gestures-'));
after(() => removeScratch(dir));
const file = join(dir, 'nono-gestures.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
const nono = createRequire(import.meta.url)(file);
const css = readFileSync(join(root, 'src', 'styles', 'nono.css'), 'utf8');
const src = readFileSync(join(root, 'src', 'components', 'Nono.tsx'), 'utf8');
const card = readFileSync(join(root, 'src', 'components', 'ApprovalCard.tsx'), 'utf8');

test('a failed reply shakes the pair once, and the crosses keep breathing', () => {
  const frames = /@keyframes nono-oops-shake \{([\s\S]*?)\n\}/.exec(css);
  assert.ok(frames, 'the shake has its own keyframes');
  assert.match(frames[1], /transform: translateX\(-2px\)/, 'the pair travels to one side');
  assert.match(frames[1], /transform: translateX\(2px\)/, 'and to the other');
  const rule = /\.nono\[data-mood='oops'\] \.nono__eyes \{ animation: nono-oops-shake var\(--ns-t-control\) var\(--ns-ease\) 1; \}/.exec(css);
  assert.ok(rule, 'the pair shakes on the failure, on the control length');
  assert.doesNotMatch(rule[0], /infinite/, 'a failure lands once, it does not loop');
  assert.match(css, /nono-oops-breathe 1\.9s[^;]*infinite/, 'the crosses go on breathing after it');
});

test('the three doors silence the shake, as they silence the other moments', () => {
  assert.match(
    css,
    /@media \(prefers-reduced-motion: reduce\) \{\s*:root:not\(\[data-motion='full'\]\) \.nono\[data-mood='oops'\] \.nono__eyes \{ animation: none; \}/,
    'the system silences it, unless the person asked for Full',
  );
  assert.match(css, /\[data-motion='reduced'\] \.nono\[data-mood='oops'\] \.nono__eyes,/, "the app's Motion switch silences it");
  assert.match(css, /\.nono\[data-quiet\]\[data-mood='oops'\] \.nono__eyes \{ animation: none; \}/, 'and Quiet silences it');
});

test('a card that appears is looked at once, not on every render of the dock', () => {
  assert.equal(nono.WAITING_LOOK, 300, 'the look is one breath, not a hold');
  assert.equal(nono.raisesForCard(true, false), true, 'a card just appeared: raise the look');
  assert.equal(nono.raisesForCard(true, true), false, 'the same card is the state, not a second gesture');
  assert.equal(nono.raisesForCard(false, true), false, 'nothing waits, so there is nothing to look at');
  assert.equal(nono.raisesForCard(false, false), false);
  assert.match(
    src,
    /lookAt\.current\(document\.querySelector\('\.approvaldock'\), WAITING_LOOK, 'message'\)/,
    'the eyes go to the dock that holds the card',
  );
  assert.match(src, /const raise = raisesForCard\(waiting, raisedFor\.current\);/, 'the rule is the tested one');
  assert.match(src, /raisedFor\.current = waiting;/, 'the arrival is remembered, so a re-render asks again for nothing');
  assert.match(src, /\}, \[waiting\]\);/, 'the effect follows the arrival of the waiting state');
  assert.match(card, /className="approvaldock"/, 'the dock is the element the eyes look for');
});

test('the approval card counts what changes before the diff', () => {
  assert.match(card, /export function changeCount\(tool: Pick<ToolCall, 'name' \| 'args' \| 'effect'>\)/, 'the count has one definition');
  assert.match(card, /const added = tool\.name === 'write' \? lines\(args\.content\)/, 'the added lines are counted from the call');
  assert.match(card, /const removed = tool\.name === 'edit' \? lines\(args\.old_string\) : 0/, 'and the removed ones');
  assert.match(card, /if \(added \+ removed\) return \{ files: 1, added, removed \};/, 'one file per card, because the gate asks once per call');
  assert.match(card, /<p className="askcard__count">/, 'the card draws the count');
  assert.match(card, /tr\('Files: \{0\} · \+/, 'in the catalogue’s words');
  const size = card.indexOf('{size}');
  const diff = card.indexOf('askcard__diff', size);
  assert.ok(size > 0 && diff > size, 'before the diff, which is the point of a count');
});
