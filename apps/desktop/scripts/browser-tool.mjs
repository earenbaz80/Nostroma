/**
 * The browser tool server for the staged Harness: whether Playwright's MCP server is in the source checkout's package
 * store, and what the build says when it is not.
 *
 * Settings -> Tools can switch on a browser the assistant drives (Playwright's MCP server, Apache-2.0) on the person's
 * own Chrome, Edge or Chromium, so no browser is downloaded. The server and the two Playwright libraries it needs are
 * not part of the Harness's production closure: `stage-harness.mjs` copies them (about 20 MB) next to the staged
 * Harness, and the host starts the server with Node (`apps/host/server/agent/browser-probe.mjs`).
 *
 * A build that did not find them printed one line in the middle of a long log and shipped an installer whose browser
 * tool was switched on and answered nothing. The plan below carries the reason in plain words, `browserBundleField`
 * writes it into BUNDLE.json, and `browserRefusal` stops the build unless `--allow-missing-browser` was asked for.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The folder of one package in pnpm's store (`<src>/node_modules/.pnpm`), or null when the store has no such version. */
export function storePackage(store, name, version = null) {
  if (!existsSync(store)) return null;
  const prefix = `${name.replace('/', '+')}@`;
  const hit = readdirSync(store)
    .filter(n => n.startsWith(prefix) && (!version || n === `${prefix}${version}` || n.startsWith(`${prefix}${version}_`)))
    .sort().at(-1);
  const dir = hit ? join(store, hit, 'node_modules', ...name.split('/')) : null;
  return dir && existsSync(dir) ? dir : null;
}

/**
 * What the build will copy: the server and the two libraries it needs, or the plain sentence that says what is missing.
 * @returns {{added: true, packages: {name: string, dir: string}[]} | {added: false, reason: string}}
 */
export function browserToolPlan(store) {
  if (!existsSync(store)) return { added: false, reason: 'The source checkout has no installed packages, so the browser tool cannot be staged.' };
  const server = storePackage(store, '@playwright/mcp');
  if (!server) return { added: false, reason: 'The source checkout has no @playwright/mcp, so the assistant cannot drive a browser.' };
  const wanted = (() => {
    try { return JSON.parse(readFileSync(join(server, 'package.json'), 'utf8')).dependencies ?? {}; }
    catch { return {}; }
  })();
  const parts = [['@playwright/mcp', server], ...['playwright', 'playwright-core'].map(n => [n, storePackage(store, n, wanted[n])])];
  const missing = parts.filter(([, dir]) => !dir).map(([name]) => name);
  if (missing.length) return { added: false, reason: `The source checkout has no ${missing.join(' or ')} in its package store, so the assistant cannot drive a browser.` };
  return { added: true, packages: parts.map(([name, dir]) => ({ name, dir })) };
}

/** What BUNDLE.json records, so an installer says whether the browser tool is inside it. */
export function browserBundleField(plan) {
  return plan.added
    ? { added: true, packages: plan.packages.map(p => p.name) }
    : { added: false, reason: plan.reason };
}

/** The lines that stop a build with no browser tool, or null when the copy is there or the build was told to go on. */
export function browserRefusal(plan, argv = []) {
  if (plan.added || argv.includes('--allow-missing-browser')) return null;
  return [
    `browser tool server NOT staged: ${plan.reason}`,
    'Settings -> Tools would offer a browser that answers nothing.',
    'Install the packages in the checkout and stage again, or pass --allow-missing-browser to ship without it.',
  ].join('\n');
}
