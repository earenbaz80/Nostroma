/** The desktop Models page keeps Download and Load model as two separate presses: the real screen, mounted in jsdom against a fixture of the host's answers. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const read = p => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
/* The plan templates in every language, keyed by their English text, so the stubbed i18n answers trIn the way the real catalogue does. */
const planCatalogs = (() => {
  const languages = ['en', 'zh', 'ja', 'de', 'es', 'ru', 'pt', 'ko', 'fr'];
  const en = JSON.parse(read('src/locales/plan-en.json'));
  const baseEn = JSON.parse(read('src/locales/en.json'));
  const labelId = Object.keys(baseEn).find(id => baseEn[id] === 'Unload after idle seconds');
  const tables = {};
  for (const language of languages) {
    const translated = JSON.parse(read(`src/locales/plan-${language}.json`));
    const base = language === 'en' ? baseEn : JSON.parse(read(`src/locales/${language}.json`));
    const table = { ...Object.fromEntries(Object.keys(en).map(id => [en[id], translated[id]])) };
    for (const feature of ['df2', 'pic']) {
      const source = JSON.parse(read(`src/locales/${feature}-en.json`));
      const target = language === 'en' ? source : JSON.parse(read(`src/locales/${feature}-${language}.json`));
      Object.assign(table, Object.fromEntries(Object.keys(source).map(id => [source[id], target[id]])));
    }
    tables[language] = { ...table, 'Unload after idle seconds': base[labelId] };
  }
  return tables;
})();
globalThis.__trInCatalogs = planCatalogs;

const jsdom = await import('jsdom');
const { JSDOM } = jsdom.default ?? jsdom;
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const w = dom.window;
for (const name of ['Element', 'Node', 'HTMLElement', 'HTMLInputElement', 'Event', 'UIEvent', 'MouseEvent', 'getComputedStyle'])
  if (w[name]) globalThis[name] = w[name];
globalThis.window = w;
globalThis.document = w.document;
globalThis.localStorage = w.localStorage;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.matchMedia = w.matchMedia;
globalThis.requestAnimationFrame = cb => setTimeout(() => cb(0), 0);
globalThis.cancelAnimationFrame = id => clearTimeout(id);
const scrolled = [];
w.HTMLElement.prototype.scrollIntoView = function (options) { scrolled.push({ element: this, options, text: this.textContent ?? '' }); };
globalThis.__scrolled = scrolled;

/* act() opens a MessageChannel for every call; close the ports when the tests end so the process exits. */
const openPorts = [];
const RealChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class TrackedChannel extends RealChannel {
  constructor(...args) { super(...args); openPorts.push(this.port1, this.port2); }
};

/* The child components draw nothing; the client, native bridge and store record what the screen asks for. */
const nothing = name => `import React from 'react'; export const ${name} = () => null;`;
const stubs = new Map([
  ['i18n', `export const localeTag = () => 'en';
export const currentLanguage = () => globalThis.__language ?? 'en';
export const tr = (text, values) => typeof text === 'string' && Array.isArray(values)
  ? text.replace(/\\{(\\d+)\\}/g, (_, n) => String(values[Number(n)] ?? '')) : text;
export const trIn = (language, text, values) => {
  const table = globalThis.__trInCatalogs?.[language];
  const template = table && typeof table[text] === 'string' ? table[text] : text;
  return typeof template === 'string' && Array.isArray(values)
    ? template.replace(/\\{(\\d+)\\}/g, (_, n) => String(values[Number(n)] ?? '')) : template;
};`],
  ['../lib/client', `export const api = {
  post: async (path, body) => {
    (globalThis.__planCalls ??= []).push({ path, body });
    return typeof globalThis.__planResponse === 'function' ? await globalThis.__planResponse(path, body) : globalThis.__planResponse;
  },
  get: async () => null, put: async () => null, patch: async () => null, del: async () => null,
};`],
  ['../lib/native', `export const useNative = () => globalThis.__native;
export const nativeAction = async (path, body) => {
  (globalThis.__actions ??= []).push({ path, body });
  const id = 'job-' + globalThis.__actions.length;
  if (globalThis.__completeAction && globalThis.__native) globalThis.__native = { ...globalThis.__native, jobs: [...(globalThis.__native.jobs ?? []), { id, kind: body?.kind ?? 'load', state: 'done', summary: 'Done', error: null, result: null }] };
  return { id };
};
export const nativeState = () => globalThis.__native;
export const refreshNative = async () => {};
export const installedListPending = () => false;`],
  ['../lib/store', `export const useStore = (selector) => selector({ imageModels: [], hardware: null, providers: null, setup: { choices: { onboarding: { manual: false } } } });
export const go = () => {};
export const setSettingsSection = () => {};
export const selectRemoteModel = (value) => { (globalThis.__remoteCleared ??= []).push(value); };
export const pushToast = (...args) => { (globalThis.__toasts ??= []).push(args); };`],
  ['../lib/kept-state', `import { useState } from 'react';
export const useKept = (key, initial) => useState(initial);
export const forgetKept = () => {};`],
  ['../lib/native-tune', `export const tuneEffective = async () => null;`],
  ['../lib/download-eta', `export const installProgress = () => undefined;
export const installStage = () => undefined;
export const loadEtaText = () => '';
export const loadStageText = () => '';
export const stageText = () => '';
export const useDownloadEta = () => '';`],
  ['./layout', `import React from 'react'; export const Screen = ({ actions, children }) => React.createElement('div', null, actions, children);`],
  ['./ui', `import React from 'react';
export const Icon = () => null;
export const Btn = ({ children, onClick, disabled, title, 'aria-label': ariaLabel }) => React.createElement('button', { type: 'button', onClick, disabled, title, 'aria-label': ariaLabel }, children);
export const Select = () => null;
export const Dialog = ({ open, title, children, actions }) => open ? React.createElement('div', { role: 'dialog' }, title ? React.createElement('h2', null, title) : null, children, actions ? React.createElement('div', { className: 'dialog-actions' }, actions) : null) : null;
export const ErrorNotice = ({ message }) => React.createElement('p', { className: 'error' }, message ?? '');`],
  ['./VersionTable', `import React from 'react'; export const VersionTable = ({ versions, onContextMenu }) => React.createElement('div', { className: 'version-table-stub' }, (versions ?? []).map(v => React.createElement('button', { key: v.id, type: 'button', className: 'version-row', 'data-id': v.id, onContextMenu: e => { e.preventDefault(); onContextMenu?.(v, { x: 10, y: 10 }); } }, 'version ' + v.id)));`],
  ['./FamilySwitch', nothing('FamilySwitch')],
  ['./PcComputer', nothing('PcComputer')],
  ['./GpuRoles', nothing('GpuRoles')],
  ['./DownloadParts', nothing('DownloadParts')],
  ['./EngineWarning', nothing('EngineWarning')],
  ['./EngineUpdateCard', nothing('EngineUpdateCard')],
  ['./EngineUpdateDialog', nothing('EngineUpdateDialog')],
  ['./NativeSettings', nothing('NativeSettings')],
  ['./NativeSettingsFile', nothing('NativeSettingsFile')],
  ['./RunImageModel', nothing('RunImageModel')],
  ['./NativePresets', nothing('NativePresets')],
  ['./NativeTune', nothing('NativeTune')],
  ['./NativeTuneBadge', nothing('NativeTuneBadge')],
  ['./ModelFinder', nothing('ModelFinder')],
  ['./FloatingMenu', `import React from 'react'; export const FloatingMenu = ({ children }) => React.createElement('div', { role: 'menu' }, children);`],
]);

const entry = [
  "import React from 'react';",
  "import { act } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { NativeModels } from './src/components/NativeModels.tsx';",
  "import { evictionQuestionText, keptRefusalText, planDiskShortText, planSpaceWarningText, planTakesText } from './src/lib/native-plan-text.ts';",
  "import { evictionStopText, jobErrorSentence, jobSummaryPartsText, jobSummaryText, jobSummaryWith } from './src/lib/native-job-text.ts';",
  'export { evictionQuestionText, keptRefusalText, planDiskShortText, planSpaceWarningText, planTakesText };',
  'export { evictionStopText, jobErrorSentence, jobSummaryPartsText, jobSummaryText, jobSummaryWith };',
  'export const element = (props) => React.createElement(NativeModels, props);',
  'export const mount = (el) => createRoot(el);',
  'export const flush = act;',
].join('\n');
const dir = mkdtempSync(join(tmpdir(), 'nostroma-download-load-'));
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'tsx' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
  plugins: [{ name: 'fixture', setup(b) {
    b.onResolve({ filter: /.*/ }, args => {
      const key = /^(\.\.?\/)+(lib\/)?i18n(\.ts)?$/.test(args.path) ? 'i18n' : args.path;
      return stubs.has(key) ? { path: key, namespace: 'test-stub' } : undefined;
    });
    b.onLoad({ filter: /.*/, namespace: 'test-stub' }, args => ({ contents: stubs.get(args.path), resolveDir: root }));
  } }],
  loader: { '.svg': 'dataurl', '.png': 'dataurl', '.css': 'empty' },
});
const file = join(dir, 'models.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
const { element, mount, flush, evictionQuestionText, keptRefusalText, planDiskShortText, planSpaceWarningText, planTakesText, evictionStopText, jobErrorSentence, jobSummaryPartsText, jobSummaryText, jobSummaryWith } = createRequire(import.meta.url)(file);

test.after(() => {
  for (const port of openPorts) { try { port.close(); } catch { /* already closed */ } }
  w.close();
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ }
});

const catalog = {
  families: [{ family: 'qwen', title: 'Qwen3.8-Flash-Next', about: 'Native fixture', images: false, experimental: false, sizes: [
    { id: 'iq2_xs', model: 'IQ2_XS', download_gb: 68, ram_needed_gb: 48, about: 'Compact', installed: false },
  ] }],
  contexts: [32768, 131072],
  recommendation: { family: 'qwen', model: 'IQ2_XS', context: 131072 },
};
const nativeState = (extra = {}) => ({
  available: true, packaged: true, checking: false, repo: '', summary: '', error: null,
  catalog, installed: { models: [], data_folder: 'C:/models', engine: { version: '0.1.62' } },
  hardware: { ram_gb: 64, gpus: [{ index: 0, name: 'NVIDIA RTX 4090', vendor: 'nvidia', vram_gb: 24 }] },
  instances: [], jobs: [], defaultId: null, fields: [], capabilities: { dflash2: false },
  ...extra,
});
const downloaded = (extra = {}) => ({
  model: 'iq2_xs', config: 'nostroma-iq2_xs.json', model_name: 'IQ2_XS', context: 131072, kv: 'int8',
  lowRamMode: 'auto', images: 'off', ready: true, ...extra,
});
const installJob = (id, extra = {}) => ({ id, kind: 'install', model: 'iq2_xs', state: 'done', startedAt: '2026-12-22T10:00:00.000Z', summary: 'Done', ...extra });
const loadJob = (id, extra = {}) => ({ id, kind: 'load', model: 'iq2_xs', state: 'done', startedAt: '2026-12-22T10:00:00.000Z', summary: 'Ready', result: { instanceId: 'inst-1' }, ...extra });

async function openModels(native, plan = { plan: { disk_short: null } }, language = 'en') {
  globalThis.__language = language;
  globalThis.__native = native;
  globalThis.__completeAction = false;
  globalThis.__scrolled.length = 0;
  globalThis.__planResponse = plan;
  globalThis.__planCalls = [];
  globalThis.__actions = [];
  globalThis.__toasts = [];
  globalThis.__remoteCleared = [];
  const host = w.document.createElement('div');
  w.document.body.appendChild(host);
  const rootNode = mount(host);
  const props = { onOtherModels() {}, onImport() {}, onConnectEngine() {} };
  const render = async () => flush(async () => { rootNode.render(element(props)); });
  const settle = async () => { await flush(async () => { await new Promise(done => setTimeout(done, 0)); }); };
  await render();
  await settle();
  const button = (label) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === label);
  const click = async (label) => {
    const b = button(label);
    assert.ok(b, `the page shows the ${label} button`);
    await flush(async () => { b.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    await settle();
  };
  const redraw = async (next) => { globalThis.__native = next; await render(); await settle(); };
  const close = async () => { await flush(async () => { rootNode.unmount(); }); host.remove(); };
  return { button, click, settle, redraw, close, text: () => host.textContent ?? '' };
}

async function downloadFromManage(m) {
  await m.click('Manage models');
  const row = w.document.querySelector('.native-manage-row');
  assert.ok(row, 'the version is listed in Manage models');
  await flush(async () => { row.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 })); });
  await m.settle();
  const item = [...w.document.querySelectorAll('[role="menuitem"]')].find(b => b.textContent.trim() === 'Download');
  assert.ok(item, 'the context menu offers Download');
  await flush(async () => { item.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
  await m.settle();
}

test('Download only installs the model (loadAfter false in the plan and the install) and keeps the model chosen for API chats', async () => {
  const m = await openModels(nativeState());
  try {
    assert.ok(m.button('Download'), 'a model not downloaded yet offers Download');
    assert.equal(m.button('Load model'), undefined);
    await m.click('Download');
    assert.equal(globalThis.__planCalls.length, 1, 'Download reads the plan first');
    const plan = globalThis.__planCalls[0];
    assert.equal(plan.path, '/api/native/plan');
    assert.equal(plan.body.family, 'qwen');
    assert.equal(plan.body.model, 'IQ2_XS');
    assert.equal(plan.body.context, 131072, 'the page context is sent');
    assert.equal(plan.body.loadAfter, false, 'Download asks the plan for an install only');
    assert.equal(globalThis.__actions.length, 1);
    assert.equal(globalThis.__actions[0].path, 'operations');
    assert.equal(globalThis.__actions[0].body.kind, 'install');
    assert.equal(globalThis.__actions[0].body.args.loadAfter, false, 'Download starts an install only');
    assert.deepEqual(globalThis.__toasts, [], 'nothing is said before the job ends');

    await m.redraw(nativeState({ installed: { models: [downloaded()], data_folder: 'C:/models' }, jobs: [installJob('job-1')] }));
    assert.deepEqual(globalThis.__toasts, [['success', 'Downloaded', 'Load model when you’re ready.']], 'a finished download says how to load it later');
    assert.deepEqual(globalThis.__remoteCleared, [], 'a finished download does not clear the model chosen for API chats');
    assert.ok(m.button('Load model'), 'after the download the primary button offers Load model');
    assert.equal(m.button('Download'), undefined);
  } finally { await m.close(); }
});

test('Load model loads a ready version directly; a finished load says Model ready and makes it the chat default', async () => {
  const m = await openModels(nativeState({ installed: { models: [downloaded()], data_folder: 'C:/models' } }));
  try {
    assert.ok(m.button('Load model'), 'an installed version offers Load model instead of Download');
    assert.equal(m.button('Download'), undefined);
    await m.click('Load model');
    assert.equal(globalThis.__planCalls.length, 0, 'a load that matches the installed settings needs no prepare plan');
    assert.equal(globalThis.__actions.length, 1);
    assert.equal(globalThis.__actions[0].path, 'operations');
    assert.equal(globalThis.__actions[0].body.kind, 'load');
    assert.equal(globalThis.__actions[0].body.args.model, 'iq2_xs');
    await m.redraw(nativeState({ installed: { models: [downloaded()], data_folder: 'C:/models' }, jobs: [loadJob('job-1')] }));
    assert.deepEqual(globalThis.__toasts, [['success', 'Model ready', 'Start a new chat when you’re ready.']], 'a finished load says the model is ready');
    assert.deepEqual(globalThis.__remoteCleared, [null], 'a finished load clears the remote model so the loaded one is used');
  } finally { await m.close(); }
});

test('Load model plans and prepares with loadAfter true when the page settings differ from the installed ones', async () => {
  /* An old 32K install without the chosen marker opens the page at 128K, so the page and the installed settings differ. */
  const installed = downloaded({ context: 32768, contextChosen: false });
  const m = await openModels(nativeState({ installed: { models: [installed], data_folder: 'C:/models' } }));
  try {
    await m.click('Load model');
    assert.equal(globalThis.__planCalls.length, 1, 'a prepare reads the plan first');
    assert.equal(globalThis.__planCalls[0].body.loadAfter, true, 'Load asks the plan to load after preparing');
    assert.equal(globalThis.__planCalls[0].body.context, 131072, 'the page context is sent, not the saved 32K');
    assert.equal(globalThis.__actions.length, 1);
    assert.equal(globalThis.__actions[0].body.kind, 'install');
    assert.equal(globalThis.__actions[0].body.args.loadAfter, true, 'Load installs with loadAfter true when it must prepare again');
  } finally { await m.close(); }
});

test('the drafter note belongs only to a load, not to a plain download', async () => {
  const plan = { plan: { disk_short: null }, drafting: { needed: true, gb: 1.2 } };
  const d = await openModels(nativeState(), plan);
  try {
    await d.click('Download');
    await d.redraw(nativeState({ jobs: [installJob('job-1', { state: 'running', summary: 'Downloading' })] }));
    assert.ok(!d.text().includes('drafter: about 1.2 GB'), 'Download does not promise a drafter download');
  } finally { await d.close(); }

  const installed = downloaded({ context: 32768, contextChosen: false });
  const l = await openModels(nativeState({ installed: { models: [installed], data_folder: 'C:/models' } }), plan);
  try {
    await l.click('Load model');
    assert.equal(globalThis.__planCalls[0].body.loadAfter, true);
    await l.redraw(nativeState({ installed: { models: [installed], data_folder: 'C:/models' }, jobs: [installJob('job-1', { state: 'running', summary: 'Preparing' })] }));
    assert.ok(l.text().includes('Choosing MTP downloads its drafter: about 1.2 GB, once.'), 'Load says the extra drafter download');
  } finally { await l.close(); }
});

test('right-click Download reads the plan first and then installs without loading, like the main button', async () => {
  const m = await openModels(nativeState());
  try {
    const row = w.document.querySelector('.version-row[data-id="iq2_xs"]');
    assert.ok(row, 'the version row is on the page');
    await flush(async () => { row.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 })); });
    await m.settle();
    const item = [...w.document.querySelectorAll('[role="menuitem"]')].find(b => b.textContent.trim() === 'Download');
    assert.ok(item, 'the right-click menu offers Download');
    await flush(async () => { item.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    await m.settle();
    assert.equal(globalThis.__planCalls.length, 1, 'right-click Download goes through /api/native/plan');
    assert.equal(globalThis.__planCalls[0].path, '/api/native/plan');
    assert.equal(globalThis.__planCalls[0].body.family, 'qwen');
    assert.equal(globalThis.__planCalls[0].body.model, 'IQ2_XS');
    assert.equal(globalThis.__planCalls[0].body.loadAfter, false, 'right-click Download asks the plan for an install only');
    assert.equal(globalThis.__actions.length, 1);
    assert.equal(globalThis.__actions[0].body.kind, 'install');
    assert.equal(globalThis.__actions[0].body.args.loadAfter, false);
  } finally { await m.close(); }
});

const partialDownload = () => downloaded({ ready: false, diskGb: 0.3 });
const warningPlan = { plan: { disk_short: null, older_models: [{ id: 'other' }], space_warning: 'Other models use 159.0 GB together.' } };

test('right-click Download in Manage models closes the dialog, shows the plan and installs after confirmation', async () => {
  const m = await openModels(nativeState({ installed: { models: [partialDownload()], data_folder: 'C:/models' } }), warningPlan);
  try {
    await downloadFromManage(m);
    assert.equal(globalThis.__planCalls.length, 1, 'right-click Download reads the plan first');
    assert.ok(!w.document.querySelector('.native-manage'), 'Manage models closes when the right-click Download starts');
    const note = w.document.querySelector('.native-plan-note');
    assert.ok(note && note.textContent.includes('Other models use 159.0 GB together.'), 'the plan is shown before anything installs');
    assert.equal(globalThis.__actions.length, 0, 'nothing installs until the person confirms the plan');
    const confirm = [...note.querySelectorAll('button')].find(b => b.textContent.trim() === 'Download');
    assert.ok(confirm, 'the plan offers Download to confirm');
    await flush(async () => { confirm.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    await m.settle();
    assert.equal(globalThis.__actions.length, 1, 'confirming starts one install');
    assert.equal(globalThis.__actions[0].body.kind, 'install');
    assert.equal(globalThis.__actions[0].body.args.loadAfter, false, 'the confirmed install only downloads');
  } finally { await m.close(); }
});

const evictionPlan = {
  plan: {
    disk_short: null,
    older_models: [{ model: 'old-a', gb: 40 }, { model: 'old-b', gb: 20 }],
    frees_gb: 65,
    space_warning: 'The 2 other downloaded models use 60.0 GB together. Deleting all of them in Manage models frees at least 65.0 GB.',
    takes: 'about 20-90 minutes, mostly the download; the PC stays usable',
  },
  eviction: {
    models: [{ label: 'Qwen4 35B A3B', gb: 27.72, seconds: 120, why: 'memory' }],
    question: 'Preparing this model needs the memory of Qwen4 35B A3B. Stopping it frees 27.7 GB of memory, and loading it again takes about 2 minutes. Continue?',
  },
};

test('the Spanish page translates the eviction question and keeps the plan flow unchanged', async () => {
  const m = await openModels(nativeState({ installed: { models: [partialDownload()], data_folder: 'C:/models' } }), evictionPlan, 'es');
  try {
    await downloadFromManage(m);
    const paragraphs = [...w.document.querySelectorAll('.native-plan-note p')].map(p => p.textContent);
    assert.deepEqual(paragraphs, [
      'Preparar este modelo necesita la memoria de Qwen4 35B A3B. Detenerlo libera 27.7 GB de memoria, y volver a cargarlo tarda unos 2 minutos. ¿Continuar?',
      'Los otros 2 modelos descargados usan 60.0 GB en total. Eliminarlos todos en Gestionar modelos libera al menos 65.0 GB.',
      'unos 20-90 minutos, sobre todo de descarga; el equipo se puede seguir usando',
    ], 'the whole plan note is in Spanish');
    assert.equal(globalThis.__planCalls.length, 1, 'right-click Download still reads the plan once');
    assert.equal(globalThis.__planCalls[0].body.loadAfter, false, 'the plan request keeps download-only');
    assert.equal(globalThis.__actions.length, 0, 'nothing installs until the person confirms');
    const confirm = [...w.document.querySelectorAll('.native-plan-note button')].find(b => b.textContent.trim() === 'Download');
    await flush(async () => { confirm.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    await m.settle();
    assert.equal(globalThis.__actions.length, 1, 'confirming starts one install');
    assert.equal(globalThis.__actions[0].body.kind, 'install');
    assert.equal(globalThis.__actions[0].body.args.loadAfter, false, 'the confirmed install still downloads only');
  } finally { await m.close(); }
});

test('the German page shows the plan in German and keeps the plan flow unchanged', async () => {
  const m = await openModels(nativeState({ installed: { models: [partialDownload()], data_folder: 'C:/models' } }), evictionPlan, 'de');
  try {
    await downloadFromManage(m);
    const paragraphs = [...w.document.querySelectorAll('.native-plan-note p')].map(p => p.textContent);
    assert.equal(paragraphs[0],
      'Bei der Vorbereitung dieses Modells wird der Arbeitsspeicher von Qwen4 35B A3B benötigt. Stoppen gibt 27.7 GB Arbeitsspeicher frei, und erneutes Laden dauert etwa 2 Minuten. Weiter?');
    assert.match(paragraphs[1], /^Die anderen 2 heruntergeladenen Modelle belegen insgesamt 60\.0 GB\./);
    assert.equal(paragraphs[2], 'etwa 20–90 Minuten, überwiegend der Download; der PC bleibt nutzbar');
    assert.equal(globalThis.__actions.length, 0, 'nothing installs until the person confirms');
    const confirm = [...w.document.querySelectorAll('.native-plan-note button')].find(b => b.textContent.trim() === 'Download');
    await flush(async () => { confirm.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    await m.settle();
    assert.equal(globalThis.__actions.length, 1, 'confirming starts one install');
  } finally { await m.close(); }
});

test('the Spanish eviction question matches the host sentence for each stop reason and figure', () => {
  const es = (models, question = 'English question') => evictionQuestionText({ question, models }, 'es');
  assert.equal(es([{ label: 'Qwen iq2_xs', gb: 46.52, seconds: 225 }]),
    'Preparar este modelo necesita la memoria de Qwen iq2_xs. Detenerlo libera 46.5 GB de memoria, y volver a cargarlo tarda unos 4 minutos. ¿Continuar?');
  assert.equal(es([{ label: 'Qwen iq2_xs', gb: 46.52, seconds: 225 }, { label: 'Qwen iq3_s', gb: 61.48, seconds: 300 }]),
    'Preparar este modelo necesita la memoria de Qwen iq2_xs y Qwen iq3_s. Detenerlos libera 108.0 GB de memoria, y volver a cargarlos tarda unos 5 minutos. ¿Continuar?',
    'several models: their names, the memory together and the slowest one to load');
  assert.equal(es([{ label: 'Qwen iq2_xs', gb: null, seconds: null }]),
    'Preparar este modelo necesita la memoria de Qwen iq2_xs. Detenerlo libera su memoria. ¿Continuar?',
    'a config the app cannot read still asks, without inventing a figure');
  assert.equal(es([
    { label: 'Qwen iq2_xs', gb: 3, seconds: 30, why: 'files' },
    { label: 'Qwen iq3_s', gb: 4, seconds: 60, why: 'memory' }]),
    'Preparar este modelo reescribe un archivo que Qwen iq2_xs tiene abierto y necesita la memoria de Qwen iq3_s. Detenerlos libera 7.0 GB de memoria, y volver a cargarlos tarda alrededor de un minuto. ¿Continuar?',
    'a mixed stop names both reasons');
  assert.equal(es([{ label: 'Qwen iq2_xs', gb: 3, seconds: 30, why: 'again' }]),
    'Preparar este modelo sustituye el motor de Qwen iq2_xs. Detenerlo libera 3.0 GB de memoria, y volver a cargarlo tarda unos 30 segundos. ¿Continuar?',
    'the same model prepared again says its engine is replaced');
  assert.equal(es([
    { label: 'Qwen iq2_xs', gb: 1, seconds: 50, why: 'files' },
    { label: 'Qwen iq3_s', gb: 1, seconds: 50, why: 'files' },
    { label: 'Qwen iq3_xxs', gb: 1, seconds: 50, why: 'files' }]),
    'Preparar este modelo reescribe un archivo que Qwen iq2_xs, Qwen iq3_s y Qwen iq3_xxs tienen abierto. Detenerlos libera 3.0 GB de memoria, y volver a cargarlos tarda alrededor de un minuto. ¿Continuar?',
    'three models with a shared open file: plural verb, three names and the one-minute wording');
  assert.equal(es([{ label: 'Qwen iq2_xs', gb: 3, seconds: null, why: 'other' }]),
    'Preparar este modelo necesita la memoria de Qwen iq2_xs. Detenerlo libera 3.0 GB de memoria. ¿Continuar?',
    'an unknown reason counts as memory, and no time figure leaves out the reload clause');
  assert.equal(evictionQuestionText({ question: 'English question', models: [{ label: 'Qwen iq2_xs', gb: 3, seconds: 30 }] }, 'en'), 'English question', 'other languages keep the host question');
  assert.equal(es([]), 'English question', 'no structured models keeps the host question');
});

test('the Spanish plan texts match the host for older models, takes, disk space and a kept-model refusal', () => {
  const plan = {
    model: 'IQ2_XS', disk_short: 'English disk message', disk_needed_gb: 76, disk_free_gb: 10, data_folder: 'C:/models',
    takes: 'about 20-90 minutes, mostly the download; the PC stays usable',
    older_models: [{ model: 'old-a', gb: 40 }, { model: 'old-b', gb: 20 }], frees_gb: 65, space_warning: 'English space warning',
  };
  assert.equal(planSpaceWarningText({ ...plan, older_models: [{ model: 'old', gb: 42.5 }] }, 'es'),
    'Otro modelo descargado usa 42.5 GB. Eliminarlo en Gestionar modelos libera ese espacio.');
  assert.equal(planSpaceWarningText(plan, 'es'),
    'Los otros 2 modelos descargados usan 60.0 GB en total. Eliminarlos todos en Gestionar modelos libera al menos 65.0 GB.');
  assert.equal(planSpaceWarningText({ space_warning: 'Keep me', older_models: [{ id: 'other' }] }, 'es'), 'Keep me', 'missing structured figures keep the host sentence');
  assert.equal(planSpaceWarningText(plan, 'en'), 'English space warning', 'other languages keep the host space warning');
  assert.equal(planTakesText(plan, 'es'), 'unos 20-90 minutos, sobre todo de descarga; el equipo se puede seguir usando');
  assert.equal(planTakesText(plan, 'en'), 'about 20-90 minutes, mostly the download; the PC stays usable', 'other languages keep the host takes line');
  assert.equal(planTakesText({ takes: 'Something else' }, 'es'), 'Something else', 'an unknown takes line stays as the host sent it');
  assert.equal(planDiskShortText(plan, 'es'),
    'No hay suficiente espacio libre en disco para IQ2_XS: se necesitan unos 76 GB en C:/models y hay 10 GB libres; libera espacio o elige otra carpeta de datos en una unidad más grande (por ejemplo, D:\\Nostroma-data)');
  assert.equal(planDiskShortText({ disk_short: 'Keep me' }, 'es'), 'Keep me', 'missing structured disk fields keep the host sentence');
  assert.equal(planDiskShortText(plan, 'en'), 'English disk message', 'other languages keep the host message');
  assert.equal(keptRefusalText({ refusal: 'English refusal', labels: ['Qwen iq2_xs'] }, 'es'),
    'Qwen iq2_xs está configurado para permanecer en la memoria, así que preparar los archivos no lo detuvo. Descárgalo de la memoria en Modelos, o pon «Segundos de inactividad antes de liberar el modelo» por encima de cero y vuelve a intentarlo.');
  assert.equal(keptRefusalText({ refusal: 'English refusal', labels: ['Qwen iq2_xs', 'Qwen iq3_s'] }, 'es'),
    'Qwen iq2_xs y Qwen iq3_s están configurados para permanecer en la memoria, así que preparar los archivos no los detuvo. Descárgalos de la memoria en Modelos, o pon «Segundos de inactividad antes de liberar el modelo» por encima de cero y vuelve a intentarlo.');
  assert.equal(keptRefusalText({ refusal: 'Keep me', labels: [] }, 'es'), 'Keep me', 'no structured labels keeps the host refusal');
  assert.equal(keptRefusalText({ refusal: 'English refusal', labels: ['Qwen iq2_xs'] }, 'en'), 'English refusal', 'other languages keep the host refusal');
});

test('the Spanish page translates the disk-space plan message and still starts nothing', async () => {
  const plan = {
    plan: {
      model: 'IQ2_XS', data_folder: 'C:/models', disk_needed_gb: 76, disk_free_gb: 10,
      disk_short: 'not enough free disk space for IQ2_XS: about 76 GB needed at C:/models, 10 GB free; free some space or choose data_dir on a bigger drive (e.g. D:\\Nostroma-data)',
    },
  };
  const m = await openModels(nativeState(), plan, 'es');
  try {
    await m.click('Download');
    assert.equal(w.document.querySelector('.error')?.textContent,
      'No hay suficiente espacio libre en disco para IQ2_XS: se necesitan unos 76 GB en C:/models y hay 10 GB libres; libera espacio o elige otra carpeta de datos en una unidad más grande (por ejemplo, D:\\Nostroma-data)');
    assert.equal(globalThis.__actions.length, 0, 'a short disk still starts nothing');
  } finally { await m.close(); }
});

test('the onboarding short-disk message uses the same Spanish text', () => {
  const setup = read('src/components/GuidedSetup.tsx');
  assert.match(setup, /<OnboardingError message=\{tr\(planDiskShortText\(plan\.plan, currentLanguage\(\)\)\)\} onFolder=\{changeDownloadFolder\}\/>/, 'the onboarding download step translates the short-disk plan message');
});

test('the Spanish page translates a kept-model refusal and still starts nothing', async () => {
  const plan = {
    plan: { disk_short: null },
    eviction: {
      refusal: 'Qwen iq2_xs is set to stay in memory, so preparing files did not stop it. Unload it in Models, or set “Unload after idle seconds” above zero, then try again.',
      labels: ['Qwen iq2_xs'],
    },
  };
  const m = await openModels(nativeState(), plan, 'es');
  try {
    await m.click('Download');
    assert.equal(w.document.querySelector('.error')?.textContent,
      'Qwen iq2_xs está configurado para permanecer en la memoria, así que preparar los archivos no lo detuvo. Descárgalo de la memoria en Modelos, o pon «Segundos de inactividad antes de liberar el modelo» por encima de cero y vuelve a intentarlo.');
    assert.equal(globalThis.__actions.length, 0, 'a refusal still does not install');
  } finally { await m.close(); }
});

test('the Spanish job texts match the host for stops, summaries and install refusals', () => {
  const stopping = { phase: 'stopping', costs: [{ label: 'Qwen4 35B A3B', gb: 27.72, seconds: 120, why: 'memory' }] };
  assert.equal(evictionStopText(stopping, 'es'),
    'Deteniendo Qwen4 35B A3B para hacer sitio y liberando 27.7 GB de memoria. Volver a cargarlo tarda unos 2 minutos.');
  assert.equal(evictionStopText({ phase: 'stopped', costs: [
    { label: 'Qwen iq2_xs', gb: 3, seconds: 30, why: 'again' },
    { label: 'Qwen iq3_s', gb: null, seconds: null, why: 'files' },
  ] }, 'es'),
    'Se detuvo Qwen iq2_xs para sustituir su motor y se liberaron 3.0 GB de memoria. Volver a cargarlo tarda unos 30 segundos. Se detuvo Qwen iq3_s para reemplazar un archivo que tiene abierto y se liberó su memoria. Se vuelve a cargar cuando lo inicies.');
  assert.equal(evictionStopText(stopping, 'en'), '', 'other languages keep the host stop sentence');
  assert.equal(evictionStopText({ phase: 'stopping', costs: [] }, 'es'), '', 'no structured costs keeps the host summary');

  const running = { state: 'running', summary: 'Stopping Qwen4 35B A3B to make room and freeing 27.7 GB of memory. It takes about 2 minutes to load it again.', eviction: stopping };
  assert.equal(jobSummaryText(running, 'es'),
    'Deteniendo Qwen4 35B A3B para hacer sitio y liberando 27.7 GB de memoria. Volver a cargarlo tarda unos 2 minutos.');
  assert.equal(jobSummaryText(running, 'en'), running.summary, 'other languages keep the host summary');

  const stopped = 'Stopped Qwen4 35B A3B to make room and freed 27.7 GB of memory. It takes about 2 minutes to load it again.';
  const done = { state: 'done', summary: `${stopped} Model preparation complete. Load it from Models.`,
    summaryParts: [stopped, 'Model preparation complete. Load it from Models.'],
    eviction: { phase: 'stopped', costs: stopping.costs }, summaryEvictionPart: 0 };
  assert.deepEqual(jobSummaryPartsText(done, 'es'), [
    'Se detuvo Qwen4 35B A3B para hacer sitio y se liberaron 27.7 GB de memoria. Volver a cargarlo tarda unos 2 minutos.',
    'Model preparation complete. Load it from Models.',
  ], 'only the stop part is rebuilt for the Spanish summary');
  assert.equal(jobSummaryWith(done, 'es', text => text === 'Model preparation complete. Load it from Models.' ? 'Preparación del modelo completa. Cárgalo desde Modelos.' : text),
    'Se detuvo Qwen4 35B A3B para hacer sitio y se liberaron 27.7 GB de memoria. Volver a cargarlo tarda unos 2 minutos. Preparación del modelo completa. Cárgalo desde Modelos.',
    'the finished summary translates each part and joins them again');
  assert.deepEqual(jobSummaryPartsText(done, 'en'), done.summaryParts, 'other languages keep the host parts');

  const kept = 'Qwen iq2_xs is set to stay in memory, so preparing files did not stop it. Unload it in Models, or set “Unload after idle seconds” above zero, then try again.';
  const keptJob = { state: 'error', error: kept, errorInfo: { kind: 'kept-refusal', labels: ['Qwen iq2_xs'] } };
  assert.equal(jobErrorSentence(keptJob, 'es'),
    'Qwen iq2_xs está configurado para permanecer en la memoria, así que preparar los archivos no lo detuvo. Descárgalo de la memoria en Modelos, o pon «Segundos de inactividad antes de liberar el modelo» por encima de cero y vuelve a intentarlo.');
  assert.equal(jobErrorSentence(keptJob, 'en'), kept, 'other languages keep the host refusal');
  const diskJob = { state: 'error', error: 'English disk message', errorInfo: { kind: 'disk-short', plan: { model: 'IQ2_XS', data_folder: 'C:/models', disk_needed_gb: 76, disk_free_gb: 10, disk_short: 'English disk message' } } };
  assert.equal(jobErrorSentence(diskJob, 'es'),
    'No hay suficiente espacio libre en disco para IQ2_XS: se necesitan unos 76 GB en C:/models y hay 10 GB libres; libera espacio o elige otra carpeta de datos en una unidad más grande (por ejemplo, D:\\Nostroma-data)');
  assert.equal(jobErrorSentence({ state: 'error', error: 'Call failed' }, 'es'), 'Call failed', 'a job without structured refusal keeps the host error');
});

test('the Spanish load summaries translate ready, already ready, second tries and the request-slot notes', () => {
  const done = (info, extra = {}) => ({ state: 'done', summary: 'host summary', loadInfo: { kind: 'load', ...info }, ...extra });
  const es = job => jobSummaryWith(job, 'es', text => text);
  assert.equal(es(done({ status: 'ready', label: 'Qwen iq3_s' })), 'Qwen iq3_s está listo.');
  assert.equal(es(done({ status: 'already-ready', label: 'Qwen iq3_s' })), 'Qwen iq3_s ya está listo.');
  assert.equal(es(done({ status: 'ready', label: 'Qwen iq3_s', parallel: { kind: 'slots', slots: 2 } })),
    'Qwen iq3_s está listo. Tu tarjeta gráfica tiene sitio para 2 solicitudes a la vez con este tamaño de contexto, así que Nostroma lo configuró así. Un contexto más pequeño deja sitio para más.');
  assert.equal(es(done({ status: 'ready', label: 'Qwen iq3_s', parallel: { kind: 'one' } })),
    'Qwen iq3_s está listo. Nostroma configuró este modelo para una solicitud a la vez: tu tarjeta gráfica se usa mejor así, porque más solicitudes a la vez harían más lentas todas las respuestas. Los agentes de ayuda y un segundo chat esperan su turno. Un contexto más pequeño deja sitio para más solicitudes a la vez.');
  assert.equal(es(done({ status: 'ready', label: 'Qwen iq3_s', parallel: { kind: 'dflash2' } })),
    'Qwen iq3_s está listo. DFlash2 responde una solicitud a la vez, así que Nostroma configuró este modelo para una solicitud a la vez.');
  assert.equal(es(done({ status: 'ready', label: 'Qwen iq3_s', pictures: 'No internet connection: the model is loaded without picture reading. Load it again when you are online.' })),
    'Qwen iq3_s está listo. Sin conexión a internet: el modelo se carga sin lectura de imágenes. Vuelva a cargarlo cuando tenga conexión.');

  const retry = (info, label = 'Qwen iq3_s') => es(done({ status: 'ready', label, retry: info }));
  assert.equal(retry({ kind: 'expert-cache', reserve: { next: 1065, was: 2048 }, context: { next: 65536, was: 131072 } }),
    'Qwen iq3_s está listo, tras un segundo intento: Esta tarjeta gráfica no tenía sitio para la caché de expertos del modelo, así que Nostroma volvió a iniciar con 1065 MiB de memoria de la tarjeta gráfica reservados para otros programas (antes 2048) y un contexto de conversación más corto (65536 tokens, antes 131072). No se guarda nada; cámbialo en los ajustes del modelo si lo quieres de forma permanente.');
  assert.equal(retry({ kind: 'pinned-memory', gib: 26 }),
    'Qwen iq3_s está listo, tras un segundo intento: Windows no permitió bloquear tanta memoria como pedía el modelo, así que Nostroma volvió a iniciar y bloquea 26 GB del modelo en lugar de todo. Las respuestas pueden empezar algo más lentas.');
  assert.equal(retry({ kind: 'resident-budget', ranOut: true, next: 38 }),
    'Qwen iq3_s está listo, tras un segundo intento: El primer inicio se quedó sin memoria, así que Nostroma volvió a iniciar y guarda menos parte del modelo en la RAM (38 GB); más parte se lee del SSD, que es más lento.');
  assert.equal(retry({ kind: 'low-memory', ranOut: false, budget: 27 }),
    'Qwen iq3_s está listo, tras un segundo intento: El primer inicio no terminó, así que Nostroma volvió a iniciar en modo de poca memoria: 27 GB del modelo permanecen en la RAM y el resto se lee del SSD. Es más lento, pero debería cargarse.');
  assert.equal(retry({ kind: 'parallel-fallback' }),
    'Qwen iq3_s está listo, tras un segundo intento: El modelo no pudo arrancar con varias solicitudes a la vez en este equipo, así que Nostroma lo cargó para una solicitud a la vez. Todo sigue funcionando; los agentes de ayuda y un segundo chat esperan su turno.');

  const stopping = { label: 'Qwen4 35B A3B', gb: 27.72, seconds: 120, why: 'memory' };
  const stopped = 'Stopped Qwen4 35B A3B to make room and freed 27.7 GB of memory. It takes about 2 minutes to load it again.';
  const withStop = done({ status: 'ready', label: 'Qwen iq3_s' }, {
    summary: `${stopped} Qwen iq3_s is ready.`, summaryParts: [stopped, 'Qwen iq3_s is ready.'],
    eviction: { phase: 'stopped', costs: [stopping] }, summaryEvictionPart: 0,
  });
  assert.equal(es(withStop),
    'Se detuvo Qwen4 35B A3B para hacer sitio y se liberaron 27.7 GB de memoria. Volver a cargarlo tarda unos 2 minutos. Qwen iq3_s está listo.');

  const english = { state: 'done', summary: 'Qwen iq3_s is ready.', summaryParts: ['Qwen iq3_s is ready.'], loadInfo: { kind: 'load', status: 'ready', label: 'Qwen iq3_s' } };
  assert.equal(jobSummaryWith(english, 'en', text => text), 'Qwen iq3_s is ready.', 'English keeps the host sentence');
});

test('load summaries from an older host without structured data still read in Spanish', () => {
  const es = summary => jobSummaryWith({ state: 'done', summary }, 'es', text => text);
  assert.equal(es('Qwen iq3_s is ready.'), 'Qwen iq3_s está listo.');
  assert.equal(es('Qwen iq3_s is already ready.'), 'Qwen iq3_s ya está listo.');
  assert.equal(es('Qwen iq3_s is ready, after a second try: The model could not start with several requests at once on this PC, so Nostroma loaded it for one request at a time. Everything still works; helper agents and a second chat wait their turn.'),
    'Qwen iq3_s está listo, tras un segundo intento: El modelo no pudo arrancar con varias solicitudes a la vez en este equipo, así que Nostroma lo cargó para una solicitud a la vez. Todo sigue funcionando; los agentes de ayuda y un segundo chat esperan su turno.');
  assert.equal(es('Qwen iq3_s is ready. Your graphics card has room for 2 requests at once with this context size, so Nostroma set that. A smaller context size leaves room for more.'),
    'Qwen iq3_s está listo. Tu tarjeta gráfica tiene sitio para 2 solicitudes a la vez con este tamaño de contexto, así que Nostroma lo configuró así. Un contexto más pequeño deja sitio para más.');
  assert.equal(jobSummaryText({ state: 'running', summary: 'Windows would not lock as much memory as the model asked for, so Nostroma started again and locks 26 GB of the model instead of all of it. Replies may start a little slower.' }, 'es'),
    'Windows no permitió bloquear tanta memoria como pedía el modelo, así que Nostroma volvió a iniciar y bloquea 26 GB del modelo en lugar de todo. Las respuestas pueden empezar algo más lentas.');
  assert.equal(es('A different job finished.'), 'A different job finished.', 'an unknown sentence keeps the host words');
});

test('the Spanish progress card shows the second-try note while the load retries', async () => {
  const job = loadJob('job-retry', { state: 'running', summary: 'The model could not start with several requests at once on this PC, so Nostroma loaded it for one request at a time. Everything still works; helper agents and a second chat wait their turn.',
    progress: {}, loadInfo: { kind: 'load', status: 'retrying', label: 'Qwen iq3_s', retry: { kind: 'parallel-fallback' } } });
  const m = await openModels(nativeState({ jobs: [job] }), { plan: { disk_short: null } }, 'es');
  try {
    assert.equal(w.document.querySelector('.native-progress__step')?.textContent,
      'El modelo no pudo arrancar con varias solicitudes a la vez en este equipo, así que Nostroma lo cargó para una solicitud a la vez. Todo sigue funcionando; los agentes de ayuda y un segundo chat esperan su turno.');
  } finally { await m.close(); }
});

test('the Spanish page translates a job refusal at install start and shows no behaviour change', async () => {
  const error = 'Qwen iq2_xs is set to stay in memory, so preparing files did not stop it. Unload it in Models, or set “Unload after idle seconds” above zero, then try again.';
  const job = installJob('job-refused', { state: 'error', error, errorInfo: { kind: 'kept-refusal', labels: ['Qwen iq2_xs'] } });
  const m = await openModels(nativeState({ installed: { models: [downloaded()], data_folder: 'C:/models' }, jobs: [job] }), { plan: { disk_short: null } }, 'es');
  try {
    assert.equal(w.document.querySelector('[data-load-error] .error')?.textContent,
      'Qwen iq2_xs está configurado para permanecer en la memoria, así que preparar los archivos no lo detuvo. Descárgalo de la memoria en Modelos, o pon «Segundos de inactividad antes de liberar el modelo» por encima de cero y vuelve a intentarlo.');
    assert.equal(globalThis.__actions.length, 0, 'showing the refusal starts nothing');
    await m.redraw(nativeState({ installed: { models: [downloaded()], data_folder: 'C:/models' },
      jobs: [installJob('job-disk', { state: 'error', error: 'English disk message',
        errorInfo: { kind: 'disk-short', plan: { model: 'IQ2_XS', data_folder: 'C:/models', disk_needed_gb: 76, disk_free_gb: 10, disk_short: 'English disk message' } } })] }));
    assert.equal(w.document.querySelector('[data-load-error] .error')?.textContent,
      'No hay suficiente espacio libre en disco para IQ2_XS: se necesitan unos 76 GB en C:/models y hay 10 GB libres; libera espacio o elige otra carpeta de datos en una unidad más grande (por ejemplo, D:\\Nostroma-data)');
    assert.equal(globalThis.__actions.length, 0, 'the short-disk refusal starts nothing either');
  } finally { await m.close(); }
});

test('the Spanish progress card shows the stop sentence while models stop', async () => {
  const stopping = { phase: 'stopping', costs: [{ label: 'Qwen4 35B A3B', gb: 27.72, seconds: 120, why: 'memory' }] };
  const job = loadJob('job-stop', { state: 'running',
    summary: 'Stopping Qwen4 35B A3B to make room and freeing 27.7 GB of memory. It takes about 2 minutes to load it again.',
    eviction: stopping, progress: {} });
  const m = await openModels(nativeState({ jobs: [job] }), { plan: { disk_short: null } }, 'es');
  try {
    assert.equal(w.document.querySelector('.native-progress__step')?.textContent,
      'Deteniendo Qwen4 35B A3B para hacer sitio y liberando 27.7 GB de memoria. Volver a cargarlo tarda unos 2 minutos.');
  } finally { await m.close(); }
});

test('the job alerts and done summaries use the translated job text', () => {
  const setup = read('src/components/GuidedSetup.tsx');
  assert.match(setup, /message=\{installJob\?\.error \? jobErrorSentence\(installJob, currentLanguage\(\)\) : 'Download stopped\. Ready when you are\.'\}/,
    'the onboarding install error reads the structured refusal in Spanish');
  const local = read('src/components/NativeLocalModel.tsx');
  assert.match(local, /<ErrorNotice message=\{jobErrorSentence\(job, currentLanguage\(\)\)\} detail=\{job\.details\}\/>/, 'the local model error reads the structured refusal');
  assert.match(local, /jobSummaryWith\(job, currentLanguage\(\), tr\)/, 'the local model done summary translates the stop sentence');
  const models = read('src/components/NativeModels.tsx');
  assert.match(models, /<ErrorNotice message=\{jobErrorSentence\(job, currentLanguage\(\)\)\}/, 'the Models alert reads the structured refusal');
  const diagnostics = read('src/lib/native-job-diagnostics.ts');
  assert.match(diagnostics, /: jobErrorSentence\(job, currentLanguage\(\)\);/, 'the Diagnostics alert reads the structured refusal');
});

test('a plan that needs confirmation scrolls its note into view', async () => {
  const m = await openModels(nativeState({ installed: { models: [partialDownload()], data_folder: 'C:/models' } }), warningPlan);
  try {
    await downloadFromManage(m);
    await new Promise(done => setTimeout(done, 20));
    const note = w.document.querySelector('.native-plan-note');
    assert.ok(note, 'the plan note is on the page');
    assert.ok(scrolled.some(s => s.element === note && s.options.block === 'start'), 'the plan note is brought into view');
  } finally { await m.close(); }
});

test('a running download scrolls the progress card with Stop into view', async () => {
  const m = await openModels(nativeState({ jobs: [installJob('job-1', { state: 'running', summary: 'Downloading your model…' })] }));
  try {
    await new Promise(done => setTimeout(done, 20));
    const card = w.document.querySelector('.native-progress');
    assert.ok(card, 'the progress card is on the page');
    assert.ok(card.textContent.includes('Stop'), 'the card shows the Stop button');
    assert.ok(scrolled.some(s => s.element === card && s.options.block === 'start'), 'the progress card is brought into view when the job starts');
  } finally { await m.close(); }
});

test('Manage models lists incomplete downloads and deletes one through the host operation', async () => {
  const folder = 'C:/models/qwen36-UD-Q4_K_XL';
  const m = await openModels(nativeState({ installed: { models: [], data_folder: 'C:/models', downloads: [{ folder, name: 'qwen36-UD-Q4_K_XL', sizeGb: 2.3, downloading: true }] } }));
  try {
    await m.click('Manage models');
    const manage = w.document.querySelector('.native-manage');
    assert.ok(manage, 'Manage models is open');
    assert.ok(manage.textContent.includes('Incomplete downloads'), 'the incomplete downloads section is shown');
    assert.ok(manage.textContent.includes('qwen36-UD-Q4_K_XL'), 'the stopped download folder is named');
    const rowDelete = [...manage.querySelectorAll('.native-manage-actions button')].find(b => b.textContent.trim() === 'Delete');
    assert.ok(rowDelete, 'the incomplete download can be deleted from the app');
    await flush(async () => { rowDelete.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); });
    await m.settle();
    let dialog = w.document.querySelector('[role="dialog"]');
    assert.ok(dialog && dialog.textContent.includes('Delete incomplete download?'), 'a confirmation dialog asks before deleting');
    assert.ok(dialog.textContent.includes('qwen36-UD-Q4_K_XL'));
    assert.ok(dialog.textContent.includes('2.3 GB'));
    const confirm = [...dialog.querySelectorAll('.dialog-actions button')].find(b => b.textContent.trim() === 'Delete');
    assert.ok(confirm, 'the confirmation dialog has a Delete button');
    globalThis.__completeAction = true;
    await flush(async () => {
      confirm.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
      await new Promise(done => setTimeout(done, 600));
    });
    const remove = globalThis.__actions.find(a => a.body?.kind === 'remove-download');
    assert.ok(remove, 'the dialog starts the remove-download operation');
    assert.deepEqual(remove.body.args, { folder });
    assert.ok(!globalThis.__actions.some(a => a.body?.kind === 'remove'), 'no installed model is touched');
  } finally { await m.close(); }
});

test('Manage models shows an incomplete model as Not downloaded, never Downloaded', async () => {
  const partial = downloaded({ ready: false, diskGb: 1.2 });
  const m = await openModels(nativeState({ installed: { models: [partial], data_folder: 'C:/models' } }));
  try {
    await m.click('Manage models');
    const manage = w.document.querySelector('.native-manage');
    assert.ok(manage, 'Manage models is open');
    const pills = [...manage.querySelectorAll('.native-manage-row .ns-pill')].map(p => p.textContent.trim());
    assert.deepEqual(pills, ['Not downloaded'], 'a model whose files are incomplete is not called Downloaded');
  } finally { await m.close(); }
});

test('an incomplete download is shown as Not downloaded when no download is active', async () => {
  const folder = 'C:/models/qwen36-UD-Q4_K_XL';
  const downloads = [{ folder, name: 'qwen36-UD-Q4_K_XL', sizeGb: 2, downloading: true }];
  const m = await openModels(nativeState({ installed: { models: [], data_folder: 'C:/models', downloads } }));
  try {
    await m.click('Manage models');
    const pills = () => [...w.document.querySelectorAll('.native-manage-row .ns-pill')].map(p => p.textContent.trim());
    assert.deepEqual(pills(), ['Not downloaded'], 'a stopped download with a .part file is not called Downloading');
    await m.redraw(nativeState({ installed: { models: [], data_folder: 'C:/models', downloads }, jobs: [installJob('job-1', { state: 'running', summary: 'Downloading' })] }));
    assert.deepEqual(pills(), ['Downloading'], 'an active install shows Downloading');
    await m.redraw(nativeState({ installed: { models: [], data_folder: 'C:/models', downloads }, jobs: [loadJob('job-2', { state: 'running' })] }));
    assert.deepEqual(pills(), ['Not downloaded'], 'a running load is not a download');
  } finally { await m.close(); }
});

test('the version menu keeps long labels on one line and the row tooltip closes when it opens', () => {
  const menu = read('src/components/FloatingMenu.tsx'), models = read('src/components/NativeModels.tsx');
  const table = read('src/components/VersionTable.tsx'), css = read('src/styles/app.css');
  assert.match(models, /<FloatingMenu[^>]*width=\{268\}[^>]*menuClassName="native-version-menu"/, 'the version menu is wide enough for its longest label');
  assert.match(menu, /menuClassName ? .* : 'menu'/, 'the menu panel accepts its own class');
  assert.match(css, /\.menu__item \{[^}]*white-space: nowrap;/, 'a menu item never wraps onto the next item');
  assert.match(table, /onContextMenu=\{e => \{ if \(!onContextMenu\) return; e\.preventDefault\(\); setTip\(null\);/, 'right-click closes the row tooltip before the menu opens');
});

test('the guide uses the same words as the button in all nine languages', () => {
  const variants = ['', '.es', '.de', '.fr', '.pt', '.ru', '.ja', '.ko', '.zh'];
  const codes = ['en', 'es', 'de', 'fr', 'pt', 'ru', 'ja', 'ko', 'zh'];
  for (let i = 0; i < variants.length; i++) {
    const guide = read(variants[i] ? `src/components/AppGuide${variants[i]}.ts` : 'src/components/AppGuide.tsx');
    const locale = JSON.parse(read(`src/locales/${codes[i]}.json`));
    const start = variants[i] ? guide.search(/'?Download'?: \{/) : guide.indexOf("name: 'Download'");
    const rest = guide.slice(start);
    const end = variants[i] ? rest.search(/'?Load'?: \{/) : rest.indexOf("name: 'Load'");
    const section = rest.slice(0, end);
    assert.ok(start >= 0 && end > 0 && section.includes(locale.s0947), `${codes[i]} guide names the Load model button with its exact label`);
  }
});
