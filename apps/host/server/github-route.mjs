import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { cloneFailure, parseRepo } from './github-repo.mjs';
import { cloneRepository, githubStatus } from './github-clone.mjs';
import { GithubError, githubAccount, githubRepositories } from './github-api.mjs';
import { createProjectRepository, linkProject } from './github-project.mjs';
import { normalizeClientId, pollAccessToken, requestDeviceCode } from './github-connect.mjs';
import { error, json, readBody } from './util.mjs';

/** The paths this module answers. */
export const matchGithub = path => path === '/api/github'
  || path === '/api/github/connect'
  || path === '/api/github/oauth'
  || path === '/api/github/repos'
  || path === '/api/github/projects'
  || path === '/api/workspaces/github';

/** One device-flow sign-in per profile. The device code stays here, never in the page. */
const signIns = new Map();

/** The client ID saved in Settings, else the one the person who built the app set for everyone. */
export function configuredGithubClientId(store, env = process.env) {
  const saved = String(store.get()?.githubOAuthClientId ?? '').trim();
  return saved || String(env.NOSTROMA_GITHUB_CLIENT_ID ?? '').trim();
}

/** What Settings shows: the client ID is public, the client secret is never part of this. */
export function githubOAuthStatus(store, env = process.env) {
  const clientId = configuredGithubClientId(store, env);
  return { clientId, configured: !!clientId };
}

/** The page's copy of a pending sign-in: no device code, and no token. */
function pendingSignIn(entry, now) {
  return {
    status: 'pending',
    userCode: entry.userCode,
    verificationUri: entry.verificationUri,
    expiresIn: Math.max(0, Math.ceil((entry.expiresAt - now) / 1000)),
    retryAfter: Math.max(1, Math.ceil((entry.nextPollAt - now) / 1000)),
  };
}

/** One plain sentence for the page, with the next step where there is one. */
function oauthFailure(e) {
  if (e?.code === 'no-client-id') return 'Add the client ID of your GitHub OAuth App in Settings first.';
  if (e?.code === 'bad-client-id') return 'GitHub did not accept that OAuth App client ID. Check it and try again.';
  if (e?.code === 'device-flow-disabled') return 'Device Flow is not enabled for this OAuth App. Enable it in the OAuth App settings and try again.';
  if (e?.code === 'unreachable') return 'Nostroma could not reach github.com. Check your connection and try again.';
  if (e?.code === 'timeout') return 'GitHub did not answer in time. Try again.';
  if (e?.code === 'denied') return 'GitHub cancelled the sign-in.';
  if (e?.code === 'expired') return 'The GitHub sign-in code expired. Connect again.';
  if (e instanceof GithubError) return e.message;
  if (typeof e?.message === 'string' && e.message) return e.message;
  return 'Nostroma could not finish the GitHub sign-in. Try again.';
}

export async function handleGithub({
  req, res, method, path, store, workspaces, saveWorkspaces, projectsDir,
  account = githubAccount, startOauth = requestDeviceCode, pollOauth = pollAccessToken,
  env = process.env, now = () => Date.now(),
}) {
  /* --- GitHub -------------------------------------------------------------
     The token is checked against github.com once, when it is saved, so a bad
     one is refused there instead of surfacing later as a failed clone. */
  if (path === '/api/github' && method === 'GET') return json(res, 200, githubStatus(store));

  /* The OAuth App's client ID. It is public and belongs to this profile; the
     client secret is not used by the device flow and is never asked for. */
  if (path === '/api/github/oauth' && method === 'GET') return json(res, 200, githubOAuthStatus(store, env));

  if (path === '/api/github/oauth' && method === 'POST') {
    let clientId;
    try { clientId = normalizeClientId((await readBody(req)).clientId); }
    catch (e) { return error(res, 400, oauthFailure(e)); }
    const profileId = store.PROFILES.describe().running;
    store.update({ githubOAuthClientId: clientId || null });
    signIns.delete(profileId);
    return json(res, 200, githubOAuthStatus(store, env));
  }

  /* Start a device-flow sign-in. GitHub gives a short code for the person and
     a device code for this host; only the short code goes back to the page. */
  if (path === '/api/github/connect' && method === 'POST') {
    const profileId = store.PROFILES.describe().running;
    const clientId = configuredGithubClientId(store, env);
    if (!clientId) return error(res, 400, oauthFailure({ code: 'no-client-id' }));

    const existing = signIns.get(profileId);
    if (existing && existing.clientId === clientId && now() < existing.expiresAt) {
      return json(res, 200, pendingSignIn(existing, now()));
    }
    signIns.delete(profileId);

    try {
      const started = await startOauth({ clientId });
      if (!started?.deviceCode || !started?.userCode || !started?.verificationUri) {
        throw Object.assign(new Error('GitHub did not send a sign-in code. Try again.'), { code: 'bad-answer' });
      }
      const expiresIn = Math.max(60, Math.min(1800, Number(started.expiresIn) || 900));
      const interval = Math.max(5, Math.min(60, Number(started.interval) || 5));
      const entry = {
        clientId,
        deviceCode: String(started.deviceCode),
        userCode: String(started.userCode),
        verificationUri: String(started.verificationUri),
        expiresAt: now() + expiresIn * 1000,
        interval,
        nextPollAt: now() + interval * 1000,
        polling: false,
      };
      signIns.set(profileId, entry);
      return json(res, 200, pendingSignIn(entry, now()));
    } catch (e) {
      const status = e?.code === 'unreachable' || e?.code === 'timeout' ? 502 : 400;
      return error(res, status, oauthFailure(e));
    }
  }

  /* One poll of a pending sign-in. The page asks again after `retryAfter`; the
     host does not touch GitHub more often than the interval GitHub gave it. */
  if (path === '/api/github/connect' && method === 'GET') {
    const profileId = store.PROFILES.describe().running;
    const entry = signIns.get(profileId);
    if (!entry) return json(res, 200, { status: 'idle' });
    if (now() >= entry.expiresAt) {
      signIns.delete(profileId);
      return json(res, 200, { status: 'expired' });
    }
    if (entry.polling || now() < entry.nextPollAt) return json(res, 200, pendingSignIn(entry, now()));

    entry.polling = true;
    try {
      const polled = await pollOauth({ clientId: entry.clientId, deviceCode: entry.deviceCode });
      if (polled?.pending) {
        entry.interval = Math.min(60, polled.slowDown ? entry.interval + 5 : Math.max(entry.interval, Number(polled.interval) || entry.interval));
        entry.nextPollAt = now() + entry.interval * 1000;
        return json(res, 200, pendingSignIn(entry, now()));
      }
      if (!polled?.token) {
        throw Object.assign(new Error('GitHub did not return a token. Try again.'), { code: 'no-token' });
      }
      let who;
      try { who = await account(polled.token); }
      catch (e) { signIns.delete(profileId); throw e; }
      store.update({ github: { token: polled.token, ...who, method: 'oauth' } });
      signIns.delete(profileId);
      return json(res, 200, { status: 'connected', ...githubStatus(store) });
    } catch (e) {
      if (e?.code === 'denied') {
        signIns.delete(profileId);
        return json(res, 200, { status: 'denied' });
      }
      if (e?.code === 'expired') {
        signIns.delete(profileId);
        return json(res, 200, { status: 'expired' });
      }
      if (e?.code === 'unreachable' || e?.code === 'timeout') {
        entry.nextPollAt = now() + entry.interval * 1000;
        return error(res, 502, oauthFailure(e));
      }
      if (['bad-client-id', 'device-flow-disabled', 'no-token', 'bad-answer'].includes(e?.code)) signIns.delete(profileId);
      return error(res, 400, oauthFailure(e));
    } finally {
      entry.polling = false;
    }
  }

  if (path === '/api/github' && method === 'POST') {
    const token = String((await readBody(req)).token ?? '').trim();
    if (!token) return error(res, 400, 'Paste a GitHub token first.');
    try {
      const account = await githubAccount(token);
      signIns.delete(store.PROFILES.describe().running);
      store.update({ github: { token, ...account } });
    } catch (e) {
      if (e instanceof GithubError) return error(res, 400, e.message);
      return error(res, 400, 'Nostroma could not reach github.com. Check your connection and try again.');
    }
    return json(res, 200, githubStatus(store));
  }

  if (path === '/api/github' && method === 'DELETE') {
    signIns.delete(store.PROFILES.describe().running);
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
