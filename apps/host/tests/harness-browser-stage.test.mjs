/**
 * The desktop build's browser tool server: whether Playwright's MCP server is copied next to the staged Harness, and
 * what the build says when it is not. The build used to print one line in the middle of a long log and ship an
 * installer whose browser tool was switched on and answered nothing; these tests hold the plan, the plain sentence,
 * the refusal and what BUNDLE.json records.
 *
 * Pure: a pnpm store is a folder per `name@version` with a `package.json` inside, which is all the plan reads.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserBundleField, browserRefusal, browserToolPlan, browserToolPlanFromModules, stageBrowserCopy } from '../../desktop/scripts/browser-tool.mjs';

const clean = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* Windows may still hold it */ } };

/** One package at one version in a pnpm store, in the shape `.pnpm` uses. */
function packageIn(store, name, version, dependencies = {}) {
  const dir = join(store, `${name.replace('/', '+')}@${version}`, 'node_modules', ...name.split('/'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version, dependencies }));
  return dir;
}

const VERSION = '1.56.0';
function store({ server = true, libraries = ['playwright', 'playwright-core'] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-pnpm-'));
  if (server) packageIn(dir, '@playwright/mcp', '0.0.55', { playwright: VERSION, 'playwright-core': VERSION });
  for (const name of libraries) packageIn(dir, name, VERSION);
  return dir;
}

test('the server and the two libraries it needs are planned together', () => {
  const dir = store();
  try {
    const plan = browserToolPlan(dir);
    assert.equal(plan.added, true);
    assert.deepEqual(plan.packages.map(p => p.name).sort(), ['@playwright/mcp', 'playwright', 'playwright-core']);
  } finally { clean(dir); }
});

test('a checkout with no server says so instead of shipping a browser that answers nothing', () => {
  const dir = store({ server: false });
  try {
    const plan = browserToolPlan(dir);
    assert.equal(plan.added, false);
    assert.match(plan.reason, /@playwright\/mcp/, 'the sentence names what is missing');
    assert.match(plan.reason, /cannot drive a browser/, 'and what it costs');
  } finally { clean(dir); }
});

test('a store with the server but without one library names that library', () => {
  const dir = store({ libraries: ['playwright'] });
  try {
    const plan = browserToolPlan(dir);
    assert.equal(plan.added, false);
    assert.match(plan.reason, /playwright-core/);
  } finally { clean(dir); }
});

test('a checkout with no installed packages is a sentence, not a crash', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-empty-'));
  try {
    const plan = browserToolPlan(join(dir, 'no-such-store'));
    assert.equal(plan.added, false);
    assert.match(plan.reason, /no installed packages/);
  } finally { clean(dir); }
});

test('the refusal stops the build, and --allow-missing-browser is the only way past it', () => {
  const dir = store({ server: false });
  const plan = browserToolPlan(dir);
  try {
    const stop = browserRefusal(plan, []);
    assert.ok(stop, 'a build with no browser tool is refused');
    assert.match(stop, /browser tool server NOT staged/);
    assert.match(stop, /--allow-missing-browser/, 'and the message says how to go on');
    assert.equal(browserRefusal(plan, ['--allow-missing-browser']), null);
  } finally { clean(dir); }
});

test('a build that has the copy is never refused', () => {
  const dir = store();
  try {
    assert.equal(browserRefusal(browserToolPlan(dir), []), null);
  } finally { clean(dir); }
});

test('BUNDLE.json records whether the browser tool is in the staged copy', () => {
  const withIt = store();
  const without = store({ server: false });
  try {
    assert.deepEqual(browserBundleField(browserToolPlan(withIt)),
      { added: true, packages: ['@playwright/mcp', 'playwright', 'playwright-core'] });
    const field = browserBundleField(browserToolPlan(without));
    assert.equal(field.added, false);
    assert.match(field.reason, /@playwright\/mcp/);
  } finally { clean(withIt); clean(without); }
});

test('the build script plans before it copies, refuses, and records the answer', () => {
  const script = readFileSync(join(import.meta.dirname, '..', '..', 'desktop', 'scripts', 'stage-harness.mjs'), 'utf8');
  assert.match(script, /browserToolPlan\(pnpmStore\)/, 'the plan comes from the store');
  assert.match(script, /browserRefusal\(browser, args\)/, 'the refusal reads the build arguments');
  assert.match(script, /process\.exit\(1\)/, 'a refusal stops the build');
  assert.match(script, /browser: browserBundleField\(browser\)/, 'BUNDLE.json carries the answer');
  assert.match(script, /stageBrowserCopy\(browser, browserOut\)/, 'the browser server goes into its own folder, not the Harness folder');
  assert.doesNotMatch(script, /browser tool server added/, 'the old copy into the Harness folder is gone');
});

test('the browser server can be staged from an installed node_modules without a pnpm store', () => {
  const root = mkdtempSync(join(tmpdir(), 'nostroma-modules-'));
  try {
    const plan = browserToolPlanFromModules(root);
    assert.equal(plan.added, false);
    assert.match(plan.reason, /no installed packages/);
    const put = (name, version) => {
      const dir = join(root, 'node_modules', ...name.split('/'));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version }));
      return dir;
    };
    put('@playwright/mcp', '0.0.80');
    writeFileSync(join(root, 'node_modules', '@playwright', 'mcp', 'cli.js'), '// server\n');
    put('playwright', VERSION);
    put('playwright-core', VERSION);
    const ready = browserToolPlanFromModules(root);
    assert.equal(ready.added, true);
    assert.deepEqual(ready.packages.map(p => p.name).sort(), ['@playwright/mcp', 'playwright', 'playwright-core']);
  } finally { clean(root); }
});

test('stageBrowserCopy writes plain files, BUNDLE.json and keeps the gitignore', () => {
  const dir = store();
  const out = mkdtempSync(join(tmpdir(), 'nostroma-browser-out-'));
  try {
    writeFileSync(join(out, '.gitignore'), '# keep me\n*\n');
    writeFileSync(join(dir, 'playwright-core-1.56.0-marker'), 'x');
    const staged = stageBrowserCopy(browserToolPlan(dir), out, { platform: 'win32', node: 'v0.0.0' });
    assert.equal(staged.component, 'playwright-mcp');
    assert.deepEqual(staged.packages.map(p => p.name).sort(), ['@playwright/mcp', 'playwright', 'playwright-core']);
    const bundle = JSON.parse(readFileSync(join(out, 'BUNDLE.json'), 'utf8'));
    assert.equal(bundle.entry, 'node_modules/@playwright/mcp/cli.js');
    assert.equal(bundle.platform, 'win32');
    assert.match(readFileSync(join(out, '.gitignore'), 'utf8'), /# keep me/);
    assert.equal(existsSync(join(out, 'node_modules', '@playwright', 'mcp', 'package.json')), true);
  } finally { clean(dir); clean(out); }
});

test('stage-browser.mjs uses the shared plan, refusal and copy', () => {
  const script = readFileSync(join(import.meta.dirname, '..', '..', 'desktop', 'scripts', 'stage-browser.mjs'), 'utf8');
  assert.match(script, /browserToolPlan\(store\)/);
  assert.match(script, /browserToolPlanFromModules\(src\)/);
  assert.match(script, /browserRefusal\(plan, args\)/);
  assert.match(script, /stageBrowserCopy\(plan, out\)/);
});
