/** GitHub's REST answers, mapped into the shapes the settings and the agent use. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GithubError,
  githubAccount,
  githubCreatePullRequest,
  githubCreateRepository,
  githubIssue,
  githubIssues,
  githubRepositories,
  githubRequest,
} from '../server/github-api.mjs';

const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('the account and its repositories keep only the fields the app uses', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    if (url.endsWith('/user')) return answer({ login: 'ada', name: 'Ada Lovelace', email: 'ada@example.com' });
    return answer([{ id: 1, name: 'notes', full_name: 'ada/notes', private: true, default_branch: 'main', clone_url: 'https://github.com/ada/notes.git', html_url: 'https://github.com/ada/notes', owner: { login: 'ada' } }]);
  };
  assert.deepEqual(await githubAccount('secret', { fetchImpl }), { login: 'ada', name: 'Ada Lovelace', email: 'ada@example.com' });
  const repos = await githubRepositories('secret', { fetchImpl });
  assert.equal(repos[0].fullName, 'ada/notes');
  assert.equal(repos[0].private, true);
  assert.match(seen[1].url, /affiliation=owner,collaborator,organization_member/);
  assert.equal(seen[0].init.headers.authorization, 'Bearer secret');
});

test('creating a repository sends the name, privacy and no invented README', async () => {
  let body = null;
  const fetchImpl = async (_url, init) => {
    body = JSON.parse(init.body);
    return answer({ id: 2, name: body.name, full_name: `ada/${body.name}`, private: body.private, clone_url: 'https://github.com/ada/new.git', owner: { login: 'ada' } }, 201);
  };
  const repo = await githubCreateRepository('secret', { name: 'new', private: true, description: 'A project' }, { fetchImpl });
  assert.deepEqual(body, { name: 'new', private: true, description: 'A project', auto_init: false });
  assert.equal(repo.fullName, 'ada/new');
  await assert.rejects(() => githubCreateRepository('secret', { name: 'not a repo' }, { fetchImpl }), /letters, numbers/);
});

test('issues leave pull requests out and one issue brings its comments', async () => {
  const fetchImpl = async url => {
    if (url.includes('/comments')) return answer([{ user: { login: 'grace' }, body: 'I can reproduce it.', created_at: '2026-12-02' }]);
    if (/\/issues\/7$/.test(url)) return answer({ number: 7, title: 'Crash on start', state: 'open', body: 'It closes.', user: { login: 'ada' }, comments: 1 });
    return answer([
      { number: 7, title: 'Crash on start', state: 'open', user: { login: 'ada' }, labels: [{ name: 'bug' }], comments: 1 },
      { number: 8, title: 'A pull request', state: 'open', user: { login: 'ada' }, pull_request: {} },
    ]);
  };
  const list = await githubIssues('secret', { owner: 'ada', repo: 'notes' }, {}, { fetchImpl });
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].labels, ['bug']);
  const one = await githubIssue('secret', { owner: 'ada', repo: 'notes' }, 7, { fetchImpl });
  assert.equal(one.commentsList[0].author, 'grace');
  assert.match(one.commentsList[0].body, /reproduce/);
});

test('a pull request is opened on the named branches and its address comes back', async () => {
  let body = null;
  const fetchImpl = async (_url, init) => {
    body = JSON.parse(init.body);
    return answer({ number: 12, title: body.title, html_url: 'https://github.com/ada/notes/pull/12', state: 'open', head: { ref: body.head }, base: { ref: body.base } }, 201);
  };
  const pull = await githubCreatePullRequest('secret', { owner: 'ada', repo: 'notes' }, { title: 'Fix start', body: 'Closes #7', head: 'fix-start', base: 'main' }, { fetchImpl });
  assert.deepEqual(body, { title: 'Fix start', body: 'Closes #7', head: 'fix-start', base: 'main' });
  assert.equal(pull.url, 'https://github.com/ada/notes/pull/12');
  assert.equal(pull.head, 'fix-start');
});

test('GitHub’s own refusal becomes a sentence with the status kept for the caller', async () => {
  const fetchImpl = async () => answer({ message: 'Resource not accessible by personal access token' }, 403);
  await assert.rejects(
    () => githubRequest('secret', '/user', { fetchImpl }),
    error => error instanceof GithubError && error.status === 403 && /Resource not accessible/.test(error.message),
  );
});
