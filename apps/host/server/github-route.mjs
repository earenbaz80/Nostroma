import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { cloneFailure, parseRepo } from './github-repo.mjs';
import { cloneRepository, githubStatus } from './github-clone.mjs';
import { GithubError, githubAccount, githubRepositories } from './github-api.mjs';
import { createProjectRepository, linkProject } from './github-project.mjs';
import { error, json, readBody } from './util.mjs';

/** The paths this module answers. */
export const matchGithub = path => path === '/api/github'
  || path === '/api/github/repos'
  || path === '/api/github/projects'
  || path === '/api/workspaces/github';

export async function handleGithub({ req, res, method, path, store, workspaces, saveWorkspaces, projectsDir }) {
  /* --- GitHub -------------------------------------------------------------
     The token is checked against github.com once, when it is saved, so a bad
     one is refused there instead of surfacing later as a failed clone. */
  if (path === '/api/github' && method === 'GET') return json(res, 200, githubStatus(store));

  if (path === '/api/github' && method === 'POST') {
    const token = String((await readBody(req)).token ?? '').trim();
    if (!token) return error(res, 400, 'Paste a GitHub token first.');
    try {
      const account = await githubAccount(token);
      store.update({ github: { token, ...account } });
    } catch (e) {
      if (e instanceof GithubError) return error(res, 400, e.message);
      return error(res, 400, 'Nostroma could not reach github.com. Check your connection and try again.');
    }
    return json(res, 200, githubStatus(store));
  }

  if (path === '/api/github' && method === 'DELETE') {
    store.update({ github: null });
    return json(res, 200, githubStatus(store));
  }

  /* The account's own repositories, for choosing a project to clone or link. */
  if (path === '/api/github/repos' && method === 'GET') {
    const token = store.get().github?.token ?? '';
    if (!token) return error(res, 400, 'Connect GitHub first.');
    try {
      return json(res, 200, { repos: await githubRepositories(token) });
    } catch (e) {
      return error(res, e instanceof GithubError ? e.status : 400, e?.message ?? 'GitHub could not list the repositories.');
    }
  }

  /* Link a folder to an existing repository, or create a repository for a folder
     and push its first commit. The token never leaves the host. */
  if (path === '/api/github/projects' && method === 'POST') {
    const body = await readBody(req);
    const ws = workspaces.find(w => w.id === String(body.workspaceId ?? ''));
    if (!ws) return error(res, 404, 'That workspace is not in your list.');
    const token = store.get().github?.token ?? '';
    if (!token) return error(res, 400, 'Connect GitHub first.');
    const mode = body.mode === 'create' ? 'create' : 'link';
    try {
      if (mode === 'create') {
        const created = await createProjectRepository({
          cwd: ws.path,
          token,
          login: store.get().github?.login ?? '',
          name: body.name,
          private: body.private !== false,
          description: body.description,
        });
        ws.repo = created.repo.fullName;
        saveWorkspaces();
        return json(res, 200, { repo: created.repo, branch: created.branch, workspace: ws });
      }
      const repo = parseRepo(body.repo);
      if (!repo) return error(res, 400, 'Type a repository as owner/name, or paste its github.com address.');
      const linked = await linkProject(ws.path, repo);
      ws.repo = `${repo.owner}/${repo.repo}`;
      saveWorkspaces();
      return json(res, 200, { repo: { fullName: ws.repo, url: `https://github.com/${ws.repo}` }, initialized: linked.initialized, workspace: ws });
    } catch (e) {
      return error(res, e instanceof GithubError ? e.status : 400, e?.message ?? 'GitHub could not prepare that project.');
    }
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
