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
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserBundleField, browserRefusal, browserToolPlan } from '../../desktop/scripts/browser-tool.mjs';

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
});
