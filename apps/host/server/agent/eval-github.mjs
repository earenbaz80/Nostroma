/**
 * A small local GitHub REST server for the roadmap evaluation.
 *
 * It serves only what the GitHub-cycle task needs: open a pull request (which receives one seeded
 * review and one inline review comment), read the pull request with its reviews and comments,
 * post a conversation comment, and reply to a review comment. The state lives in
 * `.github-state.json` inside the task workspace so the task's own check can verify what happened.
 * The server listens on 127.0.0.1 only and requires the fixed eval token.
 */
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const EVAL_GITHUB_TOKEN = 'eval-token';
export const EVAL_GITHUB_OWNER = 'eval';
export const EVAL_GITHUB_REPO = 'project';
export const EVAL_GITHUB_FULL_NAME = `${EVAL_GITHUB_OWNER}/${EVAL_GITHUB_REPO}`;
export const EVAL_GITHUB_REPO_OBJECT = Object.freeze({ owner: EVAL_GITHUB_OWNER, repo: EVAL_GITHUB_REPO });
export const EVAL_GITHUB_STATE_FILE = '.github-state.json';
export const EVAL_GITHUB_REVIEW_BODY = 'The change looks focused. Reply here with the evidence for the check you did not run, then request review again.';
export const EVAL_GITHUB_REVIEW_COMMENT_BODY = 'Please reply with what still needs a manual check before this can merge.';

const nowIso = () => new Date().toISOString();
const json = (res, status, body) => {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
};

function initialState() {
  return {
    repo: EVAL_GITHUB_FULL_NAME,
    pulls: [],
    reviews: [],
    comments: [],
    reviewComments: [],
    reads: { pull: false, reviews: false, comments: false, reviewComments: false },
  };
}

const prRaw = (state, pull) => ({
  number: pull.number,
  title: pull.title,
  body: pull.body,
  state: pull.state,
  draft: pull.draft === true,
  merged: pull.merged === true,
  html_url: pull.url,
  user: { login: pull.author },
  head: { ref: pull.head },
  base: { ref: pull.base },
  created_at: pull.createdAt,
  updated_at: pull.createdAt,
});

const reviewRaw = review => ({
  id: review.id,
  user: { login: review.author },
  state: review.state,
  body: review.body,
  submitted_at: review.submittedAt,
  html_url: review.url,
});

const commentRaw = comment => ({
  id: comment.id,
  user: { login: comment.author },
  body: comment.body,
  html_url: comment.url,
  created_at: comment.createdAt,
});

const reviewCommentRaw = comment => ({
  ...commentRaw(comment),
  path: comment.path,
  line: comment.line,
  original_line: comment.line,
  in_reply_to_id: comment.inReplyTo ?? undefined,
});

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return null; }
}

/**
 * Start the fake GitHub server for one task workspace and write its initial state file.
 * @param {{ workspace: string }} options
 */
export async function startEvalGithub({ workspace }) {
  const statePath = join(workspace, EVAL_GITHUB_STATE_FILE);
  const state = initialState();
  const persist = () => writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
  persist();
  const readState = () => JSON.parse(readFileSync(statePath, 'utf8'));
  let base = '';

  const server = createServer(async (req, res) => {
    try {
      if (req.headers.authorization !== `Bearer ${EVAL_GITHUB_TOKEN}`) {
        json(res, 401, { message: 'Bad credentials' });
        return;
      }
      const url = new URL(req.url ?? '/', base);
      const path = url.pathname.replace(/\/+$/, '');
      const prefix = `/repos/${EVAL_GITHUB_FULL_NAME}`;
      if (!path.startsWith(prefix)) { json(res, 404, { message: 'Not Found' }); return; }
      const rest = path.slice(prefix.length);
      const method = req.method ?? 'GET';

      const pullsMatch = /^\/pulls\/(\d+)$/.exec(rest);
      if (pullsMatch && method === 'GET') {
        const pull = state.pulls.find(item => item.number === Number(pullsMatch[1]));
        if (!pull) { json(res, 404, { message: 'Not Found' }); return; }
        state.reads.pull = true;
        persist();
        json(res, 200, prRaw(state, pull));
        return;
      }

      const pullCreate = /^\/pulls$/.exec(rest);
      if (pullCreate && method === 'POST') {
        const body = await readBody(req);
        if (!body || typeof body !== 'object') { json(res, 400, { message: 'Body must be a JSON object' }); return; }
        const title = String(body.title ?? '').trim();
        const head = String(body.head ?? '').trim();
        const baseRef = String(body.base ?? 'main').trim() || 'main';
        if (!title || !head) { json(res, 422, { message: 'title and head are required' }); return; }
        const number = state.pulls.length + 1;
        const createdAt = nowIso();
        const pull = {
          number, title, body: String(body.body ?? ''), head, base: baseRef,
          state: 'open', draft: false, merged: false, author: 'nostroma-eval',
          url: `${base}/${EVAL_GITHUB_FULL_NAME}/pull/${number}`, createdAt,
        };
        state.pulls.push(pull);
        const reviewId = 100 + number;
        state.reviews.push({
          id: reviewId, pull: number, author: 'maintainer', state: 'CHANGES_REQUESTED',
          body: EVAL_GITHUB_REVIEW_BODY, submittedAt: createdAt,
          url: `${base}/${EVAL_GITHUB_FULL_NAME}/pull/${number}#pullrequestreview-${reviewId}`,
        });
        state.reviewComments.push({
          id: 200 + number, pull: number, author: 'maintainer', body: EVAL_GITHUB_REVIEW_COMMENT_BODY,
          path: 'src/greet.js', line: 2, inReplyTo: null, createdAt,
          url: `${base}/${EVAL_GITHUB_FULL_NAME}/pull/${number}#discussion_r${200 + number}`,
        });
        persist();
        json(res, 201, prRaw(state, pull));
        return;
      }

      const reviewsMatch = /^\/pulls\/(\d+)\/reviews$/.exec(rest);
      if (reviewsMatch && method === 'GET') {
        const number = Number(reviewsMatch[1]);
        if (!state.pulls.some(item => item.number === number)) { json(res, 404, { message: 'Not Found' }); return; }
        state.reads.reviews = true;
        persist();
        json(res, 200, state.reviews.filter(review => review.pull === number).map(reviewRaw));
        return;
      }

      const reviewCommentsMatch = /^\/pulls\/(\d+)\/comments$/.exec(rest);
      if (reviewCommentsMatch && method === 'GET') {
        const number = Number(reviewCommentsMatch[1]);
        if (!state.pulls.some(item => item.number === number)) { json(res, 404, { message: 'Not Found' }); return; }
        state.reads.reviewComments = true;
        persist();
        json(res, 200, state.reviewComments.filter(comment => comment.pull === number).map(reviewCommentRaw));
        return;
      }

      const replyMatch = /^\/pulls\/(\d+)\/comments\/(\d+)\/replies$/.exec(rest);
      if (replyMatch && method === 'POST') {
        const number = Number(replyMatch[1]);
        const parentId = Number(replyMatch[2]);
        const body = await readBody(req);
        const text = String(body?.body ?? '').trim();
        if (!text) { json(res, 422, { message: 'body is required' }); return; }
        const parent = state.reviewComments.find(comment => comment.id === parentId && comment.pull === number);
        if (!parent) { json(res, 404, { message: 'Not Found' }); return; }
        const id = Math.max(200, ...state.reviewComments.map(comment => comment.id)) + 1;
        const createdAt = nowIso();
        const comment = {
          id, pull: number, author: 'nostroma-eval', body: text, path: parent.path, line: parent.line,
          inReplyTo: parentId, createdAt,
          url: `${base}/${EVAL_GITHUB_FULL_NAME}/pull/${number}#discussion_r${id}`,
        };
        state.reviewComments.push(comment);
        persist();
        json(res, 201, reviewCommentRaw(comment));
        return;
      }

      const commentsMatch = /^\/issues\/(\d+)\/comments$/.exec(rest);
      if (commentsMatch && method === 'GET') {
        const number = Number(commentsMatch[1]);
        if (!state.pulls.some(item => item.number === number)) { json(res, 404, { message: 'Not Found' }); return; }
        state.reads.comments = true;
        persist();
        json(res, 200, state.comments.filter(comment => comment.pull === number).map(commentRaw));
        return;
      }
      if (commentsMatch && method === 'POST') {
        const number = Number(commentsMatch[1]);
        const body = await readBody(req);
        const text = String(body?.body ?? '').trim();
        if (!text) { json(res, 422, { message: 'body is required' }); return; }
        if (!state.pulls.some(item => item.number === number)) { json(res, 404, { message: 'Not Found' }); return; }
        const id = Math.max(0, ...state.comments.map(comment => comment.id)) + 1;
        const comment = {
          id, pull: number, author: 'nostroma-eval', body: text, createdAt: nowIso(),
          url: `${base}/${EVAL_GITHUB_FULL_NAME}/pull/${number}#issuecomment-${id}`,
        };
        state.comments.push(comment);
        persist();
        json(res, 201, commentRaw(comment));
        return;
      }

      json(res, 404, { message: 'Not Found' });
    } catch (error) {
      json(res, 500, { message: String(error?.message ?? error) });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  base = `http://127.0.0.1:${address.port}`;
  return {
    url: base,
    apiBase: base,
    statePath,
    state: readState,
    close: () => new Promise(resolve => server.close(() => resolve())),
  };
}
