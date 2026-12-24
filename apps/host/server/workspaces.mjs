/**
 * The host's own roots and the helpers that work on them.
 *
 * The workspace list used to live in server/index.mjs next to the routes. It is
 * moved here so the API file owns requests, not the files and git on this
 * computer: the list, the folder a chat works in, the preview pages and the git
 * questions shared by the Manual gate and the audit commit.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createChatFolders, chatRootOf } from './chat-files.mjs';
import { envVar } from './env-compat.mjs';

/**
 * Build the workspace state once, at start.
 *
 * @param {{root:string, dataDir:string}} options `root` is the app's install or
 * source folder; `dataDir` holds the profile's saved list and chat folders.
 */
export function createWorkspaces({ root, dataDir }) {
  const namedWorkspace = () => process.env.NOSTROMA_WORKSPACE ?? envVar('WORKSPACE');
  function defaultWorkspace() {
    if (namedWorkspace()) return resolve(namedWorkspace());
    const user = process.env.USERPROFILE ?? process.env.HOME ?? homedir();
    for (const base of [join(user, 'Documents'), user]) {
      const dir = join(base, 'Nostroma', 'Workspace');
      try {
        mkdirSync(dir, { recursive: true }); return dir;
      } catch { /* try the next place */ }
    }
    return user;
  }
  const workspace = defaultWorkspace();
  const workspaceName = namedWorkspace() ? basename(workspace) : 'Nostroma';
  /** Where a repository cloned from GitHub lands: a sibling of the default workspace. */
  const projectsDir = join(dirname(workspace), 'Projects');
  /** True for the app's own install/source folder or anything inside it. */
  const insideApp = path => { const rel = relative(root, resolve(path)); return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)); };

  const workspacesFile = join(dataDir, 'workspaces.json');

  function loadWorkspaces() {
    try {
      const parsed = JSON.parse(readFileSync(workspacesFile, 'utf8'));
      /* An empty list is a choice too: the person removed every workspace, the default included. Only a missing file seeds the default. */
      if (Array.isArray(parsed)) {
        // An earlier version saved the app's own folder as the first workspace. The first entry keeps its id (chats point at it) and moves to the default folder.
        if (parsed[0]?.id === 'root' && typeof parsed[0].path === 'string' && insideApp(parsed[0].path)) parsed[0] = { ...parsed[0], aliases: [...new Set([...(parsed[0].aliases ?? []), parsed[0].path])], path: workspace, name: workspaceName };
        return parsed;
      }
    } catch {
      /* first run */
    }
    return [{ id: 'root', name: workspaceName, path: workspace }];
  }

  /* The array is mutated in place: the routes still read it directly, and a
     reassignment here would leave them holding the old list. */
  const workspaces = loadWorkspaces();
  const chatFolders = createChatFolders({ file: join(dataDir, 'chat-folders.json') });

  function save() {
    try {
      mkdirSync(dataDir, { recursive: true });
      writeFileSync(workspacesFile, JSON.stringify(workspaces, null, 2));
    } catch (err) {
      console.warn('workspaces · could not persist', err.message);
    }
  }

  /**
   * Where a chat's files are: its chosen folder, else the folder its agent
   * worked in, else the first workspace (chat-files.mjs).
   */
  const chatRoot = (chatId, used = null) => chatRootOf({ chosen: chatFolders.get(chatId), used, fallback: workspaces[0]?.path ?? workspace });

  /** git, asked one question at a time; a missing or failing git answers `ok: false` rather than throwing.
   *  `trim: false` is for `--porcelain -z`, whose first entry starts with a space that trimming would eat. */
  function askGit(cwd, args, { trim = true } = {}) {
    return new Promise(done => {
      const child = spawn('git', args, { cwd, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
      let out = '', err = '';
      child.stdout.on('data', chunk => { out += chunk; });
      child.stderr.on('data', chunk => { err += chunk; });
      child.on('error', () => done({ ok: false, out: '', err: '' }));
      child.on('close', code => done({ ok: code === 0, out: trim ? out.trim() : out, err: err.trim() }));
    });
  }

  /** How much of a project's changes one answer carries: enough for a review, never a whole repository. */
  const diffFileLimit = 60;
  const diffTextLimit = 400_000;

  /** A path a person chose, kept inside `folder`: the relative path git takes, or null when it is absolute or climbs out. */
  function insideFolder(folder, value) {
    const text = String(value ?? '').trim().replaceAll('\\', '/');
    if (!text || isAbsolute(text) || /^[a-zA-Z]:/.test(text)) return null;
    const rel = relative(folder, resolve(folder, text));
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
    return rel.split(sep).join('/');
  }

  /** `git status --porcelain -z` as entries; a rename or copy names its old path as the next NUL-separated value, which
   *  is kept as `from` and is not a second entry of its own. */
  function statusEntries(raw) {
    const parts = String(raw ?? '').split('\0').filter(Boolean);
    const out = [];
    for (let at = 0; at < parts.length; at++) {
      const entry = parts[at];
      const code = entry.slice(0, 2).trim();
      const file = entry.slice(3);
      let from;
      if (/[RC]/.test(entry[0] ?? '') && at + 1 < parts.length) { from = parts[at + 1]; at++; }
      out.push(from ? { code, path: file, from } : { code, path: file });
    }
    return out;
  }

  const SKIP_DIRS = new Set(['node_modules', '.git', '.npm-cache', '.nostroma', '.shots', 'dist', '.vite', '__pycache__', '.cache']);

  /**
   * The HTML pages of a project the Live view can run, `index.html` at the root of
   * the folder first and then whatever was written last.
   */
  function previewPages(rootDir = workspace) {
    const pages = [];
    const walk = (dir, prefix = '', depth = 0) => {
      if (depth > 3 || pages.length > 200) return;
      let names = [];
      try {
        names = readdirSync(dir);
      } catch {
        return;
      }
      for (const name of names.slice(0, 120)) {
        if (SKIP_DIRS.has(name) || name.startsWith('.DS')) continue;
        const full = join(dir, name);
        let st;
        try {
          st = statSync(full);
        } catch {
          continue;
        }
        const rel = prefix ? `${prefix}/${name}` : name;
        if (st.isDirectory()) {
          walk(full, rel, depth + 1);
          continue;
        }
        // A page too large to show is not a page to follow: the file route would
        // refuse it, and the preview would sit blank with no reason.
        if (!/\.html?$/i.test(name) || st.size > 200 * 1024) continue;
        pages.push({ path: rel, mtimeMs: Math.round(st.mtimeMs), sizeKb: st.size / 1024, main: rel.toLowerCase() === 'index.html' });
      }
    };
    walk(rootDir);
    pages.sort((a, b) => Number(b.main) - Number(a.main) || b.mtimeMs - a.mtimeMs);
    return pages;
  }

  /** How many pages the answer names: enough to choose from, short enough to send on every look at the folder. */
  const pageList = 60;

  /**
   * The page the Live view should run: the one the person picked when the folder
   * still has it, `index.html` at the root of the folder when there is one, and
   * otherwise the newest HTML page in it. A workspace with no page says so with a
   * null path instead of inventing one. The answer carries the pages too, so the
   * pane's selector lists what the folder has now instead of a memory of it.
   */
  function previewSource(rootDir = workspace, wanted = '') {
    const pages = previewPages(rootDir);
    const page = pages.find((item) => item.path === wanted) ?? pages[0];
    if (!page) return { path: null, pages: [] };
    const listed = pages.slice(0, pageList);
    /* The page in use is always in the list, even when it sorts past the last one
       named: the selector has to be able to show what it is running. */
    if (!listed.includes(page)) listed.splice(listed.length - 1, 1, page);
    return {
      path: page.path,
      mtimeMs: page.mtimeMs,
      sizeKb: page.sizeKb,
      pages: listed.map((item) => ({ path: item.path, mtimeMs: item.mtimeMs })),
    };
  }

  function workspaceListing(rootDir = workspace) {
    const entries = [];
    const walk = (dir, prefix = '', depth = 0) => {
      if (depth > 2) return;
      let names = [];
      try {
        names = readdirSync(dir);
      } catch {
        return;
      }
      for (const name of names.slice(0, 60)) {
        if (SKIP_DIRS.has(name) || name.startsWith('.DS')) continue;
        const full = join(dir, name);
        let st;
        try {
          st = statSync(full);
        } catch {
          continue;
        }
        const rel = prefix ? `${prefix}/${name}` : name;
        if (st.isDirectory()) {
          entries.push({ path: rel, kind: 'dir' });
          walk(full, rel, depth + 1);
        } else {
          entries.push({ path: rel, kind: 'file', sizeKb: st.size / 1024, updatedAt: st.mtime.toISOString() });
        }
      }
    };
    walk(rootDir);
    entries.sort((a, b) =>
      a.kind === b.kind ? a.path.localeCompare(b.path) : a.kind === 'dir' ? -1 : 1,
    );
    return { path: rootDir, entries };
  }

  return {
    workspace, workspaceName, projectsDir, workspaces, chatFolders, chatRoot, save,
    saveWorkspaces: save,
    previewSource, workspaceListing,
    askGit, insideFolder, statusEntries,
    diffFileLimit, diffTextLimit,
  };
}
