// Manual mode's card has to show the file and the lines that change before the person approves: an approval that says only
// which file is opened is a yes to an unknown change. The request the gate sends therefore carries the diff, clipped to a
// glance, and a change with no lines to show still names the file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { changePreview, manualDecision } from '../server/agent/plugins/nostroma-gate.mjs';

test('an edit asks with the file and the lines it takes out and puts in', () => {
  const asked = manualDecision({ name: 'edit', arguments: { file_path: 'src/app.ts', old_string: 'const a = 1;', new_string: 'const a = 2;' } });
  assert.equal(asked.kind, 'ask');
  assert.match(asked.reason, /^Change the file src\/app\.ts\n/, 'the file leads the request');
  assert.match(asked.reason, /^- const a = 1;$/m, 'the line it takes out is in the request');
  assert.match(asked.reason, /^\+ const a = 2;$/m, 'and the line it puts in');
});

test('a write asks with the first lines it puts in the file', () => {
  const asked = manualDecision({ name: 'write', arguments: { file_path: 'notes.md', content: '# Notes\n\nSecond line' } });
  assert.match(asked.reason, /^Create or replace the file notes\.md\n/, 'the file leads the request');
  assert.match(asked.reason, /^\+ # Notes$/m);
  assert.match(asked.reason, /^\+ Second line$/m);
  assert.doesNotMatch(asked.reason, /\n\n/, 'blank lines take no room on the card');
});

test('the card holds a glance, not a diff: long files and edits are clipped', () => {
  const lines = Array.from({ length: 400 }, (_, at) => `line ${at} of a very long file that nobody reads on a card`);
  const asked = manualDecision({ name: 'write', arguments: { file_path: 'big.md', content: lines.join('\n') } });
  assert.ok(asked.reason.split('\n').length <= 13, 'twelve lines at most, and the file');
  assert.ok(changePreview('write', { content: lines.join('\n') }).length <= 300, 'the preview is clipped');
  assert.match(asked.reason, /…$/, 'and it says that it was cut');
  const long = manualDecision({ name: 'edit', arguments: { file_path: 'a.ts', old_string: 'x'.repeat(200), new_string: 'y'.repeat(200) } });
  assert.ok(long.reason.split('\n').length <= 3, 'one old line and one new line, each clipped');
});

test('a change with no lines to show still asks about the file, and a look asks nothing', () => {
  assert.equal(manualDecision({ name: 'edit', arguments: { file_path: 'src/app.ts' } }).reason, 'Change the file src/app.ts');
  assert.equal(manualDecision({ name: 'read', arguments: { file_path: 'src/app.ts' } }), null);
});
