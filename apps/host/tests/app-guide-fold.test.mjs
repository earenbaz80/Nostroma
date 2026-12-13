// Settings → App guide: each section folds on its own, the index opens a folded
// one, and closing Settings does not lose which ones were folded. The panel is
// mounted in jsdom the way Settings mounts it; a click on a summary and a click
// on the index are the clicks a person makes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };

const root = resolve(import.meta.dirname, '..');
const FOLDED_KEY = 'nostroma.settings-guide.folded.';

/* React's event plugins reach for these by bare name; in a Node process they only
   live on the jsdom window. */
const jsdom = await import('jsdom');
const { JSDOM } = jsdom.default ?? jsdom;
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
const w = dom.window;
const installed = ['Element', 'Node', 'HTMLElement', 'HTMLInputElement', 'Event', 'UIEvent', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'getComputedStyle'];
for (const name of installed) globalThis[name] = w[name];
globalThis.window = w;
globalThis.document = w.document;
globalThis.localStorage = w.localStorage;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
/* The index scrolls the opened section into view; jsdom has no layout, so the
   panel can ask for it without moving anything. */
if (!w.Element.prototype.scrollIntoView) w.Element.prototype.scrollIntoView = () => {};
const realAnimationFrame = globalThis.requestAnimationFrame;
globalThis.requestAnimationFrame = (callback) => { callback(0); return 1; };

/* act() opens a MessageChannel for every call and the open ports keep the
   process alive, so every port this file opened is closed when the tests end. */
const openPorts = [];
const RealChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class TrackedChannel extends RealChannel {
  constructor(...args) { super(...args); openPorts.push(this.port1, this.port2); }
};
test.after(() => {
  for (const port of openPorts) { try { port.close(); } catch { /* already closed */ } }
  if (realAnimationFrame) globalThis.requestAnimationFrame = realAnimationFrame; else delete globalThis.requestAnimationFrame;
  w.close();
  removeScratch(dir);
});

/* tr returns the source so a test reads section titles and rules as written;
   currentLanguage follows the test, so the Spanish copy can be mounted too. */
const stubs = new Map([
  ['./ui', 'import React from "react";\nexport const Icon = () => null;'],
  ['../lib/i18n', 'export const tr = (text, values) => {\n  if (!values) return (globalThis.__guideTr ?? {})[text] ?? text;\n  return String(text).replace(/\\{(\\d+)\\}/g, (_, n) => String(values[Number(n)] ?? ""));\n};\nexport const trId = (id) => (globalThis.__guideCatalog ?? {})[id] ?? "";\nexport const currentLanguage = () => globalThis.__guideLanguage ?? "en";'],
]);
const entry = [
  'import React from "react";',
  'import { act } from "react";',
  'import { createRoot } from "react-dom/client";',
  'import { AppGuideContent } from "./src/components/AppGuide.tsx";',
  'export const element = (props) => React.createElement(AppGuideContent, props);',
  'export const mount = (el) => createRoot(el);',
  'export const flush = act;',
].join('\n');
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /.*/ }, args => stubs.has(args.path) ? { path: args.path, namespace: 'test-stub' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'test-stub' }, args => ({ contents: stubs.get(args.path), resolveDir: root }));
  } }],
});
const dir = mkdtempSync(join(tmpdir(), 'nostroma-app-guide-'));
const file = join(dir, 'guide.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
const { element, mount, flush } = createRequire(import.meta.url)(file);

const sections = () => [...w.document.querySelectorAll('.appguide details')];
const sectionOf = title => sections().find((detail) => (detail.querySelector('summary .h3')?.textContent ?? '').trim() === title);
const keyOf = detail => FOLDED_KEY + detail.closest('section').id.replace('guide-', '');
const sectionTitles = () => sections().map((detail) => (detail.querySelector('summary .h3')?.textContent ?? '').trim());
const indexButton = title => [...w.document.querySelectorAll('.appguide__index button')]
  .find((button) => button.textContent.trim() === title);
const stored = () => Object.keys(w.localStorage)
  .filter((key) => key.startsWith(FOLDED_KEY))
  .map((key) => key.slice(FOLDED_KEY.length))
  .sort();
const foldedLabel = () => w.document.querySelector('.appguide__toggle-all')?.textContent.trim();
const searchField = () => w.document.querySelector('.appguide__search');

/** Mounts what Settings mounts, as if Settings had just been opened. */
async function openGuide() {
  const host = w.document.getElementById('root');
  host.innerHTML = '';
  const rootNode = mount(host);
  await flush(async () => { rootNode.render(element({ embedded: true })); });
  return {
    host,
    close: () => flush(async () => { rootNode.unmount(); }),
  };
}

/** The user's click on the summary; jsdom does not run the details' own
 *  activation, so the toggle it would send afterwards is sent here. */
async function clickSummary(detail) {
  const summary = detail.querySelector('summary');
  const before = detail.open;
  await flush(async () => {
    summary.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
    await new Promise((done) => setTimeout(done, 0));
  });
  if (detail.open === before) {
    await flush(async () => {
      detail.open = !before;
      detail.dispatchEvent(new w.Event('toggle', { bubbles: true }));
      await new Promise((done) => setTimeout(done, 0));
    });
  }
  assert.equal(detail.open, !before, `the section ${summary.textContent.trim()} folded`);
}

/** The user's click on a button in the index. */
async function clickIndex(title) {
  const button = indexButton(title);
  assert.ok(button, `the index names ${title}`);
  await flush(async () => { button.click(); await new Promise((done) => setTimeout(done, 0)); });
}

/** The user's typing in the search field; React tracks the value it last saw,
 *  so the browser's own setter writes it before the input event is sent. */
async function searchFor(text) {
  const input = searchField();
  assert.ok(input, 'the panel has its search field');
  const setValue = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set;
  await flush(async () => {
    setValue.call(input, text);
    input.dispatchEvent(new w.Event('input', { bubbles: true }));
    await new Promise((done) => setTimeout(done, 0));
  });
  assert.equal(input.value, text, 'the search field carries what was typed');
}

test.beforeEach(() => { globalThis.__guideLanguage = 'en'; delete globalThis.__guideTr; w.localStorage.clear(); });

test('each of the ten sections folds and opens on its own, and only that section changes', async () => {
  const guide = await openGuide();
  try {
    const titles = sectionTitles();
    assert.equal(titles.length, 10, 'the panel has its ten sections');
    for (const title of titles) {
      const detail = sectionOf(title);
      assert.equal(detail.open, true, `${title} starts open`);
      assert.equal(stored().length, 0, 'nothing is folded before the first click');

      await clickSummary(detail);
      assert.equal(detail.open, false, `${title} folded`);
      assert.equal(w.localStorage.getItem(keyOf(detail)), '1', 'the flag belongs to this section\'s id');
      assert.equal(stored().length, 1, `${title} leaves one flag`);
      for (const other of sections()) {
        if (other !== detail) assert.equal(other.open, true, `${title} did not fold another section`);
      }

      await clickSummary(detail);
      assert.equal(detail.open, true, `${title} opened again`);
      assert.equal(stored().length, 0, `${title} cleared its flag`);
    }
    assert.equal(foldedLabel(), 'Collapse all', 'the button says what the next click does when every section is open');
  } finally {
    await guide.close();
  }
});

test('the index opens a section that is folded and clears its flag', async () => {
  const guide = await openGuide();
  try {
    const chat = sectionOf('Chat');
    await clickSummary(chat);
    assert.equal(chat.open, false);
    assert.equal(stored().length, 1);
    assert.equal(w.localStorage.getItem(FOLDED_KEY + 'chat'), '1');

    await clickIndex('Chat');
    assert.equal(chat.open, true, 'the index opened the folded section');
    assert.equal(w.localStorage.getItem(FOLDED_KEY + 'chat'), null, 'and the next visit remembers it open');
    assert.equal(stored().length, 0);
    for (const other of sections()) assert.equal(other.open, true, 'the index did not touch another section');
  } finally {
    await guide.close();
  }
});

test('a search shows every section open and hides the index and the fold control', async () => {
  const guide = await openGuide();
  try {
    const chat = sectionOf('Chat');
    await clickSummary(chat);
    assert.equal(chat.open, false, 'Chat starts this test folded');

    await searchFor('the');
    assert.equal(sections().length, 10, 'the search does not hide a section when every section matches');
    for (const detail of sections()) {
      const title = detail.querySelector('summary .h3')?.textContent.trim();
      assert.equal(detail.open, true, `${title} shows its matches open during a search`);
    }
    assert.equal(w.document.querySelector('.appguide__index'), null, 'the section index is hidden during a search');
    assert.equal(w.document.querySelector('.appguide__toggle-all'), null, 'the fold control is hidden during a search');
    assert.match(w.document.querySelector('.appguide__head [role="status"]')?.textContent ?? '', /entries match/,
      'the search replaces the index with how many entries match');
  } finally {
    await guide.close();
  }
});

test('clearing the search brings the index and the fold control back with the saved sections', async () => {
  const guide = await openGuide();
  try {
    await clickSummary(sectionOf('Chat'));
    await clickSummary(sectionOf('Models'));
    assert.deepEqual(stored(), ['chat', 'models'], 'Chat and Models are folded before the search');

    await searchFor('the');
    assert.equal(w.document.querySelector('.appguide__index'), null, 'the index is hidden during the search');
    assert.equal(w.document.querySelector('.appguide__toggle-all'), null, 'the fold control is hidden during the search');

    await searchFor('');
    assert.ok(w.document.querySelector('.appguide__index'), 'clearing the search brings the index back');
    assert.ok(w.document.querySelector('.appguide__toggle-all'), 'clearing the search brings the fold control back');
    assert.equal(foldedLabel(), 'Collapse all', 'the fold control describes the recovered mixed state');
    assert.equal(sections().length, 10, 'every section is back after the search');
    assert.deepEqual(sections().map((detail) => detail.open), [true, false, true, false, true, true, true, true, true, true],
      'Chat and Models are folded again; the other eight are open');
    assert.deepEqual(stored(), ['chat', 'models'], 'the saved flags are unchanged by searching and clearing');
    assert.equal(w.document.querySelector('.appguide__head [role="status"]'), null, 'the match counter is gone with the search');
  } finally {
    await guide.close();
  }
});

test('the Spanish reset row is found by its Spanish and English words', async () => {
  globalThis.__guideLanguage = 'es';
  globalThis.__guideTr = { 'Appearance: Reset': 'Apariencia: Restablecer' };
  const guide = await openGuide();
  try {
    for (const query of ['Apariencia', 'restablecer', 'Appearance', 'Reset defaults']) {
      await searchFor(query);
      const names = [...w.document.querySelectorAll('.appguide__item strong')].map((node) => node.textContent.trim());
      assert.ok(names.includes('Apariencia: Restablecer'), `"${query}" finds Apariencia: Restablecer`);
    }
  } finally {
    globalThis.__guideLanguage = 'en';
    await guide.close();
  }
});

/* Spanish was the only translated guide the search was asked about; another
   language proves the rows are read from the file that matches the language. */
test('the German reset row is found by its German words', async () => {
  globalThis.__guideLanguage = 'de';
  globalThis.__guideTr = { 'Appearance: Reset': 'Darstellung: Zurücksetzen' };
  const guide = await openGuide();
  try {
    for (const query of ['Darstellung', 'Zurücksetzen']) {
      await searchFor(query);
      const names = [...w.document.querySelectorAll('.appguide__item strong')].map((node) => node.textContent.trim());
      assert.ok(names.includes('Darstellung: Zurücksetzen'), `"${query}" finds Darstellung: Zurücksetzen`);
    }
  } finally {
    globalThis.__guideLanguage = 'en';
    await guide.close();
  }
});

test('the Spanish guide shows Apariencia: Restablecer, and its search finds it', async () => {
  globalThis.__guideLanguage = 'es';
  globalThis.__guideTr = { 'Appearance: Reset': 'Apariencia: Restablecer' };
  const guide = await openGuide();
  try {
    const row = [...w.document.querySelectorAll('.appguide__item')]
      .find((item) => item.querySelector('strong')?.textContent.trim() === 'Apariencia: Restablecer');
    assert.ok(row, 'the Spanish guide has the Apariencia: Restablecer row');
    const details = row.closest('details');
    assert.equal(details?.open, true, 'the row is shown, not inside a folded section');
    assert.equal(details.closest('section')?.id, 'guide-settings', 'the row belongs to the Ajustes section');
    assert.equal(searchField()?.value, '', 'the row is shown before any search');

    await searchFor('Apariencia');
    const names = [...w.document.querySelectorAll('.appguide__item strong')].map((node) => node.textContent.trim());
    assert.ok(names.includes('Apariencia: Restablecer'), 'the search finds Apariencia: Restablecer');
  } finally {
    globalThis.__guideLanguage = 'en';
    await guide.close();
  }
});

test('closing and opening Settings keeps exactly the sections that were folded', async () => {
  const first = await openGuide();
  const chat = sectionOf('Chat');
  const models = sectionOf('Models');
  await clickSummary(chat);
  await clickSummary(models);
  assert.deepEqual(sections().map((detail) => detail.open), [true, false, true, false, true, true, true, true, true, true],
    'Chat and Models are folded; the other eight stay open');
  assert.deepEqual(stored(), ['chat', 'models']);
  await first.close();

  const second = await openGuide();
  try {
    assert.equal(sectionOf('Chat').open, false, 'Chat is still folded after Settings opens again');
    assert.equal(sectionOf('Models').open, false, 'Models is still folded after Settings opens again');
    assert.equal(foldedLabel(), 'Collapse all', 'the button still offers the action for the mixed state');
    for (const detail of sections()) {
      const title = detail.querySelector('summary .h3')?.textContent.trim();
      if (title !== 'Chat' && title !== 'Models') assert.equal(detail.open, true, `${title} is still open`);
    }
    assert.deepEqual(stored(), ['chat', 'models'], 'the flags survive the reopen');
  } finally {
    await second.close();
  }
});
