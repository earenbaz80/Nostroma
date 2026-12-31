/**
 * Step 3 of the roadmap (opt-in automatic visual check): the Settings switch, the pure rules,
 * and one real capture through the fake browser tool server. The capture saves a PNG under the
 * app's data folder, never in the user's project, and a missing browser, missing tool server,
 * missing page, browser error or timeout comes back as `ran: false` with a plain reason.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createAgentTools } from '../server/agent/tools-settings.mjs';
import {
  capturePage, findLocalPage, isUiFile, visualBrowser, visualReady, visualTurnDir,
  VISUAL_CAPTURE_TIMEOUT_MS,
} from '../server/agent/own-visual.mjs';
import { BROWSER_MISSING_TEXT, browserToolServer } from '../server/agent/own-mcp.mjs';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';

const root = resolve(import.meta.dirname, '..');
const FAKE = fileURLToPath(new URL('./helpers/fake-browser-mcp.mjs', import.meta.url));
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const tempDir = (t, prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  return dir;
};

test('own visual: the switch is off by default, is saved, and the panel and guide name it', t => {
  const dir = tempDir(t, 'nostroma-visual-settings-');
  let saved = {};
  const tools = createAgentTools({ read: () => saved, write: value => { saved = value; }, dataDir: dir });
  assert.equal(tools.view().visualCheck, false, 'automatic visual check is off unless turned on');
  assert.equal(tools.profileView().visualCheck, false);
  tools.update({ visualCheck: true });
  assert.equal(saved.visualCheck, true);
  assert.equal(tools.view().visualCheck, true);
  assert.equal(tools.profileView().visualCheck, true);
  tools.update({ visualCheck: 'yes' });
  assert.equal(saved.visualCheck, true, 'only a real boolean changes the switch');
  tools.update({ visualCheck: false });
  assert.equal(tools.view().visualCheck, false);
  const panel = readFileSync(join(root, 'src', 'components', 'SettingsTools.tsx'), 'utf8');
  assert.match(panel, /visualCheck: boolean;/, 'the panel knows the switch');
  assert.match(panel, /<Collapse id="visual-check" title="Automatic visual check" summary=\{tr\(state\.visualCheck \? 'On' : 'Off'\)\}>/);
  assert.match(panel, /role="switch" aria-checked=\{state\.visualCheck\}[\s\S]*?save\(\{ visualCheck: !state\.visualCheck \}\)/);
  assert.match(panel, /Off unless you turn it on\. It needs Chrome or Edge on this computer\./);
  const guide = readFileSync(join(root, 'src', 'components', 'AppGuide.tsx'), 'utf8');
  assert.match(guide, /name: 'Automatic visual check'/);
});

test('own visual: UI files, the local page and the browser state give plain answers', t => {
  assert.equal(isUiFile('styles.css'), true);
  assert.equal(isUiFile('src/App.tsx'), true);
  assert.equal(isUiFile('index.html'), true);
  assert.equal(isUiFile('src/usage.js'), false);
  assert.equal(isUiFile('README.md'), false);
  assert.equal(isUiFile(''), false);

  const dir = tempDir(t, 'nostroma-visual-pure-');
  const workspace = join(dir, 'project');
  mkdirSync(workspace);
  assert.equal(findLocalPage(workspace), null);
  assert.equal(findLocalPage(null), null);
  const page = join(workspace, 'index.html');
  writeFileSync(page, '<h1>Hello</h1>');
  assert.equal(findLocalPage(workspace), page);

  assert.deepEqual(visualBrowser({}), { ok: false, missing: 'browser', reason: BROWSER_MISSING_TEXT.browser, server: null });
  const noComponent = visualBrowser({ browserPath: 'C:/fake/chrome.exe' });
  assert.equal(noComponent.ok, false);
  assert.equal(noComponent.missing, 'component');
  assert.equal(noComponent.reason, BROWSER_MISSING_TEXT.component);
  const ready = visualBrowser({ browserPath: 'C:/fake/chrome.exe', browserCli: FAKE });
  assert.equal(ready.ok, true);
  assert.equal(ready.server.name, 'browser');
  assert.ok(ready.server.args.includes('--headless'), 'automatic captures do not open a window');
  assert.ok(ready.server.args.includes('--allow-unrestricted-file-access'), 'the isolated capture server may open the local index.html');
  assert.equal(ready.server.args.includes('--output-dir'), false, 'no output folder unless a capture asks for one');
  const browserTool = browserToolServer({ browserEnabled: true, browserPath: 'C:/fake/chrome.exe', browserCli: FAKE });
  assert.equal(browserTool.args.includes('--allow-unrestricted-file-access'), false, 'the browser tool keeps the file:// restriction');
  assert.equal(browserTool.args.includes('--output-dir'), false);

  const missingPage = visualReady({ view: { browserPath: 'C:/fake/chrome.exe', browserCli: FAKE }, workspace: dir });
  assert.equal(missingPage.ok, false);
  assert.match(missingPage.reason, /No local index\.html/);
  const good = visualReady({ view: { browserPath: 'C:/fake/chrome.exe', browserCli: FAKE }, workspace });
  assert.equal(good.ok, true);
  assert.equal(good.page, page);
  assert.equal(VISUAL_CAPTURE_TIMEOUT_MS, 15000);
  assert.match(visualTurnDir(dir, 'chat/../x', 3), /[\\/]agent[\\/]own[\\/]visual[\\/]chat_\.\._x[\\/]turn-3$/);
});

test('own visual: captures before and after through the browser tool server, outside the project', async t => {
  const dataDir = tempDir(t, 'nostroma-visual-capture-');
  const workspace = join(dataDir, 'project');
  mkdirSync(workspace);
  const page = join(workspace, 'index.html');
  writeFileSync(page, '<style>.banner{color:#fff;background:#fff}</style><h1 class="banner">Hello</h1>');
  const logFile = join(dataDir, 'fake-browser-calls.jsonl');
  const previous = process.env.NOSTROMA_FAKE_BROWSER_LOG;
  process.env.NOSTROMA_FAKE_BROWSER_LOG = logFile;
  t.after(() => { if (previous === undefined) delete process.env.NOSTROMA_FAKE_BROWSER_LOG; else process.env.NOSTROMA_FAKE_BROWSER_LOG = previous; });

  // The browser tool switch is off; automatic visual check works from the installed browser alone.
  let saved = { visualCheck: true };
  const tools = createAgentTools({
    read: () => saved, write: value => { saved = value; }, dataDir,
    browser: () => ({ found: true, name: 'Google Chrome', path: 'C:/fake/chrome.exe', cli: FAKE }),
  });
  const view = tools.profileView();
  assert.equal(view.browserEnabled, false);
  assert.equal(view.visualCheck, true);

  const before = await capturePage({ workspace, view, dataDir, chatId: 'chat-1', turnNumber: 2, name: 'before' });
  assert.equal(before.ran, true, before.reason ?? '');
  assert.equal(before.side, 'before');
  assert.equal(before.page, page);
  assert.equal(before.file, join(visualTurnDir(dataDir, 'chat-1', 2), 'before.png'));
  assert.ok(existsSync(before.file));
  assert.ok(readFileSync(before.file).subarray(0, 8).equals(PNG_MAGIC), 'the capture is a PNG');
  assert.ok(before.bytes >= 8);
  assert.ok(before.durationMs >= 0);

  const after = await capturePage({ workspace, view, dataDir, chatId: 'chat-1', turnNumber: 2, name: 'after' });
  assert.equal(after.ran, true, after.reason ?? '');
  assert.equal(after.side, 'after');
  assert.equal(after.file, join(visualTurnDir(dataDir, 'chat-1', 2), 'after.png'));
  assert.ok(existsSync(after.file));

  const calls = readFileSync(logFile, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
  const start = calls.find(entry => entry.event === 'start');
  assert.equal(start.headless, true);
  assert.equal(start.args[start.args.indexOf('--output-dir') + 1], visualTurnDir(dataDir, 'chat-1', 2), 'Playwright writes its own files into the turn folder, not the project');
  const navigations = calls.filter(entry => entry.event === 'call' && entry.name === 'browser_navigate');
  assert.equal(navigations.length, 2);
  assert.equal(navigations[0].args.url, pathToFileURL(page).href);
  const shots = calls.filter(entry => entry.event === 'call' && entry.name === 'browser_take_screenshot');
  assert.equal(shots.length, 2);
  assert.deepEqual(shots[0].args, { type: 'png' });
  // Nothing was written into the user's project folder.
  assert.deepEqual(readFileSync(join(workspace, 'index.html'), 'utf8'), '<style>.banner{color:#fff;background:#fff}</style><h1 class="banner">Hello</h1>');
  assert.equal(existsSync(join(workspace, 'before.png')), false);
  assert.equal(existsSync(join(workspace, 'after.png')), false);
});

const visualFrames = frames => {
  const cards = new Map();
  for (const frame of frames) {
    if (frame?.type === 'agent-tool' && frame.tool?.id) cards.set(frame.tool.id, frame.tool);
  }
  return { cards: [...cards.values()], notices: frames.filter(frame => frame?.type === 'notice') };
};

test('own visual: a turn with the switch on takes the before picture before the edit and the after picture when it closes', async t => {
  const root = tempDir(t, 'nostroma-visual-turn-');
  const workspace = join(root, 'project');
  const dataDir = join(root, 'data');
  mkdirSync(workspace);
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(workspace, 'index.html'), '<style>.banner{color:#1f2937;background:#f5f5f5}</style><h1 class="banner">Hello</h1>');
  writeFileSync(join(workspace, 'styles.css'), '.banner {\n  background-color: #f5f5f5;\n  color: #ffffff;\n  padding: 24px;\n}\n');
  const logFile = join(root, 'fake-browser-calls.jsonl');
  const previous = process.env.NOSTROMA_FAKE_BROWSER_LOG;
  process.env.NOSTROMA_FAKE_BROWSER_LOG = logFile;
  t.after(() => { if (previous === undefined) delete process.env.NOSTROMA_FAKE_BROWSER_LOG; else process.env.NOSTROMA_FAKE_BROWSER_LOG = previous; });
  let saved = { visualCheck: true };
  const tools = createAgentTools({
    read: () => saved, write: value => { saved = value; }, dataDir,
    browser: () => ({ found: true, name: 'Google Chrome', path: 'C:/fake/chrome.exe', cli: FAKE }),
  });
  const local = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
  let requests = 0;
  let navigationsBeforeEdit = 0;
  let navigationsAtFinalRequest = null;
  const readLog = () => {
    if (!existsSync(logFile)) return [];
    return readFileSync(logFile, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => local, connections: () => [], tools: () => tools.profileView(), canAsk: false,
    stream: async () => {
      requests += 1;
      const usage = { prompt_tokens: 1000, completion_tokens: 10, total_tokens: 1010 };
      const base = { reasoning: '', incompleteToolCalls: 0, repairedToolCalls: 0, invalidToolCalls: 0, usage };
      if (requests === 1) {
        return { ...base, content: '', finishReason: 'tool_calls', toolCalls: [{ id: 'call-read', name: 'read', arguments: JSON.stringify({ file_path: 'styles.css' }) }] };
      }
      if (requests === 2) {
        navigationsBeforeEdit = readLog().filter(entry => entry.event === 'call' && entry.name === 'browser_navigate').length;
        return { ...base, content: '', finishReason: 'tool_calls', toolCalls: [{ id: 'call-edit', name: 'edit', arguments: JSON.stringify({ file_path: 'styles.css', old_string: 'color: #ffffff;', new_string: 'color: #1f2937;' }) }] };
      }
      navigationsAtFinalRequest = readLog().filter(entry => entry.event === 'call' && entry.name === 'browser_navigate').length;
      return { ...base, content: 'Fixed the banner contrast.', finishReason: 'stop', toolCalls: [] };
    },
  });
  t.after(async () => { await runtime.close().catch(() => {}); });
  const frames = [];
  await runtime.runTurn({ chatId: 'visual-chat', message: 'Fix the banner contrast.', workspacePath: workspace, history: [], mode: 'bypass', canAsk: false, thinking: 'Off', onFrame: frame => frames.push(frame) });
  assert.equal(navigationsBeforeEdit, 0, 'the read before the edit takes no picture');
  assert.equal(navigationsAtFinalRequest, 1, 'the before picture is taken during the first UI edit, before the turn closes');
  const calls = readLog();
  const navigations = calls.filter(entry => entry.event === 'call' && entry.name === 'browser_navigate');
  assert.equal(navigations.length, 2, 'one before picture and one after picture');
  assert.equal(navigations[0].args.url, pathToFileURL(join(workspace, 'index.html')).href);
  const { cards, notices } = visualFrames(frames);
  const pictures = cards.filter(card => card.visual === true);
  assert.deepEqual(pictures.map(card => card.visualSide), ['before', 'after']);
  for (const card of pictures) {
    assert.equal(card.name, 'visual');
    assert.equal(card.state, 'done');
    assert.equal(card.visualRan, true);
    assert.ok(card.visualFile && existsSync(card.visualFile));
  }
  assert.equal(pictures[0].visualFile, join(visualTurnDir(dataDir, 'visual-chat', 1), 'before.png'));
  assert.equal(pictures[1].visualFile, join(visualTurnDir(dataDir, 'visual-chat', 1), 'after.png'));
  assert.match(readFileSync(join(workspace, 'styles.css'), 'utf8'), /color: #1f2937;/);
  assert.deepEqual(readFileSync(join(workspace, 'styles.css'), 'utf8').includes('#ffffff'), false);
  const notice = notices.find(frame => frame.code === 'own-visual-capture');
  assert.ok(notice, 'the turn tells the person about the pictures');
  assert.match(notice.message, /before and after pictures/);
  assert.equal(existsSync(join(workspace, 'before.png')), false, 'pictures stay outside the project');
});

test('own visual: with the switch off the turn takes no pictures and sends no notice', async t => {
  const root = tempDir(t, 'nostroma-visual-off-');
  const workspace = join(root, 'project');
  const dataDir = join(root, 'data');
  mkdirSync(workspace);
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(workspace, 'index.html'), '<h1 class="banner">Hello</h1>');
  writeFileSync(join(workspace, 'styles.css'), '.banner {\n  background-color: #f5f5f5;\n  color: #ffffff;\n}\n');
  let saved = {};
  const tools = createAgentTools({
    read: () => saved, write: value => { saved = value; }, dataDir,
    browser: () => ({ found: true, name: 'Google Chrome', path: 'C:/fake/chrome.exe', cli: FAKE }),
  });
  assert.equal(tools.profileView().visualCheck, false);
  const local = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
  let requests = 0;
  let captures = 0;
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => local, connections: () => [], tools: () => tools.profileView(), canAsk: false,
    runVisualCapture: async () => { captures += 1; throw new Error('the switch is off; no capture may run'); },
    stream: async () => {
      requests += 1;
      const usage = { prompt_tokens: 1000, completion_tokens: 10, total_tokens: 1010 };
      const base = { reasoning: '', incompleteToolCalls: 0, repairedToolCalls: 0, invalidToolCalls: 0, usage };
      if (requests === 1) {
        return { ...base, content: '', finishReason: 'tool_calls', toolCalls: [{ id: 'call-read', name: 'read', arguments: JSON.stringify({ file_path: 'styles.css' }) }] };
      }
      if (requests === 2) {
        return { ...base, content: '', finishReason: 'tool_calls', toolCalls: [{ id: 'call-edit', name: 'edit', arguments: JSON.stringify({ file_path: 'styles.css', old_string: 'color: #ffffff;', new_string: 'color: #1f2937;' }) }] };
      }
      return { ...base, content: 'Fixed the banner contrast.', finishReason: 'stop', toolCalls: [] };
    },
  });
  t.after(async () => { await runtime.close().catch(() => {}); });
  const frames = [];
  await runtime.runTurn({ chatId: 'visual-off', message: 'Fix the banner contrast.', workspacePath: workspace, history: [], mode: 'bypass', canAsk: false, thinking: 'Off', onFrame: frame => frames.push(frame) });
  assert.equal(captures, 0);
  const { cards, notices } = visualFrames(frames);
  assert.equal(cards.filter(card => card.visual === true).length, 0);
  assert.equal(notices.filter(frame => frame.code === 'own-visual-capture').length, 0);
  assert.equal(existsSync(visualTurnDir(dataDir, 'visual-off', 1)), false);
});

test('own visual: missing page, browser, tool server, screenshot, error and timeout come back as ran false', async t => {
  const dataDir = tempDir(t, 'nostroma-visual-missing-');
  const workspace = join(dataDir, 'project');
  mkdirSync(workspace);
  const cliView = { browserPath: 'C:/fake/chrome.exe', browserCli: FAKE };

  const noPage = await capturePage({ workspace, view: cliView, dataDir, chatId: 'c', turnNumber: 1, name: 'before' });
  assert.equal(noPage.ran, false);
  assert.match(noPage.reason, /No local index\.html/);
  assert.equal(noPage.file, null);

  writeFileSync(join(workspace, 'index.html'), '<h1>Hello</h1>');
  const noBrowser = await capturePage({ workspace, view: {}, dataDir, chatId: 'c', turnNumber: 1 });
  assert.equal(noBrowser.ran, false);
  assert.equal(noBrowser.reason, BROWSER_MISSING_TEXT.browser);
  const noServer = await capturePage({ workspace, view: { browserPath: 'C:/fake/chrome.exe' }, dataDir, chatId: 'c', turnNumber: 1 });
  assert.equal(noServer.ran, false);
  assert.equal(noServer.reason, BROWSER_MISSING_TEXT.component);

  const clientWith = callTool => () => ({
    connect: async () => {}, callTool, close: async () => {},
  });
  const noImage = await capturePage({
    workspace, view: cliView, dataDir, chatId: 'c', turnNumber: 1,
    createClient: clientWith(async name => name === 'browser_navigate' ? { content: [{ type: 'text', text: 'ok' }] } : { content: [{ type: 'text', text: 'no image' }] }),
  });
  assert.equal(noImage.ran, false);
  assert.match(noImage.reason, /did not return a PNG/);

  const error = await capturePage({
    workspace, view: cliView, dataDir, chatId: 'c', turnNumber: 1,
    createClient: () => ({ connect: async () => { throw new Error('browser crashed'); }, callTool: async () => ({}), close: async () => {} }),
  });
  assert.equal(error.ran, false);
  assert.match(error.reason, /The capture failed: browser crashed/);

  const hanging = () => ({
    connect: signal => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
    }),
    callTool: async () => ({}), close: async () => {},
  });
  const started = Date.now();
  const timedOut = await capturePage({
    workspace, view: cliView, dataDir, chatId: 'c', turnNumber: 1, timeoutMs: 40, createClient: hanging,
  });
  assert.equal(timedOut.ran, false);
  assert.match(timedOut.reason, /did not finish within/);
  assert.ok(Date.now() - started < 2000, 'the timeout stops the capture');
});
