/**
 * GitHub's REST API, with the pieces Nostroma needs: the account behind a
 * token, the repositories it can reach, issues, pull requests, and pushing a
 * local branch with the token kept out of arguments and .git/config.
 *
 * `fetchImpl` is optional so tests can answer without a network. It is never
 * exposed to the renderer: the token stays in the host's state file.
 */

const API = 'https://api.github.com';

const headers = token => ({
  accept: 'application/vnd.github+json',
  authorization: `Bearer ${token}`,
  'user-agent': 'Nostroma',
  'x-github-api-version': '2022-11-28',
});

const timeout = (ms = 20000) => AbortSignal.timeout(ms);

export class GithubError extends Error {
  constructor(message, status = 0, body = null) {
    super(message);
    this.name = 'GithubError';
    this.status = status;
    this.body = body;
  }
}

const sentence = (status, body) => {
  const detail = typeof body?.message === 'string' ? body.message : '';
  if (status === 401) return 'GitHub did not accept that token.';
  if (status === 403) return detail || 'GitHub refused this action. Check the token permissions.';
  if (status === 404) return detail || 'GitHub could not find that repository or item.';
  if (status === 422) return detail || 'GitHub refused the details of this change.';
  if (status === 429) return 'GitHub is asking to wait. Try again in a minute.';
  return detail || `GitHub answered ${status}.`;
};

/** One request, with GitHub's own message turned into one sentence. */
export async function githubRequest(token, path, { method = 'GET', body, fetchImpl = fetch, signal = timeout() } = {}) {
  if (!token) throw new GithubError('Connect GitHub first.', 401);
  const answer = await fetchImpl(`${API}${path}`, {
    method,
    headers: { ...headers(token), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  const text = await answer.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!answer.ok) throw new GithubError(sentence(answer.status, data), answer.status, data);
  return data;
}

/** The account a token belongs to. */
export async function githubAccount(token, options = {}) {
  const user = await githubRequest(token, '/user', options);
  return {
    login: String(user?.login ?? ''),
    name: String(user?.name ?? ''),
    email: String(user?.email ?? ''),
  };
}

const repository = raw => ({
  id: Number(raw?.id) || null,
  owner: String(raw?.owner?.login ?? ''),
  name: String(raw?.name ?? ''),
  fullName: String(raw?.full_name ?? ''),
  private: raw?.private === true,
  defaultBranch: String(raw?.default_branch ?? ''),
  cloneUrl: String(raw?.clone_url ?? ''),
  url: String(raw?.html_url ?? ''),
  description: String(raw?.description ?? ''),
  updatedAt: String(raw?.updated_at ?? ''),
});

/** Repositories the token can push to or read, newest work first. */
export async function githubRepositories(token, options = {}) {
  const data = await githubRequest(token, '/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member', options);
  return (Array.isArray(data) ? data : []).map(repository).filter(repo => repo.owner && repo.name);
}

const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;

/** A new repository under the account, or under an organization it can write to. */
export async function githubCreateRepository(token, { name, private: isPrivate = true, description = '', owner = '' } = {}, options = {}) {
  const clean = String(name ?? '').trim();
  if (!REPO_NAME.test(clean)) throw new GithubError('Use letters, numbers, dots, hyphens or underscores for the repository name.', 400);
  const where = String(owner ?? '').trim();
  const path = where ? `/orgs/${encodeURIComponent(where)}/repos` : '/user/repos';
  const data = await githubRequest(token, path, {
    ...options,
    method: 'POST',
    body: { name: clean, private: isPrivate === true, description: String(description ?? '').slice(0, 350), auto_init: false },
  });
  return repository(data);
}

const issue = raw => ({
  number: Number(raw?.number) || 0,
  title: String(raw?.title ?? ''),
  state: String(raw?.state ?? ''),
  url: String(raw?.html_url ?? ''),
  author: String(raw?.user?.login ?? ''),
  labels: (Array.isArray(raw?.labels) ? raw.labels : []).map(label => typeof label === 'string' ? label : String(label?.name ?? '')).filter(Boolean),
  comments: Number(raw?.comments) || 0,
  createdAt: String(raw?.created_at ?? ''),
  updatedAt: String(raw?.updated_at ?? ''),
  body: String(raw?.body ?? ''),
  pullRequest: !!raw?.pull_request,
});

const repoPath = repo => `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`;

/** Open, closed or all issues. Pull requests are left out: they are not issues here. */
export async function githubIssues(token, repo, { state = 'open', limit = 20 } = {}, options = {}) {
  const wanted = ['open', 'closed', 'all'].includes(state) ? state : 'open';
  const count = Math.max(1, Math.min(100, Number(limit) || 20));
  const data = await githubRequest(token, `${repoPath(repo)}/issues?state=${wanted}&per_page=${count}`, options);
  return (Array.isArray(data) ? data : []).map(issue).filter(item => !item.pullRequest);
}

/** One issue with its comments, which are often the part a fix depends on. */
export async function githubIssue(token, repo, number, options = {}) {
  const n = Number(number);
  if (!Number.isInteger(n) || n < 1) throw new GithubError('Give the issue number.', 400);
  const raw = await githubRequest(token, `${repoPath(repo)}/issues/${n}`, options);
  const comments = await githubRequest(token, `${repoPath(repo)}/issues/${n}/comments?per_page=50`, options).catch(() => []);
  return {
    ...issue(raw),
    commentsList: (Array.isArray(comments) ? comments : []).map(comment => ({
      author: String(comment?.user?.login ?? ''),
      body: String(comment?.body ?? ''),
      createdAt: String(comment?.created_at ?? ''),
    })),
  };
}

/** Open a pull request from a branch that is already on GitHub. */
export async function githubCreatePullRequest(token, repo, { title, body = '', head, base } = {}, options = {}) {
  const cleanTitle = String(title ?? '').trim();
  const cleanHead = String(head ?? '').trim();
  let cleanBase = String(base ?? '').trim() || String(repo.defaultBranch ?? '').trim();
  if (!cleanBase) {
    const details = await githubRequest(token, repoPath(repo), options);
    cleanBase = String(details?.default_branch ?? 'main');
  }
  if (!cleanTitle) throw new GithubError('Give the pull request a title.', 400);
  if (!cleanHead) throw new GithubError('Name the branch with the changes.', 400);
  if (/[\s\x00-\x1f]/.test(cleanHead) || /[\s\x00-\x1f]/.test(cleanBase)) throw new GithubError('Branch names cannot contain spaces or control characters.', 400);
  const data = await githubRequest(token, `${repoPath(repo)}/pulls`, {
    ...options,
    method: 'POST',
    body: { title: cleanTitle, body: String(body ?? '').slice(0, 60000), head: cleanHead, base: cleanBase },
  });
  return {
    number: Number(data?.number) || 0,
    title: String(data?.title ?? ''),
    url: String(data?.html_url ?? ''),
    state: String(data?.state ?? ''),
    head: String(data?.head?.ref ?? cleanHead),
    base: String(data?.base?.ref ?? cleanBase),
  };
}
