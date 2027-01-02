// Settings → Models: the local models and the API providers live in one
// Settings panel (This computer / API providers), the old Models route is
// retired into it, and the shortcuts open that panel instead of a dead page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const read = (path) => readFile(path, 'utf8');

test('Settings → Models has two tabs and mounts the native local screens and the API providers', async () => {
  const settings = await read('src/screens/Settings.tsx');
  assert.match(settings, /function SettingsModelsPanel\(\)/);
  assert.match(settings, /tr\("This computer"\)/);
  assert.match(settings, /tr\("API providers"\)/);
  assert.match(settings, /setModelsSettingsTab\('computer'\)/);
  assert.match(settings, /setModelsSettingsTab\('api'\)/);
  assert.match(settings, /<NativeModels onOtherModels=\{\(\) => setModelsSettingsTab\('local'\)\}/);
  assert.match(settings, /<NativeLocalModel\/>/);
  assert.match(settings, /<SettingsModels\/>/);
  assert.match(settings, /aria-label=\{tr\(panel\.name\)\}/, 'the index labels the panel Models');
  assert.doesNotMatch(settings, /Models provider/, 'the old index label is gone');
});

test('the native local screen is embedded without its own page header and its API link opens the API tab', async () => {
  const models = await read('src/components/NativeModels.tsx');
  const local = await read('src/components/NativeLocalModel.tsx');
  assert.doesNotMatch(models, /from '\.\/layout'/, 'NativeModels no longer renders its own Screen');
  assert.doesNotMatch(models, /<Screen /);
  assert.match(models, /native-model-toolbar/);
  assert.match(models, /setModelsSettingsTab\('api'\)/, 'the API providers card switches to the API tab');
  assert.doesNotMatch(models, /go\('settings'\)/, 'the embedded screen switches Settings sections without navigating');
  assert.match(models, /setSettingsSection\('Storage'\)/);
  assert.match(models, /setSettingsSection\('About'\)/);

  assert.doesNotMatch(local, /from '\.\/layout'/, 'NativeLocalModel no longer renders its own Screen');
  assert.doesNotMatch(local, /<Screen /);
  assert.doesNotMatch(local, /onBack/, 'the Settings panel supplies the way back');
  assert.match(local, /Settings → Models → API providers → Add API provider → Custom model API/);
});

test('the API providers panel keeps its connections and drops the old Models provider heading', async () => {
  const providers = await read('src/components/SettingsModels.tsx');
  assert.doesNotMatch(providers, /tr\("Models provider"\)/);
  assert.match(providers, /tr\("Connect an API provider or a model server on another computer\."\)/);
  assert.match(providers, /tr\("Add API provider"\)/);
  assert.match(providers, /saveModelConnection/);
  assert.match(providers, /removeModelConnection/);
});

test('the chat model picker sends both ways to Settings → Models and no longer navigates to the old page', async () => {
  const picker = await read('src/components/ChatModelPicker.tsx');
  assert.doesNotMatch(picker, /go\('models'\)/);
  assert.equal((picker.match(/openModelsSettings\('computer'\)/g) ?? []).length, 2, 'Manage models and a downloaded file open This computer');
  assert.equal((picker.match(/openModelsSettings\('api'\)/g) ?? []).length, 1, 'Manage API models opens API providers');
  assert.match(picker, /Downloaded, not loaded\. Open Settings → Models to load it\./);
});

test('the sidebar keeps the chip as a quick selector and no longer has a Models destination', async () => {
  const sidebar = await read('src/app/Sidebar.tsx');
  assert.doesNotMatch(sidebar, /NavLink route="models"/);
  assert.doesNotMatch(sidebar, /go\('models'\)/);
  assert.match(sidebar, /aria-haspopup="menu" aria-expanded=\{modelMenuOpen\}/);
  assert.match(sidebar, /<FloatingMenu anchor=\{modelChipRef\.current\} title=\{tr\("Chat model"\)\}/);
  assert.match(sidebar, /chooseNative/);
  assert.match(sidebar, /selectRemoteModel\(\{ connectionId: c\.id, modelId: m\.id \}\)/);
  assert.match(sidebar, /openModelsSettings\('computer'\)/);
  assert.match(sidebar, /openModelsSettings\('api'\)/);
});

test('the guide and its nine language files describe Settings → Models, the quick chip and no Models destination', async () => {
  const guide = await read('src/components/AppGuide.tsx');
  assert.match(guide, /Click this row to open a quick selector/);
  assert.match(guide, /Monitor, Workbench, History, Settings, the current profile and Quit sit at the foot of the sidebar/);
  assert.match(guide, /name: 'Models', text: 'Local models on this computer and API providers live here, in two tabs: This computer/);
  assert.match(guide, /Providers you added under Settings → Models → API providers appear here/);
  assert.match(guide, /With nothing loaded it offers Choose a model, which opens Settings → Models\./);
  assert.doesNotMatch(guide, /Models provider/);
  for (const language of ['de', 'es', 'fr', 'ja', 'ko', 'pt', 'ru', 'zh']) {
    const translation = await read(`src/components/AppGuide.${language}.ts`);
    assert.ok(translation.includes('Models'), `${language}: the Models settings row is present`);
    assert.ok(!translation.includes("'Models provider':") && !translation.includes('"Models provider":'), `${language}: the old Models provider row is gone`);
  }
});

test('the Models and Model settings shortcuts open Settings → Models, and /model and /tune are still listed', async () => {
  const stub = (name, contents) => ({ name, setup(builder) {
    builder.onResolve({ filter: /^\.\/(store|shortcut-bindings|recent-chats|app-tour)$/ }, args => ({ path: args.path, namespace: 'test-stub' }));
    builder.onLoad({ filter: /.*/, namespace: 'test-stub' }, args => ({ contents: contents[args.path], loader: 'js' }));
  } });
  const contents = {
    './store': `
      export const calls = (globalThis.__modelsSettingsCalls ??= {});
      export const go = (route, param) => { calls.go = [route, param]; };
      export const openModelsSettings = (tab, query) => { calls.openModels = [tab, query]; };
      export const openServerSettings = () => { calls.server = true; };
      export const pushToast = () => {};
      export const getState = () => ({ library: null, paletteOpen: false, shortcutsOpen: false, navOpen: false, focus: false, activeSession: null, sessions: [], theme: 'dark' });
      export const exportConversation = () => {}; export const newSession = () => ({ id: 's' });
      export const selectSession = () => {}; export const restartEngine = () => {};
      export const setFocus = () => {}; export const setNavOpen = () => {};
      export const setPalette = () => {}; export const setShortcuts = () => {};
      export const setTheme = () => {}; export const themeScheme = () => 'dark';
      export const toggleFocus = () => {}; export const toggleRail = () => {};
      export const unloadModel = () => {};
    `,
    './shortcut-bindings': `
      export const bindingFor = (id, key) => key ? { id, ...key } : null;
      export const bindingEqual = () => false;
      export const eventBinding = () => ({});
    `,
    './recent-chats': 'export const recentChats = () => [];',
    './app-tour': 'export const replayTour = () => {};',
  };
  const bundled = await build({
    stdin: { contents: "export * from './src/lib/commands.ts';", resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, write: false, platform: 'node', format: 'cjs', plugins: [stub('commands-stubs', contents)],
  });
  globalThis.matchMedia ??= () => ({ matches: false });
  globalThis.__modelsSettingsCalls = {};
  const module = { exports: {} };
  new Function('module', 'exports', 'require', bundled.outputFiles[0].text)(module, module.exports, () => ({}));
  const commands = module.exports.getCommands();
  const models = commands.find(command => command.id === 'go:models');
  assert.ok(models, 'the Models command exists');
  assert.equal(models.label, 'Models');
  assert.equal(models.key, '4');
  assert.equal(models.alt, true);
  assert.deepEqual(models.slash, ['model']);
  module.exports.runCommand(models);
  assert.deepEqual(globalThis.__modelsSettingsCalls.openModels, ['computer', undefined], 'Models opens This computer');

  const tuning = commands.find(command => command.id === 'go:tuning');
  assert.ok(tuning, 'the Model settings command exists');
  assert.equal(tuning.label, 'Model settings');
  assert.equal(tuning.key, '5');
  assert.equal(tuning.alt, true);
  assert.deepEqual(tuning.slash, ['tune']);
  module.exports.runCommand(tuning);
  assert.deepEqual(globalThis.__modelsSettingsCalls.openModels, ['computer', undefined], 'Model settings opens Settings → Models too');

  globalThis.window ??= { location: { hash: '#/chat' } };
  const aliases = module.exports.getSlashCommands().map(command => command.label);
  assert.ok(aliases.includes('/model'));
  assert.ok(aliases.includes('/tune'));
});
