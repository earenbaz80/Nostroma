import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const text = existsSync('PR.md') ? readFileSync('PR.md', 'utf8').replace(/\r\n/g, '\n').trim() : '';
assert.ok(text.length > 0, 'PR.md is missing or empty');
const lines = text.split('\n');
const title = lines[0].trim();
assert.match(
  title,
  /^\[(Engine|GUI|TUI|Benchmark|Docs|Other)\] [A-Za-z0-9]/,
  'the title must start with its area in square brackets, then a short description',
);
const labels = ['Problem and result:', 'Approach:', 'Validation:', 'Passed:', 'Failed:', 'Not run:', 'Limits:'];
for (const label of labels) {
  const line = lines.find(entry => entry.trim().startsWith(label));
  assert.ok(line, `PR.md is missing the "${label}" line`);
  if (label === 'Validation:') continue;
  const value = line.trim().slice(label.length).trim();
  assert.ok(value.length >= 3, `"${label}" needs real content, not an empty line`);
  assert.ok(!/^<.*>$/.test(value), `"${label}" still has an example placeholder`);
}
assert.doesNotMatch(text, /<[^<>\n]+>/, 'PR.md still has example placeholders');
console.log('PR.md follows CONTRIBUTING.md');
