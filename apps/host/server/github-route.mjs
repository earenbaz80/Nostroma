import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { cloneFailure, parseRepo } from './github-repo.mjs';
import { cloneRepository, githubStatus } from './github-clone.mjs';
import { error, json, readBody } from './util.mjs';

/** The paths this module answers. */
export const matchGithub = path => path === '/api/github' || path === '/api/workspaces/github';

export async function handleGithub({ req, res, method, path, store, workspaces, saveWorkspaces, projectsDir }) {
  /* --- GitHub -------------------------------------------------------------
     The token is checked against github.com once, when it is saved, so a bad
     one is refused there instead of surfacing later as a failed clone. */
  if (path === '/api/github' && method === 'GET') return json(res, 200, githubStatus(store));

  if (path === '/api/github' && method === 'POST') {
    const token = String((await readBody(req)).token ?? '').trim();
    if (!token) return error(res, 400, 'Paste a GitHub token first.');
    let login = '';
    try {
      const answer = await fetch('https://api.github.com/user', {
        headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'nostroma' },
        signal: AbortSignal.timeout(20000),
      });
      if (answer.status === 401) return error(res, 400, 'GitHub did not accept that token.');
      if (!answer.ok) return error(res, 400, `GitHub answered ${answer.status} instead of the account details.`);
      login = String((await answer.json()).login ?? '');
    } catch {
      return error(res, 400, 'Nostroma could not reach github.com. Check your connection and try again.');
    }
    store.update({ github: { token, login } });
    return json(res, 200, githubStatus(store));
  }

  if (path === '/api/github' && method === 'DELETE') {
    store.update({ github: null });
    return json(res, 200, githubStatus(store));
  }

  /* A repository becomes a workspace where it was cloned, with its own folder. */
  if (path === '/api/workspaces/github' && method === 'POST') {
    const repo = parseRepo((await readBody(req)).repo);
    if (!repo) return error(res, 400, 'Type a repository as owner/name, or paste its github.com address.');
    const target = join(projectsDir, repo.name);
    const known = workspaces.find(w => w.path === target);
    if (known) return json(res, 200, known);
    if (existsSync(target)) return error(res, 400, `A folder called "${repo.name}" is already in ${projectsDir}.`);
    const token = store.get().github?.token ?? '';
    try { mkdirSync(projectsDir, { recursive: true }); } catch { /* the clone says what failed */ }
    try {
      await cloneRepository({ repo, token, projectsDir });
    } catch (e) {
      try { rmSync(target, { recursive: true, force: true }); } catch { /* a partial clone is best-effort removed */ }
      if (e?.code === 'ENOENT') return error(res, 400, 'Git is not installed on this computer.');
      if (e?.timeout) return error(res, 400, 'The clone took too long and was stopped.');
      if (e?.stderr) return error(res, 400, cloneFailure(e.stderr, { hasToken: !!token }));
      return error(res, 400, e?.message ?? 'The repository could not be cloned.');
    }
    const ws = { id: `ws_${Math.random().toString(36).slice(2, 8)}`, name: repo.name, path: target, repo: `${repo.owner}/${repo.repo}` };
    workspaces.push(ws);
    saveWorkspaces();
    return json(res, 200, ws);
  }

  return false;
}
