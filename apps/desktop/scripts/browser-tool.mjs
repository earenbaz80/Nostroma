/**
 * The browser tool server for the staged Harness: whether Playwright's MCP server is in the source checkout's package
 * store, and what the build says when it is not.
 *
 * Settings -> Tools can switch on a browser the assistant drives (Playwright's MCP server, Apache-2.0) on the person's
 * own Chrome, Edge or Chromium, so no browser is downloaded. The server and the two Playwright libraries it needs are
 * not part of the Harness's production closure: `stage-browser.mjs` (also called by `stage-harness.mjs`) copies them
 * (about 20 MB) into the separate `resources/browser-mcp` folder, and the host starts the server with Node
 * (`apps/host/server/agent/browser-probe.mjs`). That keeps the browser tools working in an installer without the
 * Harness.
 *
 * A build that did not find them printed one line in the middle of a long log and shipped an installer whose browser
 * tool was switched on and answered nothing. The plan below carries the reason in plain words, `browserBundleField`
 * writes it into BUNDLE.json, and `browserRefusal` stops the build unless `--allow-missing-browser` was asked for.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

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

/**
 * The same plan from a folder that already has an installed `node_modules` (an existing staged Harness copy, for
 * example), so the browser server can be staged without a pnpm store.
 * @returns {{added: true, packages: {name: string, dir: string}[]} | {added: false, reason: string}}
 */
export function browserToolPlanFromModules(root) {
  const modules = root ? join(root, 'node_modules') : null;
  if (!modules || !existsSync(modules)) return { added: false, reason: 'The folder has no installed packages, so the browser tool cannot be staged.' };
  const parts = [['@playwright/mcp', join(modules, '@playwright', 'mcp')], ['playwright', join(modules, 'playwright')], ['playwright-core', join(modules, 'playwright-core')]];
  const missing = parts.filter(([, dir]) => !existsSync(join(dir, 'package.json'))).map(([name]) => name);
  if (missing.length) return { added: false, reason: `The folder has no ${missing.join(' or ')} in node_modules, so the assistant cannot drive a browser.` };
  if (!existsSync(join(modules, '@playwright', 'mcp', 'cli.js'))) return { added: false, reason: 'The folder has no @playwright/mcp cli.js, so the assistant cannot drive a browser.' };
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

function folderSize(dir) {
  let bytes = 0, files = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) { const inner = folderSize(path); bytes += inner.bytes; files += inner.files; }
    else if (entry.isFile()) { bytes += statSync(path).size; files++;
    }
  }
  return { bytes, files };
}

/**
 * Copy the planned packages into their own folder as plain files (no links), with a small BUNDLE.json that names
 * them, and keep the `.gitignore` that keeps the staged copy out of git.
 */
export function stageBrowserCopy(plan, out, { platform = process.platform, node = process.version } = {}) {
  if (!plan?.added) throw new Error(`The browser tool server was not staged: ${plan?.reason ?? 'no plan'}`);
  const target = resolve(out);
  const ignore = join(target, '.gitignore');
  const keepIgnore = existsSync(ignore) ? readFileSync(ignore) : Buffer.from('# built by apps/desktop/scripts/stage-browser.mjs, never committed\n*\n!.gitignore\n');
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  const packages = [];
  for (const { name, dir } of plan.packages) {
    const to = join(target, 'node_modules', ...name.split('/'));
    mkdirSync(join(to, '..'), { recursive: true });
    const real = realpathSync(dir);
    cpSync(real, to, { recursive: true, dereference: true, filter: f => !relative(real, f).split(sep).includes('node_modules') });
    let version = null, license = null;
    try { const pkg = JSON.parse(readFileSync(join(to, 'package.json'), 'utf8')); version = pkg.version ?? null; license = pkg.license ?? null; } catch { /* manifest is informational */ }
    packages.push({ name, version, license });
  }
  const total = folderSize(target);
  const bundle = {
    component: 'playwright-mcp', license: 'Apache-2.0', platform, node,
    bytes: total.bytes, files: total.files, entry: 'node_modules/@playwright/mcp/cli.js',
    packages, builtAt: new Date().toISOString(),
    note: 'Playwright MCP tool server copied from the build checkout. No browser is downloaded; the tool uses the person\'s own Chrome, Edge or Chromium.',
  };
  writeFileSync(join(target, 'BUNDLE.json'), JSON.stringify(bundle, null, 2));
  writeFileSync(ignore, keepIgnore);
  return { out: target, ...bundle };
}
