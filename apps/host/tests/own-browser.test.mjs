/**
 * P4.4: browser tools on the own runtime through Playwright's MCP server.
 * Pure tests cover the server arguments, the missing browser/tool-server sentences, the Manual/Plan
 * rules and card words. Runtime tests use a stand-in MCP server that records its start arguments and
 * calls: looking runs without a question, actions ask in Manual, Plan refuses, a switched-off browser
 * disappears and returns without a restart, and a missing browser or tool server gives the plain
 * message. The real-browser test is opt-in (NOSTROMA_TEST_BROWSER=1) and needs a browser and the
 * staged Playwright MCP server.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { createAgentTools } from '../server/agent/tools-settings.mjs';
import { browserState, browserToolServer, BROWSER_MISSING_TEXT } from '../server/agent/own-mcp.mjs';
import { findBrowser, resolveBrowserMcp } from '../server/agent/browser-probe.mjs';
import { resolveHarness } from '../server/agent/harness-runtime.mjs';
import { buildProfile } from '../server/agent/profile.mjs';
import { adjudicate, PLAN_REFUSAL } from '../server/agent/gate-policy.mjs';
import { presentTool, toolVerb } from '../server/agent/events.mjs';

const FAKE = fileURLToPath(new URL('./helpers/fake-browser-mcp.mjs', import.meta.url));
const tempDir = (t, prefix = 'nostroma-own-browser-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  return dir;
};
const entriesOf = profile => JSON.parse(profile.patch.split('\n').slice(1).join('\n'));

test('own browser: the server starts like the Harness browser rows and names the missing part', t => {
  const dir = tempDir(t);
  const previous = process.env.NOSTROMA_BROWSER_HEADLESS;
  t.after(() => { if (previous === undefined) delete process.env.NOSTROMA_BROWSER_HEADLESS; else process.env.NOSTROMA_BROWSER_HEADLESS = previous; });
  delete process.env.NOSTROMA_BROWSER_HEADLESS;
  const view = { browserEnabled: true, browserPath: 'C:/fake/chrome.exe', browserCli: FAKE };
  const server = browserToolServer(view);
  assert.equal(server.name, 'browser');
  assert.equal(server.transport, 'stdio');
  assert.equal(server.command, process.execPath);
  assert.deepEqual(server.args, [FAKE, '--browser', 'chromium', '--isolated', '--executable-path', 'C:/fake/chrome.exe']);

  // Same arguments as the Harness profile builder for the same Settings view.
  const ready = createAgentTools({
    read: () => ({ browser: { enabled: true } }), write: () => {}, dataDir: dir,
    browser: () => ({ found: true, name: 'Google Chrome', path: 'C:/fake/chrome.exe', cli: FAKE }),
  });
  const rows = entriesOf(buildProfile({ local: [], connections: [], tools: ready.profileView() })).flatMap(entry => entry.insert ?? []).filter(row => row.config?.serverName === 'browser');
  assert.equal(rows.length, 1);
  assert.deepEqual(server.args, rows[0].config.args);

  process.env.NOSTROMA_BROWSER_HEADLESS = '1';
  assert.ok(browserToolServer(view).args.includes('--headless'));
  assert.ok(browserToolServer(view).args.indexOf('--headless') < browserToolServer(view).args.indexOf('--executable-path'));

  const off = browserState({ browserEnabled: false, browserPath: null, browserCli: null });
  assert.deepEqual(off, { wanted: false, ready: false, missing: null, message: null, server: null });
  const noBrowser = browserState({ browserWanted: true, browserPath: null, browserCli: null });
  assert.equal(noBrowser.ready, false);
  assert.equal(noBrowser.missing, 'browser');
  assert.equal(noBrowser.message, BROWSER_MISSING_TEXT.browser);
  assert.match(noBrowser.message, /Chrome or Edge was not found on this computer/);
  const noServer = browserState({ browserWanted: true, browserPath: 'C:/fake/chrome.exe', browserCli: null });
  assert.equal(noServer.missing, 'component');
  assert.equal(noServer.message, BROWSER_MISSING_TEXT.component);
  assert.match(noServer.message, /browser tool is not part of this installation/);
  const okState = browserState({ browserWanted: true, browserPath: 'C:/fake/chrome.exe', browserCli: FAKE });
  assert.equal(okState.ready, true);
  assert.equal(okState.missing, null);
  assert.equal(okState.server.name, 'browser');
});

test('own browser: Settings exposes what is missing, and the gate looks in Manual, asks for actions and refuses in Plan', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-own-browser-settings-'));
  try {
    let saved = { browser: { enabled: true } };
    let probe = { found: false, name: null, path: null, cli: null };
    const tools = createAgentTools({ read: () => saved, write: value => { saved = value; }, dataDir: dir, browser: () => probe });
    const missingBrowser = tools.profileView();
    assert.equal(missingBrowser.browserEnabled, false);
    assert.equal(missingBrowser.browserWanted, true);
    assert.equal(missingBrowser.browserMissing, 'browser');
    probe = { found: true, name: 'Google Chrome', path: 'C:/chrome.exe', cli: null };
    const missingServer = tools.profileView();
    assert.equal(missingServer.browserEnabled, false);
    assert.equal(missingServer.browserWanted, true);
    assert.equal(missingServer.browserMissing, 'component');
    probe = { found: true, name: 'Google Chrome', path: 'C:/chrome.exe', cli: FAKE };
    const ready = tools.profileView();
    assert.equal(ready.browserEnabled, true);
    assert.equal(ready.browserWanted, true);
    assert.equal(ready.browserMissing, null);
    assert.equal(ready.browserPath, 'C:/chrome.exe');
    assert.equal(ready.browserCli, FAKE);
    tools.update({ browser: { enabled: false } });
    const off = tools.profileView();
    assert.equal(off.browserEnabled, false);
    assert.equal(off.browserWanted, false);
    assert.equal(off.browserMissing, null);
  } finally { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows may still hold it */ } }

  const snapshot = { name: 'mcp__browser__browser_snapshot', arguments: {} };
  const navigate = { name: 'mcp__browser__browser_navigate', arguments: { url: 'https://example.test/page' } };
  assert.deepEqual(adjudicate({ mode: 'manual', exec: snapshot }), { action: 'allow' });
  assert.deepEqual(adjudicate({ mode: 'manual', exec: { name: 'mcp__browser__browser_tabs', arguments: { action: 'list' } } }), { action: 'allow' });
  assert.deepEqual(adjudicate({ mode: 'manual', exec: navigate }), { action: 'ask', reason: 'Open the web page https://example.test/page' });
  const click = { name: 'mcp__browser__browser_click', arguments: { element: 'Press me' } };
  assert.equal(adjudicate({ mode: 'manual', exec: click }).reason, 'Click on the page: Press me');
  assert.equal(adjudicate({ mode: 'manual', exec: { name: 'mcp__browser__browser_evaluate', arguments: { function: '() => 1' } } }).reason, 'Run a small program inside the web page');
  assert.equal(adjudicate({ mode: 'manual', exec: navigate, canAsk: false }).action, 'deny');
  assert.deepEqual(adjudicate({ mode: 'plan', exec: snapshot }), { action: 'deny', reason: PLAN_REFUSAL });
  assert.deepEqual(adjudicate({ mode: 'plan', exec: navigate }), { action: 'deny', reason: PLAN_REFUSAL });
  assert.deepEqual(adjudicate({ mode: 'bypass', exec: navigate }), { action: 'allow' });
  const scope = { groups: { browser: { name: 'One', path: 'G:/One' } }, tools: {} };
  assert.equal(adjudicate({ mode: 'manual', exec: snapshot, scope, workspace: 'G:/Two' }).action, 'deny');
  assert.equal(adjudicate({ mode: 'manual', exec: snapshot, scope, workspace: 'G:/One' }).action, 'allow');

  const navCard = presentTool({ callId: 'b1', name: navigate.name, args: navigate.arguments });
  assert.equal(navCard.preview, 'https://example.test/page');
  assert.equal(navCard.target, 'https://example.test/page');
  assert.equal(navCard.verb, 'Opening a page in the browser');
  assert.equal(navCard.scope, 'connected');
  assert.equal(toolVerb(navigate.name, 'done'), 'Opened a page in the browser');
  assert.equal(presentTool({ callId: 'b2', name: snapshot.name, args: {} }).preview, '', 'no empty braces on a snapshot card');
  assert.equal(toolVerb(snapshot.name, 'done'), 'Looked at the page');
});

test('own runtime: browser tools look, ask in Manual, refuse in Plan, follow switches and report what is missing', async t => {
  const dataDir = tempDir(t);
  const workspace = join(dataDir, 'project');
  mkdirSync(workspace);
  const callLog = join(dataDir, 'fake-browser-calls.jsonl');
  const previousLog = process.env.NOSTROMA_FAKE_BROWSER_LOG;
  const previousHeadless = process.env.NOSTROMA_BROWSER_HEADLESS;
  process.env.NOSTROMA_FAKE_BROWSER_LOG = callLog;
  process.env.NOSTROMA_BROWSER_HEADLESS = '1';
  t.after(() => {
    if (previousLog === undefined) delete process.env.NOSTROMA_FAKE_BROWSER_LOG; else process.env.NOSTROMA_FAKE_BROWSER_LOG = previousLog;
    if (previousHeadless === undefined) delete process.env.NOSTROMA_BROWSER_HEADLESS; else process.env.NOSTROMA_BROWSER_HEADLESS = previousHeadless;
  });
  let saved = { browser: { enabled: true } };
  let probe = { found: true, name: 'Google Chrome', path: 'C:/fake/chrome.exe', cli: FAKE };
  const tools = createAgentTools({ read: () => saved, write: value => { saved = value; }, dataDir, browser: () => probe });
  const local = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
  const requests = [];
  let responder = async () => ({ content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] });
  const stream = async ({ messages, tools: schemas }) => {
    requests.push({ messages: [...messages], tools: schemas ?? [] });
    return responder();
  };
  const runtime = createOwnRuntime({ dataDir, localInstances: () => local, tools: () => tools.profileView(), stream });
  t.after(() => runtime.close());

  const run = async (chatId, name, args, mode, { answer = null, call = true } = {}) => {
    let step = 0;
    responder = async () => {
      step += 1;
      if (call && step === 1) {
        return {
          content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
          toolCalls: [{ id: 'call_1', name, arguments: JSON.stringify(args ?? {}) }],
        };
      }
      return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
    };
    const frames = [];
    const result = await runtime.runTurn({
      chatId, message: 'go', workspacePath: workspace, mode, onFrame: frame => {
        frames.push(frame);
        if (answer && frame.type === 'agent-tool' && frame.tool.state === 'proposed') {
          void runtime.approve({ chatId, callId: frame.tool.id, decision: answer }).catch(() => {});
        }
      },
    });
    return {
      result, frames,
      cards: frames.filter(frame => frame.type === 'agent-tool').map(frame => frame.tool),
      notices: frames.filter(frame => frame.type === 'notice'),
    };
  };
  const calls = () => existsSync(callLog) ? readFileSync(callLog, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : [];
  const callsOf = name => calls().filter(entry => entry.event === 'call' && entry.name === name).length;
  const namesFor = idx => requests[idx].tools.map(schema => schema.function.name);
  const url = 'http://127.0.0.1:9/page';

  // Looking at the page runs in Manual with no approval card; the server starts with the Harness arguments.
  const snap = await run('b-snap', 'mcp__browser__browser_snapshot', {}, 'manual');
  assert.equal(snap.result.error, undefined);
  assert.ok(['mcp__browser__browser_navigate', 'mcp__browser__browser_snapshot', 'mcp__browser__browser_click'].every(name => namesFor(0).includes(name)));
  assert.ok(!snap.notices.some(notice => notice.code === 'own-unported-tools' && /Browser/.test(notice.message)), 'the browser is no longer named as unsupported');
  assert.deepEqual(snap.cards.map(card => card.state), ['running', 'done']);
  assert.equal(snap.cards.at(-1).verb, 'Looked at the page');
  assert.equal(snap.cards.at(-1).scope, 'connected');
  assert.match(snap.cards.at(-1).result, /Hello from the browser test/);
  const started = calls().find(entry => entry.event === 'start');
  assert.ok(started, 'the browser tool server started');
  assert.deepEqual(started.args.slice(0, 4), ['--browser', 'chromium', '--isolated', '--headless']);
  assert.deepEqual(started.args.slice(-2), ['--executable-path', 'C:/fake/chrome.exe']);
  assert.equal(callsOf('browser_snapshot'), 1);

  // Manual asks before opening a page; a No runs nothing.
  const navArgs = { url };
  const deny = await run('b-deny', 'mcp__browser__browser_navigate', navArgs, 'manual', { answer: 'deny' });
  assert.deepEqual(deny.cards.map(card => card.state), ['running', 'proposed', 'denied']);
  const proposed = deny.cards.find(card => card.state === 'proposed');
  assert.equal(proposed.effect, `Open the web page ${url}`);
  assert.equal(proposed.preview, url);
  assert.equal(proposed.verb, 'Opening a page in the browser');
  assert.equal(deny.cards.at(-1).result, 'Denied. Nothing ran.');
  assert.equal(callsOf('browser_navigate'), 0, 'a Manual refusal did not open the page');

  // Manual approve opens the page; the card keeps today's words.
  const approved = await run('b-open', 'mcp__browser__browser_navigate', navArgs, 'manual', { answer: 'approve' });
  assert.deepEqual(approved.cards.map(card => card.state), ['running', 'proposed', 'running', 'done']);
  assert.equal(approved.cards.at(-1).verb, 'Opened a page in the browser');
  assert.equal(approved.cards.at(-1).target, url);
  assert.match(approved.cards.at(-1).result, /Page title: Nostroma browser test/);
  assert.equal(callsOf('browser_navigate'), 1);

  // Clicking asks too and runs after approval.
  const clicked = await run('b-click', 'mcp__browser__browser_click', { element: 'Press me' }, 'manual', { answer: 'approve' });
  assert.equal(clicked.cards.find(card => card.state === 'proposed').effect, 'Click on the page: Press me');
  assert.equal(clicked.cards.at(-1).verb, 'Clicked on the page');
  assert.match(clicked.cards.at(-1).result, /Clicked on the page: Press me/);

  // Plan refuses opening and looking at the page without a card or a browser call.
  const planNav = await run('b-plan-nav', 'mcp__browser__browser_navigate', navArgs, 'plan');
  assert.deepEqual(planNav.cards.map(card => card.state), ['running', 'denied']);
  assert.equal(planNav.cards.at(-1).result, PLAN_REFUSAL);
  assert.equal(callsOf('browser_navigate'), 1, 'Plan did not open the page');
  const planSnap = await run('b-plan-snap', 'mcp__browser__browser_snapshot', {}, 'plan');
  assert.deepEqual(planSnap.cards.map(card => card.state), ['running', 'denied']);
  assert.equal(planSnap.cards.at(-1).result, PLAN_REFUSAL);
  assert.equal(callsOf('browser_snapshot'), 1, 'Plan refused the look-only browser call too');

  // Bypass runs without asking.
  const bypass = await run('b-bypass', 'mcp__browser__browser_navigate', navArgs, 'bypass');
  assert.deepEqual(bypass.cards.map(card => card.state), ['running', 'done']);
  assert.equal(callsOf('browser_navigate'), 2);

  // The Settings switch takes effect on the next turn without a restart.
  tools.update({ browser: { enabled: false } });
  const off = await run('b-off', null, {}, 'bypass', { call: false });
  assert.ok(!namesFor(requests.length - 1).some(name => name.startsWith('mcp__browser__')));
  assert.equal(off.result.error, undefined);
  tools.update({ browser: { enabled: true } });
  await run('b-back', null, {}, 'bypass', { call: false });
  assert.ok(namesFor(requests.length - 1).includes('mcp__browser__browser_snapshot'));

  // A missing browser names Chrome/Edge; a missing tool server names the installation. Both give the plain message and no browser tools.
  probe = { found: false, name: null, path: null, cli: null };
  const missingBrowser = await run('b-missing-browser', null, {}, 'manual', { call: false });
  assert.ok(missingBrowser.notices.some(notice => notice.code === 'own-browser-unavailable' && /Chrome or Edge was not found on this computer/.test(notice.message)));
  assert.ok(!missingBrowser.notices.some(notice => notice.code === 'own-unported-tools' && /Browser/.test(notice.message)));
  assert.ok(!namesFor(requests.length - 1).some(name => name.startsWith('mcp__browser__')));
  probe = { found: true, name: 'Google Chrome', path: 'C:/fake/chrome.exe', cli: null };
  const missingServer = await run('b-missing-server', null, {}, 'manual', { call: false });
  assert.ok(missingServer.notices.some(notice => notice.code === 'own-browser-unavailable' && /browser tool is not part of this installation/.test(notice.message)));
  assert.ok(!namesFor(requests.length - 1).some(name => name.startsWith('mcp__browser__')));

  await runtime.close();
});

const HARNESS = resolveHarness({ env: process.env });
const browserNow = findBrowser();
const playwrightCli = resolveBrowserMcp({ harnessDir: HARNESS.ok ? HARNESS.dir : null });
const realSkip = process.env.NOSTROMA_TEST_BROWSER !== '1'
  ? 'starts a real browser: set NOSTROMA_TEST_BROWSER=1'
  : !browserNow.found ? 'needs Chrome, Edge or Chromium on this computer'
    : !playwrightCli ? 'needs the agent component with the browser tool server (@playwright/mcp)'
      : false;

test('real browser: the own runtime opens a local page, looks at it, asks in Manual and refuses in Plan', { skip: realSkip, timeout: 240000 }, async t => {
  const page = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end('<html><head><title>Nostroma browser test</title></head><body><h1>Hello from the browser test</h1><button>Press me</button></body></html>');
  });
  await new Promise(resolve => page.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => page.close(resolve)));
  const url = `http://127.0.0.1:${page.address().port}/`;
  const previous = process.env.NOSTROMA_BROWSER_HEADLESS;
  process.env.NOSTROMA_BROWSER_HEADLESS = '1';
  t.after(() => { if (previous === undefined) delete process.env.NOSTROMA_BROWSER_HEADLESS; else process.env.NOSTROMA_BROWSER_HEADLESS = previous; });
  const dataDir = tempDir(t);
  const workspace = join(dataDir, 'project');
  mkdirSync(workspace);
  let saved = { browser: { enabled: true } };
  const tools = createAgentTools({
    read: () => saved, write: value => { saved = value; }, dataDir,
    browser: () => ({ ...browserNow, cli: playwrightCli }),
  });
  const local = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
  let responder = async () => ({ content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] });
  const stream = async () => responder();
  const runtime = createOwnRuntime({ dataDir, localInstances: () => local, tools: () => tools.profileView(), stream });
  t.after(() => runtime.close());

  const run = async (chatId, name, args, mode, answer = null) => {
    let step = 0;
    responder = async () => {
      step += 1;
      if (step === 1) {
        return {
          content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
          toolCalls: [{ id: 'call_1', name, arguments: JSON.stringify(args ?? {}) }],
        };
      }
      return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
    };
    const frames = [];
    const result = await runtime.runTurn({
      chatId, message: 'go', workspacePath: workspace, mode, onFrame: frame => {
        frames.push(frame);
        if (answer && frame.type === 'agent-tool' && frame.tool.state === 'proposed') {
          void runtime.approve({ chatId, callId: frame.tool.id, decision: answer }).catch(() => {});
        }
      },
    });
    return { result, cards: frames.filter(frame => frame.type === 'agent-tool').map(frame => frame.tool) };
  };

  const plan = await run('real-plan', 'mcp__browser__browser_navigate', { url }, 'plan');
  assert.deepEqual(plan.cards.map(card => card.state), ['running', 'denied']);
  assert.equal(plan.cards.at(-1).result, PLAN_REFUSAL);

  const denied = await run('real-deny', 'mcp__browser__browser_navigate', { url }, 'manual', 'deny');
  assert.ok(denied.cards.some(card => card.state === 'proposed' && /Open the web page/.test(card.effect ?? '')));

  const opened = await run('real-open', 'mcp__browser__browser_navigate', { url }, 'manual', 'approve');
  assert.deepEqual(opened.cards.map(card => card.state), ['running', 'proposed', 'running', 'done']);
  assert.equal(opened.cards.at(-1).verb, 'Opened a page in the browser');

  const looked = await run('real-open', 'mcp__browser__browser_snapshot', {}, 'manual');
  assert.ok(!looked.cards.some(card => card.state === 'proposed'), 'looking at the page does not ask');
  assert.match(looked.cards.at(-1).result, /Hello from the browser test/);

  await runtime.close();
});
