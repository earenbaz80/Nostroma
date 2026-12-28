import { closeSync, existsSync, lstatSync, openSync, readSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { auditLine, auditValue } from './audit-details.mjs';
import { hostVersionFrom } from './app-version.mjs';
import { isReadOnlyGit } from './agent/plugins/nostroma-gate.mjs';
import { pushProjectBranch } from './github-project.mjs';
import { error, json, readBody } from './util.mjs';

/** The paths this module answers. */
export const matchAudit = path => path === '/api/audit'
  || path === '/api/audit/diff'
  || path === '/api/audit/commit'
  || path === '/api/audit/git'
  || path === '/api/audit/push';

export async function handleAudit({
  req, res, method, path, url, store, hardware, chatStore, control, models, workspaces,
  appVersion, here, askGit, insideFolder, statusEntries, diffFileLimit, diffTextLimit,
}) {
  /** A git command the audit may run only through the gate's read-only table. */
  async function askReadGit(cwd, args, options) {
    if (!isReadOnlyGit(args)) return { ok: false, out: '', err: `git ${args[0] ?? ''} is not a read-only command.` };
    return askGit(cwd, args, options);
  }

  /* A general audit: the handful of things that, when they are wrong, explain
     most trouble, each answered with what was found. It only looks: nothing is
     installed, repaired or changed, and nothing leaves this computer. */
  if (path === '/api/audit' && method === 'GET') {
    const checks = [];
    /* Every sentence is a key the page translates; paths, versions and counts
       are values, so no translation has to carry one (server/audit-details.mjs). */
    const add = (id, status, line) => checks.push({ id, status, ...line });

    /* The folder in front of the person comes first: the audit is opened from a
       chat in one project, and that project's own trouble is what most often
       explains what is going on. With no project (the start screen) the two rows
       are simply not there. */
    const project = url.searchParams.get('project')?.trim();
    if (project) {
      let folder = null;
      try { folder = statSync(project); } catch { folder = null; }
      if (!folder) add('project', 'fail', auditLine('This project folder was not found: {0}', [project]));
      else if (!folder.isDirectory()) add('project', 'fail', auditLine('{0} is a file, not a folder.', [project]));
      else {
        add('project', 'ok', auditValue(project));
        const top = await askGit(project, ['rev-parse', '--show-toplevel']);
        if (!top.ok) add('project-git', 'unknown', auditLine('git keeps no versions of this folder: it is not a repository.'));
        else {
          const branch = await askGit(project, ['rev-parse', '--abbrev-ref', 'HEAD']);
          const status = await askGit(project, ['status', '--porcelain']);
          const changed = status.ok ? status.out.split('\n').filter(Boolean).length : 0;
          /* With changes to save, the row offers the one action that fixes it;
             the audit never writes anything by itself. */
          add('project-git', changed ? 'warn' : 'ok', changed
            ? { ...auditLine('{0} files changed in this project and not saved in a commit.', [changed]), action: 'commit' }
            : auditLine('{0} · nothing to commit', [branch.out || 'HEAD']));
        }
      }
    }

    try {
      const probe = join(store.DATA_DIR, `.audit-${process.pid}.tmp`);
      writeFileSync(probe, 'ok');
      rmSync(probe, { force: true });
      add('data', 'ok', auditValue(store.DATA_DIR));
    } catch (e) {
      add('data', 'fail', auditLine('The profile folder {0} cannot be written: {1}', [store.DATA_DIR, e.message]));
    }

    for (const [id, dir] of [['space-data', store.DATA_DIR], ['space-models', store.MODELS_DIR]]) {
      try {
        const st = statfsSync(dir);
        const free = (Number(st.bavail) * Number(st.bsize)) / 1024 ** 3;
        add(id, free >= 10 ? 'ok' : free >= 2 ? 'warn' : 'fail', auditLine('{0} GiB free in {1}', [free.toFixed(1), dir]));
      } catch (e) {
        add(id, 'unknown', auditLine('The free space could not be read: {0}', [e.message]));
      }
    }

    const engine = control ? await control.engine().catch(() => null) : null;
    if (!engine) add('engine', 'unknown', auditLine('This build does not manage the engine from here.'));
    else if (!engine.usable) {
      /* The host's words, not Control's notice: the notice mixes paths, versions and
         advice in one English string, and the page cannot translate that. The reason
         stays in the API (`notice`) and in Settings > Engine. */
      const where = typeof engine.components_dir === 'string' ? engine.components_dir : '';
      add('engine', 'fail', {
        ...(where
          ? auditLine('No usable engine was found in {0}. Use Update engine in Settings, or `nostroma update` in the Terminal.', [where])
          : auditLine('No usable engine was found. Use Update engine in Settings, or `nostroma update` in the Terminal.')),
        action: 'engine',
      });
    }
    else add('engine', 'ok', auditValue([engine.version, engine.backend, engine.path].filter(Boolean).join(' · ')));

    try {
      const library = models.library();
      const variant = library?.variants?.find(v => v.id === library.loaded);
      add('model', variant ? 'ok' : 'warn', variant ? auditValue([variant.name, variant.quant].filter(Boolean).join(' · ')) : auditLine('No model is loaded.'));
    } catch (e) {
      add('model', 'unknown', auditLine('The models could not be read: {0}', [e.message]));
    }

    const missing = workspaces.filter(w => !existsSync(w.path));
    add('workspaces', missing.length ? 'warn' : 'ok', missing.length
      ? auditLine('{0} folders were not found: {1}', [missing.length, missing.map(w => w.name).join(', ')])
      : auditLine('{0} projects', [workspaces.length]));

    const chats = chatStore.list();
    add('chats', chats.damaged.length ? 'warn' : 'ok', chats.damaged.length
      ? auditLine('{0} chats, {1} unreadable', [chats.chats.length, chats.damaged.length])
      : auditLine('{0} chats', [chats.chats.length]));

    /* The app and this host ship together, so two different versions mean one of them was left behind. It is said here,
       in the audit, and nowhere else: not as a badge in the rail and not as a card on the board. */
    const appNow = appVersion();
    const hostNow = hostVersionFrom({ here });
    if (appNow === 'dev') add('version', 'unknown', auditLine('This host does not run inside the app, so there is no app version to compare.'));
    else if (appNow === hostNow) add('version', 'ok', auditLine('The app and the host are both {0}.', [appNow]));
    else add('version', 'warn', auditLine('The app is {0} and the host is {1}: the two versions should be the same.', [appNow, hostNow]));

    const git = await askGit(process.cwd(), ['--version']);
    add('git', git.ok ? 'ok' : 'warn', git.ok ? auditValue(git.out) : auditLine('git is not installed: cloning and linking a repository need it.'));

    const gpus = hardware.cachedHardware()?.gpus ?? [];
    add('gpus', gpus.length ? 'ok' : 'warn', gpus.length
      ? auditValue(gpus.map(g => [g.name, g.vramGb ? `${g.vramGb} GiB` : null].filter(Boolean).join(' ')).join(' · '))
      : auditLine('No graphics card was found.'));

    const counts = { ok: 0, warn: 0, fail: 0, unknown: 0 };
    for (const check of checks) counts[check.status] += 1;
    return json(res, 200, { at: new Date().toISOString(), counts, checks });
  }

  /* The project's uncommitted files, each with what changed in it: the screen that saves one of them reads this
     first. A file that is not text is named as binary instead of being guessed at, and the answer is capped. */
  if (path === '/api/audit/diff' && method === 'GET') {
    if (!req.headers['x-nostroma-client']) return error(res, 403, 'Not allowed.');
    const folder = String(url.searchParams.get('project') ?? '').trim();
    if (!folder) return error(res, 400, 'A folder is needed.');
    let target = null;
    try { target = statSync(folder); } catch { target = null; }
    if (!target || !target.isDirectory()) return error(res, 404, 'This project folder was not found.');
    const top = await askGit(folder, ['rev-parse', '--show-toplevel']);
    if (!top.ok) return error(res, 409, 'git keeps no versions of this folder: it is not a repository.');
    if (!top.out || resolve(top.out) !== resolve(folder)) return error(res, 409, `This folder is part of the repository at ${top.out}; look at the changes from that folder instead.`);
    const status = await askReadGit(folder, ['status', '--porcelain', '-z'], { trim: false });
    if (!status.ok) return error(res, 500, status.err || 'git could not read the changes.');
    const files = [];
    let left = diffTextLimit;
    let truncated = false;
    for (const entry of statusEntries(status.out)) {
      if (files.length >= diffFileLimit || left <= 0) { truncated = true; break; }
      let text = '';
      let binary = false;
      let fileCut = false;
      if (entry.code === '??') {
        /* A file git does not know yet has no diff; its own text is what the person would see. */
        try {
          const full = join(folder, entry.path);
          const info = lstatSync(full);
          if (info.isSymbolicLink()) binary = true;
          else if (info.isFile()) {
            const take = Math.min(info.size, Math.max(0, left));
            const buffer = Buffer.alloc(take);
            const fd = openSync(full, 'r');
            try {
              let got = 0;
              while (got < take) {
                const n = readSync(fd, buffer, got, take - got, got);
                if (n <= 0) break;
                got += n;
              }
              const bytes = buffer.subarray(0, got);
              if (bytes.includes(0)) binary = true; else text = bytes.toString('utf8');
            } finally { closeSync(fd); }
            if (info.size > take) fileCut = true;
          }
        } catch { /* it went away between the listing and the read */ }
      } else {
        /* `HEAD` so a change that was staged counts the same as one that was not. A rename gets both of its paths:
           with only the new one, git sees a file that appeared and loses the rename. */
        const paths = entry.from ? [entry.from, entry.path] : [entry.path];
        const diff = await askReadGit(folder, ['diff', 'HEAD', '--no-color', '--', ...paths]);
        text = diff.ok ? diff.out : '';
        binary = /^Binary files .* differ$/m.test(text) || /^GIT binary patch$/m.test(text);
        if (binary) text = '';
      }
      const cut = text.length > left || fileCut;
      if (cut) { text = text.slice(0, left); truncated = true; }
      left -= text.length;
      files.push({ path: entry.path, status: entry.code, ...(entry.from ? { from: entry.from } : {}), binary, text, truncated: cut });
    }
    return json(res, 200, { files, truncated });
  }

  /* The action the audit's project row offers: saving what is not committed.
     Only a press runs it, it works in the folder named in the request and
     nowhere else, and it stages only that folder's own files. */
  if (path === '/api/audit/commit' && method === 'POST') {
    if (!req.headers['x-nostroma-client']) return error(res, 403, 'Not allowed.');
    const body = await readBody(req).catch((e) => { console.warn('[audit] cannot read the commit request:', e.message); return {}; });
    const folder = typeof body.project === 'string' ? body.project.trim() : '';
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 400) : '';
    if (!folder || !message) return error(res, 400, 'A folder and a commit message are needed.');
    let target = null;
    try { target = statSync(folder); } catch { target = null; }
    if (!target || !target.isDirectory()) return error(res, 404, 'This project folder was not found.');
    const top = await askReadGit(folder, ['rev-parse', '--show-toplevel']);
    if (!top.ok) return error(res, 409, 'git keeps no versions of this folder: it is not a repository.');
    /* Only the repository's own top folder: `git add -A` run in a subfolder
       would take in everything above it, which is not what this button
       promises. The audit names the top folder instead. */
    if (!top.out || resolve(top.out) !== resolve(folder)) return error(res, 409, `This folder is part of the repository at ${top.out}; save from that folder instead.`);
    /* `paths` is the list the screen ticked. Left out, this saves the folder the way it always has: everything. */
    const wanted = Array.isArray(body.paths) ? body.paths : null;
    let chosen = null;
    if (wanted) {
      if (!wanted.length) return error(res, 400, 'Choose at least one file, or leave the list out to save them all.');
      if (wanted.length > 500) return error(res, 400, 'Too many files for one commit.');
      chosen = [];
      for (const value of wanted) {
        const rel = insideFolder(folder, value);
        if (!rel) return error(res, 400, `That is not a file in this folder: ${String(value)}`);
        chosen.push(rel);
      }
    }
    /* A path that is gone — the old half of a rename, a file already removed — has nothing to stage, and `git add`
       stops on it before taking the others. The ones still there are staged, and a gone one is accepted only when git
       already knows it: the commit below takes it from the index. */
    let staged = { ok: true, out: '', err: '' };
    if (chosen) {
      const present = chosen.filter(rel => existsSync(join(folder, rel)));
      const gone = chosen.filter(rel => !present.includes(rel));
      if (gone.length) {
        const head = await askReadGit(folder, ['ls-tree', '-z', '--name-only', 'HEAD', '--', ...gone], { trim: false });
        const known = new Set(String(head.out ?? '').split('\0').filter(Boolean));
        const unknown = gone.filter(rel => !known.has(rel));
        if (!head.ok || unknown.length) return error(res, 400, `That is not a file in this folder: ${unknown[0] ?? gone[0]}`);
      }
      if (present.length) staged = await askGit(folder, ['add', '--', ...present]);
    } else {
      staged = await askGit(folder, ['add', '-A']);
    }
    if (!staged.ok) return error(res, chosen ? 400 : 500, staged.err || 'git could not take the changes.');
    const commit = chosen
      ? await askGit(folder, ['commit', '-m', message, '--', ...chosen])
      : await askGit(folder, ['commit', '-m', message]);
    if (!commit.ok) return error(res, 409, commit.err || commit.out || 'git did not make the commit.');
    const short = await askReadGit(folder, ['rev-parse', '--short', 'HEAD']);
    return json(res, 200, { commit: short.ok ? short.out : '' });
  }

  /* The current project's Git state for the project actions: branch, origin, pending changes and how many
     commits are waiting to be pushed. It only reads, and it refuses a folder that is a subfolder of a repo
     because saving and pushing act on the repository root only. */
  if (path === '/api/audit/git' && method === 'GET') {
    if (!req.headers['x-nostroma-client']) return error(res, 403, 'Not allowed.');
    const folder = String(url.searchParams.get('project') ?? '').trim();
    if (!folder) return error(res, 400, 'A folder is needed.');
    let target = null;
    try { target = statSync(folder); } catch { target = null; }
    if (!target || !target.isDirectory()) return error(res, 404, 'This project folder was not found.');
    const top = await askGit(folder, ['rev-parse', '--show-toplevel']);
    if (!top.ok || !top.out) return json(res, 200, { repo: false });
    if (resolve(top.out) !== resolve(folder)) return json(res, 200, { repo: true, ownFolder: false, top: top.out });
    const branch = await askGit(folder, ['symbolic-ref', '--short', 'HEAD']);
    const remote = await askGit(folder, ['remote', 'get-url', 'origin']);
    const status = await askGit(folder, ['status', '--porcelain']);
    const head = await askGit(folder, ['rev-parse', '--verify', 'HEAD']);
    const upstream = branch.ok && branch.out
      ? await askGit(folder, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])
      : { ok: false, out: '' };
    let ahead = null;
    let behind = null;
    if (upstream.ok && upstream.out) {
      const a = await askGit(folder, ['rev-list', '--count', '@{u}..HEAD']);
      const b = await askGit(folder, ['rev-list', '--count', 'HEAD..@{u}']);
      if (a.ok && /^\d+$/.test(a.out)) ahead = Number(a.out);
      if (b.ok && /^\d+$/.test(b.out)) behind = Number(b.out);
    }
    return json(res, 200, {
      repo: true,
      ownFolder: true,
      branch: branch.ok && branch.out ? branch.out : null,
      remote: remote.ok && remote.out ? remote.out : null,
      changed: status.ok ? status.out.split('\n').filter(Boolean).length : 0,
      upstream: upstream.ok && upstream.out ? upstream.out : null,
      ahead,
      behind,
      hasCommits: head.ok,
    });
  }

  /* The push the project actions offer: only the current branch of the named project, only to its origin,
     never forced. The person presses the button after seeing the branch and the remote, and the token (when
     one is saved) reaches git through the environment, never through an argument. */
  if (path === '/api/audit/push' && method === 'POST') {
    if (!req.headers['x-nostroma-client']) return error(res, 403, 'Not allowed.');
    const body = await readBody(req).catch((e) => { console.warn('[audit] cannot read the push request:', e.message); return {}; });
    const folder = typeof body.project === 'string' ? body.project.trim() : '';
    if (!folder) return error(res, 400, 'A folder is needed.');
    let target = null;
    try { target = statSync(folder); } catch { target = null; }
    if (!target || !target.isDirectory()) return error(res, 404, 'This project folder was not found.');
    const top = await askGit(folder, ['rev-parse', '--show-toplevel']);
    if (!top.ok) return error(res, 409, 'git keeps no versions of this folder: it is not a repository.');
    if (!top.out || resolve(top.out) !== resolve(folder)) return error(res, 409, `This folder is part of the repository at ${top.out}; push from that folder instead.`);
    const branch = await askGit(folder, ['symbolic-ref', '--short', 'HEAD']);
    if (!branch.ok || !branch.out) return error(res, 409, 'This project has no active branch to push.');
    if (/[\s\x00-\x1f]/.test(branch.out)) return error(res, 400, 'That branch name cannot be pushed.');
    const remote = await askGit(folder, ['remote', 'get-url', 'origin']);
    if (!remote.ok || !remote.out) return error(res, 409, 'This project has no origin remote yet. Connect it with Git first.');
    const head = await askGit(folder, ['rev-parse', '--verify', 'HEAD']);
    if (!head.ok) return error(res, 409, 'This project has no commits yet. Save a commit before pushing changes.');
    try {
      const pushed = await pushProjectBranch({ cwd: folder, token: store.get()?.github?.token ?? '', branch: branch.out });
      return json(res, 200, { branch: pushed.branch, remote: pushed.remote });
    } catch (e) {
      return error(res, 400, e instanceof Error ? e.message : String(e));
    }
  }

  return false;
}
