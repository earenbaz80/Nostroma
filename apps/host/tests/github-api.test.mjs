/** GitHub's REST answers, mapped into the shapes the settings and the agent use. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { pullRequestChecklist } from '../server/github-pr-checklist.mjs';
import {
  GithubError,
  githubAccount,
  githubCommentPullRequest,
  githubCreatePullRequest,
  githubCreateRepository,
  githubIssue,
  githubIssues,
  githubPullRequest,
  githubRepositories,
  githubRequest,
} from '../server/github-api.mjs';

const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const PR_BODY = `Problem and result: greet("Ada") ended with a period and now ends with an exclamation mark.
Approach: Change the final punctuation in src/greet.js; nothing else changes.
Validation:
  Passed: node test/verify.mjs passed after the change
  Failed: none observed
  Not run: no manual check of the greeting text
Limits: Only the final punctuation changes.`;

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

test('a pull request is opened on the named branches when its text follows CONTRIBUTING.md', async () => {
  let body = null;
  const fetchImpl = async (_url, init) => {
    body = JSON.parse(init.body);
    return answer({ number: 12, title: body.title, html_url: 'https://github.com/ada/notes/pull/12', state: 'open', head: { ref: body.head }, base: { ref: body.base } }, 201);
  };
  const title = '[Other] Fix start';
  const pull = await githubCreatePullRequest('secret', { owner: 'ada', repo: 'notes' }, { title, body: PR_BODY, head: 'fix-start', base: 'main' }, { fetchImpl });
  assert.deepEqual(body, { title, body: PR_BODY, head: 'fix-start', base: 'main' });
  assert.equal(pull.url, 'https://github.com/ada/notes/pull/12');
  assert.equal(pull.head, 'fix-start');
});

test('a pull request without the CONTRIBUTING.md checklist is refused before any request', async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return answer({}); };
  await assert.rejects(
    () => githubCreatePullRequest('secret', { owner: 'ada', repo: 'notes' }, { title: 'Fix start', body: 'Closes #7', head: 'fix-start' }, { fetchImpl }),
    error => error instanceof GithubError && error.status === 400 && /CONTRIBUTING\.md/.test(error.message) && /Problem and result:/.test(error.message),
  );
  await assert.rejects(
    () => githubCreatePullRequest('secret', { owner: 'ada', repo: 'notes' }, { title: '[Other] Fix start', body: PR_BODY.replace('no manual check', '<what you did not run>'), head: 'fix-start' }, { fetchImpl }),
    error => error instanceof GithubError && /placeholder/i.test(error.message),
  );
  assert.equal(called, false);
});

test('the checklist allows code and HTML while it still refuses placeholders', () => {
  const codeBody = PR_BODY.replace('Only the final punctuation changes.', 'Keep `Promise<void>` and <div class="greet"> markup; the result is an Array<string>.');
  assert.deepEqual(pullRequestChecklist('[Other] Fix start', codeBody), { ok: true, problems: [] });
  const fencedBody = PR_BODY.replace('Only the final punctuation changes.', 'Example:\n```js\nconst value = <T>(input: T) => input;\n```');
  assert.deepEqual(pullRequestChecklist('[Other] Fix start', fencedBody), { ok: true, problems: [] });
  const inline = pullRequestChecklist('[Other] Fix start', PR_BODY.replace('Only the final punctuation changes.', 'Hello, <name>.'));
  assert.equal(inline.ok, false);
  assert.match(inline.problems.join(' '), /placeholder/i);
  const spaced = pullRequestChecklist('[Other] Fix start', PR_BODY.replace('no manual check', '<what you did not run>'));
  assert.equal(spaced.ok, false);
  assert.match(spaced.problems.join(' '), /placeholder/i);
});

test('a pull request is read with its reviews, comments and review comments through apiBase', async () => {
  const seen = [];
  const fetchImpl = async url => {
    seen.push(url);
    if (url.endsWith('/pulls/12')) return answer({ number: 12, title: '[Other] Fix start', body: PR_BODY, state: 'open', html_url: 'https://github.com/ada/notes/pull/12', user: { login: 'ada' }, head: { ref: 'fix-start' }, base: { ref: 'main' } });
    if (url.includes('/pulls/12/reviews')) return answer([{ id: 101, user: { login: 'grace' }, state: 'CHANGES_REQUESTED', body: 'Reply with the evidence.', submitted_at: '2026-12-29T00:00:00Z', html_url: 'https://github.com/ada/notes/pull/12#review-101' }]);
    if (url.includes('/issues/12/comments')) return answer([{ id: 1, user: { login: 'ada' }, body: 'General note.', created_at: '2026-12-29T00:01:00Z', html_url: 'https://github.com/ada/notes/pull/12#comment-1' }]);
    if (url.includes('/pulls/12/comments')) return answer([{ id: 201, user: { login: 'grace' }, body: 'What is still unverified?', path: 'src/greet.js', line: 2, created_at: '2026-12-29T00:02:00Z', html_url: 'https://github.com/ada/notes/pull/12#comment-201' }]);
    return answer({});
  };
  const pull = await githubPullRequest('secret', { owner: 'ada', repo: 'notes' }, 12, { fetchImpl, apiBase: 'http://127.0.0.1:9999/' });
  assert.equal(seen.every(url => url.startsWith('http://127.0.0.1:9999/repos/ada/notes/')), true);
  assert.equal(pull.reviews[0].author, 'grace');
  assert.equal(pull.reviews[0].state, 'CHANGES_REQUESTED');
  assert.equal(pull.comments[0].body, 'General note.');
  assert.equal(pull.reviewComments[0].path, 'src/greet.js');
  assert.equal(pull.reviewComments[0].line, 2);
});

test('comments go to the issue thread and review replies go to the review comment thread', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, method: init.method, body: JSON.parse(init.body) });
    return answer({ id: 5, user: { login: 'ada' }, body: JSON.parse(init.body).body, html_url: 'https://github.com/ada/notes/pull/12#comment-5' }, 201);
  };
  const comment = await githubCommentPullRequest('secret', { owner: 'ada', repo: 'notes' }, { number: 12, body: '  Answered here.  ' }, { fetchImpl });
  assert.equal(comment.kind, 'comment');
  assert.equal(comment.replyTo, null);
  assert.equal(seen[0].url, 'https://api.github.com/repos/ada/notes/issues/12/comments');
  assert.deepEqual(seen[0].body, { body: 'Answered here.' });
  const reply = await githubCommentPullRequest('secret', { owner: 'ada', repo: 'notes' }, { number: 12, body: 'Fixed in the next push.', replyTo: 201 }, { fetchImpl, apiBase: 'http://127.0.0.1:9999' });
  assert.equal(reply.kind, 'review_reply');
  assert.equal(reply.replyTo, 201);
  assert.equal(seen[1].url, 'http://127.0.0.1:9999/repos/ada/notes/pulls/12/comments/201/replies');
  await assert.rejects(() => githubCommentPullRequest('secret', { owner: 'ada', repo: 'notes' }, { number: 12, body: '   ' }, { fetchImpl }), /Write the comment text/);
});

test('GitHub’s own refusal becomes a sentence with the status kept for the caller', async () => {
  const fetchImpl = async () => answer({ message: 'Resource not accessible by personal access token' }, 403);
  await assert.rejects(
    () => githubRequest('secret', '/user', { fetchImpl }),
    error => error instanceof GithubError && error.status === 403 && /Resource not accessible/.test(error.message),
  );
});
