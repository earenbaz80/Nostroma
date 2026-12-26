/**
 * Safe edits: LF patches against CRLF files, line numbers copied from read, precise fuzzy
 * fallbacks with a unique match, BOM/line-ending preservation, and strict JSON refusal.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createFileTools } from '../server/agent/own-tools-fs.mjs';
import { BOM, applyPreciseEdit, prepareWriteContent, stripReadGutter } from '../server/agent/own-file-edit.mjs';

function project(t, files = {}) {
  const base = mkdtempSync(join(tmpdir(), 'nostroma-edit-'));
  t.after(() => { try { rmSync(base, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  const workspace = join(base, 'project');
  mkdirSync(workspace, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const full = join(workspace, ...rel.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  const tools = createFileTools();
  const call = async (name, args, extra = {}) => {
    const tool = tools.find(item => item.name === name);
    return tool.execute(args, { workspace, sessionId: 'edit-session', ...extra });
  };
  return { workspace, call };
}

test('file edits: an LF patch edits a CRLF file and keeps CRLF', async t => {
  const { workspace, call } = project(t, { 'src/a.js': 'const a = 1;\r\nconst b = 2;\r\nconst c = 3;\r\n' });
  const file = join(workspace, 'src', 'a.js');
  const read = await call('read', { file_path: 'src/a.js' });
  assert.equal(read.content, '1\tconst a = 1;\n2\tconst b = 2;\n3\tconst c = 3;');
  await call('read', { file_path: 'src/a.js' });
  const result = await call('edit', { file_path: 'src/a.js', old_string: 'const b = 2;\nconst c = 3;', new_string: 'const b = 20;\nconst c = 30;' });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.replacements, 1);
  assert.equal(readFileSync(file, 'utf8'), 'const a = 1;\r\nconst b = 20;\r\nconst c = 30;\r\n');
});

test('file edits: line numbers copied from read are accepted, including the pagination footer', async t => {
  const { workspace, call } = project(t, { 'src/a.js': 'const a = 1;\nconst b = 2;\n' });
  await call('read', { file_path: 'src/a.js' });
  const result = await call('edit', {
    file_path: 'src/a.js',
    old_string: '1\tconst a = 1;\n2\tconst b = 2;\n[Showing lines 1-2 of 2. Call read with offset=3.]',
    new_string: '1\tconst a = 10;\n2\tconst b = 20;',
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(readFileSync(join(workspace, 'src', 'a.js'), 'utf8'), 'const a = 10;\nconst b = 20;\n');
});

test('file edits: precise fallbacks need one unique match; ambiguity never edits', async t => {
  const { workspace, call } = project(t, {
    'space.js': 'const   value  =  1;\n',
    'amb.js': '  foo  \n  bar  \n  foo  \n  bar  \n',
    'esc.js': 'line1\nline2\n',
  });
  await call('read', { file_path: 'space.js' });
  const spaced = await call('edit', { file_path: 'space.js', old_string: 'const value = 1;', new_string: 'const value = 2;' });
  assert.equal(spaced.ok, true, JSON.stringify(spaced));
  assert.equal(readFileSync(join(workspace, 'space.js'), 'utf8'), 'const value = 2;\n');

  await call('read', { file_path: 'amb.js' });
  const ambiguous = await call('edit', { file_path: 'amb.js', old_string: 'foo\nbar', new_string: 'baz' });
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.error.code, 'edit_multiple_matches');
  assert.equal(readFileSync(join(workspace, 'amb.js'), 'utf8'), '  foo  \n  bar  \n  foo  \n  bar  \n');

  await call('read', { file_path: 'esc.js' });
  const escaped = await call('edit', { file_path: 'esc.js', old_string: 'line1\\nline2', new_string: 'line1\nchanged' });
  assert.equal(escaped.ok, true, JSON.stringify(escaped));
  assert.equal(readFileSync(join(workspace, 'esc.js'), 'utf8'), 'line1\nchanged\n');
});

test('file edits: BOM and CRLF stay on write and edit, and read hides the BOM', async t => {
  const original = '\uFEFFfirst\r\nsecond\r\n';
  const { workspace, call } = project(t, { 'bom.txt': original });
  const file = join(workspace, 'bom.txt');
  const read = await call('read', { file_path: 'bom.txt' });
  assert.equal(read.content.startsWith('1\tfirst'), true, 'the BOM is not shown as line text');
  const edit = await call('edit', { file_path: 'bom.txt', old_string: 'second', new_string: 'changed' });
  assert.equal(edit.ok, true, JSON.stringify(edit));
  assert.equal(readFileSync(file, 'utf8'), '\uFEFFfirst\r\nchanged\r\n');

  await call('read', { file_path: 'bom.txt' });
  const write = await call('write', { file_path: 'bom.txt', content: 'one\ntwo\n' });
  assert.equal(write.ok, true, JSON.stringify(write));
  assert.equal(readFileSync(file, 'utf8'), '\uFEFFone\r\ntwo\r\n');
  assert.deepEqual(prepareWriteContent('a\nb\n', 'old\r\n'), { text: 'a\r\nb\r\n', bom: false, eol: '\r\n' });
  assert.equal(stripReadGutter('1\ta\n2\tb'), 'a\nb');
  assert.equal(stripReadGutter('1\tkeep\nplain'), '1\tkeep\nplain');
});

test('file edits: precise edits handle overlaps, replace_all, mixed EOL, BOM and Unicode uniquely', () => {
  const overlap = applyPreciseEdit('aaaa', 'aa', 'b', { replaceAll: true });
  assert.equal(overlap.text, 'bb');
  assert.equal(overlap.replacements, 2);
  assert.throws(() => applyPreciseEdit('aaaa', 'aa', 'b'), error => error.code === 'edit_multiple_matches' && error.count === 2);
  assert.throws(() => applyPreciseEdit('abc', 'zzz', 'q'), error => error.code === 'edit_no_match');
  assert.throws(() => applyPreciseEdit('abc', '', 'q'), error => error.code === 'invalid_arguments');

  const mixed = 'one\r\ntwo\nthree\r\n';
  const exactMixed = applyPreciseEdit(mixed, 'two\nthree', 'TWO\nTHREE');
  assert.equal(exactMixed.strategy, 'exact');
  assert.equal(exactMixed.text, 'one\r\nTWO\r\nTHREE\r\n');
  const eolEdit = applyPreciseEdit('one\r\ntwo\r\nthree\r\n', 'two\nthree', 'TWO\nTHREE');
  assert.equal(eolEdit.strategy, 'eol');
  assert.equal(eolEdit.text, 'one\r\nTWO\r\nTHREE\r\n');

  const unicode = applyPreciseEdit('const café = "😀";\n', 'café', 'té');
  assert.equal(unicode.text, 'const té = "😀";\n');
  assert.equal(prepareWriteContent('x\n', `${BOM}old\r\n`).text, `${BOM}x\r\n`);

  for (let i = 0; i < 20; i++) {
    const token = `TOKEN-${i}`;
    const result = applyPreciseEdit(`head ${token} tail\n`, token, `NEW-${i}`, { replaceAll: true });
    assert.equal(result.text, `head NEW-${i} tail\n`);
    assert.equal(result.replacements, 1);
  }
});

test('file edits: strict JSON is refused before disk changes, while JSONC files still write', async t => {
  const { workspace, call } = project(t, {
    'package.json': '{"name":"demo"}\n',
    'data.json': '{"a":1}\n',
    'tsconfig.json': '{\n  // comment\n  "compilerOptions": {}\n}\n',
  });
  await call('read', { file_path: 'package.json' });
  const badWrite = await call('write', { file_path: 'package.json', content: '{"name": "demo",}' });
  assert.equal(badWrite.ok, false);
  assert.equal(badWrite.error.code, 'invalid_json');
  assert.equal(readFileSync(join(workspace, 'package.json'), 'utf8'), '{"name":"demo"}\n');

  await call('read', { file_path: 'data.json' });
  const badEdit = await call('edit', { file_path: 'data.json', old_string: '"a":1', new_string: '"a":' });
  assert.equal(badEdit.ok, false);
  assert.equal(badEdit.error.code, 'invalid_json');
  assert.equal(readFileSync(join(workspace, 'data.json'), 'utf8'), '{"a":1}\n');

  const fresh = await call('write', { file_path: 'new.json', content: '{bad}' });
  assert.equal(fresh.error.code, 'invalid_json');

  await call('read', { file_path: 'tsconfig.json' });
  const jsonc = await call('write', { file_path: 'tsconfig.json', content: '{\n  // still a comment\n  "compilerOptions": { "strict": true }\n}\n' });
  assert.equal(jsonc.ok, true, JSON.stringify(jsonc));
  assert.match(readFileSync(join(workspace, 'tsconfig.json'), 'utf8'), /still a comment/);

  assert.equal(applyPreciseEdit('alpha\n', 'alpha', 'beta').text, 'beta\n');
});
