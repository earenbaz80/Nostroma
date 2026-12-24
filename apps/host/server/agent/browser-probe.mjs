/**
 * Finds a browser already installed on this computer (Chrome, then Edge, then Chromium) for the assistant's browser tool, so nothing
 * big has to be downloaded. Returns the program's path and the name the screen shows.
 */
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

/** @returns {Array<{name: string, path: string}>} candidate programs for a platform, best first */
export function browserCandidates(platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean);
    const at = rel => roots.map(r => join(r, rel));
    return [
      ...at('Google\\Chrome\\Application\\chrome.exe').map(path => ({ name: 'Google Chrome', path })),
      ...at('Microsoft\\Edge\\Application\\msedge.exe').map(path => ({ name: 'Microsoft Edge', path })),
      ...at('Chromium\\Application\\chrome.exe').map(path => ({ name: 'Chromium', path })),
    ];
  }
  if (platform === 'darwin') {
    return [
      { name: 'Google Chrome', path: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' },
      { name: 'Microsoft Edge', path: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge' },
      { name: 'Chromium', path: '/Applications/Chromium.app/Contents/MacOS/Chromium' },
    ];
  }
  return [
    ...['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome'].map(path => ({ name: 'Google Chrome', path })),
    ...['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable', '/opt/microsoft/msedge/msedge'].map(path => ({ name: 'Microsoft Edge', path })),
    ...['/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'].map(path => ({ name: 'Chromium', path })),
  ];
}

/** @returns {{found: boolean, name: string|null, path: string|null}} */
export function findBrowser({ platform = process.platform, env = process.env, exists = existsSync } = {}) {
  const hit = browserCandidates(platform, env).find(c => exists(c.path));
  if (hit) return { found: true, name: hit.name, path: hit.path };
  if (platform === 'linux') {
    for (const [name, bin] of [['Google Chrome', 'google-chrome'], ['Microsoft Edge', 'microsoft-edge'], ['Chromium', 'chromium']]) {
      const r = spawnSync('which', [bin], { encoding: 'utf8' });
      if (r.status === 0 && r.stdout.trim()) return { found: true, name, path: r.stdout.trim() };
    }
  }
  return { found: false, name: null, path: null };
}

/**
 * The folder a source checkout keeps the staged browser tool server in: `apps/desktop/src-tauri/resources/browser-mcp`,
 * written by `apps/desktop/scripts/stage-browser.mjs` and kept out of git. Named from this file's folder, so a
 * developer runs the agent without exporting a variable.
 */
export function devBrowserDirectory(from = fileURLToPath(import.meta.url)) {
  return resolve(dirname(from), '..', '..', '..', 'desktop', 'src-tauri', 'resources', 'browser-mcp');
}

/**
 * Where the browser tool server lives for this host: an explicit folder, the installer's own `browser-mcp` folder, the
 * staged copy a source checkout keeps, or the old layout inside the agent component. Returns the cli.js to run with
 * Node, or null when no copy is present.
 */
export function resolveBrowserMcp({ env = process.env, bundledDir = null, harnessDir = null, devDir = devBrowserDirectory() } = {}) {
  const candidates = [env.NOSTROMA_BROWSER_MCP_DIR, bundledDir, devDir, harnessDir].filter(Boolean);
  for (const dir of candidates) {
    const cli = findPlaywrightMcp(dir);
    if (cli) return cli;
  }
  return null;
}

/**
 * The browser tool server (Playwright's MCP, MIT/Apache) inside a staged folder: its own `browser-mcp` folder, or the
 * old layout inside the agent component. A source checkout of the Harness keeps it under node_modules/.pnpm. Returns the file to run with Node, or null.
 */
export function findPlaywrightMcp(harnessDir, { exists = existsSync, list = readdirSync } = {}) {
  if (!harnessDir) return null;
  const direct = join(harnessDir, 'node_modules', '@playwright', 'mcp', 'cli.js');
  if (exists(direct)) return direct;
  try {
    const store = join(harnessDir, 'node_modules', '.pnpm');
    const hit = list(store).filter(n => /^@playwright\+mcp@/.test(n)).sort().at(-1);
    const nested = hit ? join(store, hit, 'node_modules', '@playwright', 'mcp', 'cli.js') : null;
    return nested && exists(nested) ? nested : null;
  } catch { return null; }
}
