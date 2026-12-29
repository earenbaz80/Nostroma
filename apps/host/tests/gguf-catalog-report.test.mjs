/** The Report step of the GGUF catalog workflow (.github/scripts/gguf-catalog-report.cjs), with a mocked GitHub client. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const report = require('../../../.github/scripts/gguf-catalog-report.cjs');
const TITLE = '[Other] Curated GGUF catalog differs from Hugging Face';
const RUN = 'https://github.com/o/r/actions/runs/42';

function harness({ exit, output = 'OK   a/b:C\nFAIL a/b:C\n1 problem(s) found; nothing was changed.', open = [] }) {
  const dir = mkdtempSync(join(tmpdir(), 'gguf-report-'));
  writeFileSync(join(dir, 'gguf-catalog-verify.txt'), output, 'utf8');
  const calls = [];
  const github = { rest: { issues: {
    listForRepo: async (args) => { calls.push(['list', args]); return { data: open }; },
    createComment: async (args) => calls.push(['comment', args]),
    create: async (args) => calls.push(['create', args]),
    update: async (args) => calls.push(['update', args]),
  } } };
  const context = { serverUrl: 'https://github.com', repo: { owner: 'o', repo: 'r' }, runId: 42 };
  const notices = [];
  const core = { notice: (text) => notices.push(text) };
  const env = { VERIFY_EXIT: String(exit), RUNNER_TEMP: dir };
  return {
    run: () => report({ github, context, core, env }),
    calls, notices,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('exit 0 writes nothing when no catalog issue is open', async () => {
  const h = harness({ exit: 0 });
  await h.run();
  assert.deepEqual(h.calls.map(call => call[0]), ['list']);
  h.cleanup();
});

test('exit 0 comments on and closes every open catalog issue, and leaves pull requests and other issues alone', async () => {
  const h = harness({ exit: 0, open: [
    { number: 7, title: TITLE },
    { number: 8, title: TITLE, pull_request: {} },
    { number: 9, title: 'Other' },
  ] });
  await h.run();
  const comments = h.calls.filter(call => call[0] === 'comment').map(call => call[1]);
  const updates = h.calls.filter(call => call[0] === 'update').map(call => call[1]);
  assert.equal(comments.length, 1);
  assert.equal(comments[0].issue_number, 7);
  assert.equal(comments[0].body, `Every curated entry matches Hugging Face again (${RUN}). Closing this issue.`);
  assert.deepEqual(updates, [{ owner: 'o', repo: 'r', issue_number: 7, state: 'closed' }]);
  h.cleanup();
});

test('exit 1 opens the issue with the verify output when none is open', async () => {
  const h = harness({ exit: 1 });
  await h.run();
  const created = h.calls.find(call => call[0] === 'create')?.[1];
  assert.ok(created, 'the issue is created');
  assert.equal(created.title, TITLE);
  assert.ok(created.body.includes(`found a difference with Hugging Face (${RUN})`));
  assert.ok(created.body.includes('OK   a/b:C\nFAIL a/b:C\n1 problem(s) found; nothing was changed.'));
  assert.equal(h.calls.some(call => call[0] === 'comment'), false);
  h.cleanup();
});

test('exit 1 comments on the open issue instead of opening another one', async () => {
  const h = harness({ exit: 1, open: [{ number: 36, title: TITLE }] });
  await h.run();
  assert.equal(h.calls.some(call => call[0] === 'create'), false);
  const comments = h.calls.filter(call => call[0] === 'comment').map(call => call[1]);
  assert.equal(comments.length, 1);
  assert.equal(comments[0].issue_number, 36);
  assert.ok(comments[0].body.includes('1 problem(s) found; nothing was changed.'));
  h.cleanup();
});

test('exit 2 (Hugging Face did not answer) leaves the open issue alone and only leaves a notice', async () => {
  const h = harness({ exit: 2, open: [{ number: 36, title: TITLE }] });
  await h.run();
  assert.equal(h.calls.some(call => ['create', 'comment', 'update'].includes(call[0])), false);
  assert.equal(h.notices.length, 1);
  assert.match(h.notices[0], /no issue was opened or changed/);
  h.cleanup();
});
