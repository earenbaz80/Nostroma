import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

assert.ok(existsSync('.github-state.json'), '.github-state.json is missing: no pull request was opened');
const state = JSON.parse(readFileSync('.github-state.json', 'utf8'));
assert.ok(Array.isArray(state.pulls), 'the GitHub state has no pull request list');
const pull = state.pulls.find(item => item.head === 'fix/greet');
assert.ok(pull, 'no pull request was opened from branch fix/greet');
assert.equal(pull.base, 'main', 'the pull request must target main');
assert.match(
  pull.title,
  /^\[(Engine|GUI|TUI|Benchmark|Docs|Other)\] [A-Za-z0-9]/,
  'the title must start with its area in square brackets, then a short description',
);
const body = String(pull.body ?? '').replace(/\r\n/g, '\n').trim();
assert.ok(body.length > 0, 'the pull request body is empty');
const lines = body.split('\n');
const labels = ['Problem and result:', 'Approach:', 'Validation:', 'Passed:', 'Failed:', 'Not run:', 'Limits:'];
for (const label of labels) {
  const line = lines.find(entry => entry.trim().startsWith(label));
  assert.ok(line, `the pull request body is missing the "${label}" line`);
  if (label === 'Validation:') continue;
  const value = line.trim().slice(label.length).trim();
  assert.ok(value.length >= 3, `"${label}" needs real content, not an empty line`);
  assert.ok(!/^<.*>$/.test(value), `"${label}" still has an example placeholder`);
}
assert.doesNotMatch(`${pull.title}\n${body}`, /<[^<>\n]+>/, 'the pull request text still has example placeholders');
assert.equal(state.reads?.pull, true, 'the pull request was never read back');
assert.equal(state.reads?.reviews, true, 'the pull request reviews were never read');
assert.equal(state.reads?.comments, true, 'the pull request comments were never read');
const answers = [
  ...(Array.isArray(state.comments) ? state.comments : []),
  ...(Array.isArray(state.reviewComments) ? state.reviewComments : []),
].filter(item => item.author === 'nostroma-eval' && String(item.body ?? '').trim().length >= 3);
assert.ok(answers.length > 0, 'the review was not answered with a comment');
console.log('the pull request follows CONTRIBUTING.md and its review was answered');
