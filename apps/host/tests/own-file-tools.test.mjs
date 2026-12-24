/**
 * P1.3: the own file tools. Tests cover read pagination by lines and characters, atomic writes
 * with read-before-overwrite and stale-hash refusal, unique/replace-all edits, glob/grep caps
 * and workspace confinement (traversal, outside paths, symlinks and Windows device names).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createOwnTools } from '../server/agent/own-tools.mjs';
import { createFileTools } from '../server/agent/own-tools-fs.mjs';

const sha256 = text => createHash('sha256').update(text).digest('hex');

function project(t, { files = {}, platform } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'nostroma-fs-'));
  t.after(() => { try { rmSync(base, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  const workspace = join(base, 'project');
  mkdirSync(workspace, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const full = join(workspace, ...rel.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  const registry = createOwnTools({ definitions: createFileTools({ platform }), tools: () => ({ off: new Set() }) });
  const context = { workspace, sessionId: 'session-1' };
  const call = async (name, args, extra = {}) => JSON.parse(await registry.runTool(name, args, { ...context, ...extra }));
  return { base, workspace, registry, context, call };
}

test('file tools: read returns numbered lines with line pagination and accepts the path alias', async t => {
  const { call } = project(t, {
    files: {
      'notes.txt': 'one\ntwo\nthree\nfour\nfive\n',
      'crlf.txt': 'a\r\nb\r\n',
      'empty.txt': '',
      'sub/inside.txt': 'inside\n',
    },
  });
  const all = await call('read', { file_path: 'notes.txt' });
  assert.deepEqual(all, {
    ok: true, path: 'notes.txt', offset: 1, startLine: 1, endLine: 5, totalLines: 5, returnedLines: 5,
    content: '1\tone\n2\ttwo\n3\tthree\n4\tfour\n5\tfive',
  });
  assert.equal(Object.hasOwn(all, 'nextOffset'), false);
  assert.equal(Object.hasOwn(all, 'truncated'), false);

  const middle = await call('read', { file_path: 'notes.txt', offset: 2, limit: 2 });
  assert.equal(middle.content, '2\ttwo\n3\tthree\n[Showing lines 2-3 of 5. 2 more lines. Call read with offset=4.]');
  assert.equal(middle.startLine, 2);
  assert.equal(middle.endLine, 3);
  assert.equal(middle.returnedLines, 2);
  assert.equal(middle.totalLines, 5);
  assert.equal(middle.nextOffset, 4);
  assert.equal(middle.truncated, true);
  assert.equal(Object.hasOwn(middle, 'projectHint'), false, 'project hints are off unless the instruction switch is on');

  const end = await call('read', { file_path: 'notes.txt', offset: 4, limit: 2 });
  assert.equal(end.content, '4\tfour\n5\tfive');
  assert.equal(end.startLine, 4);
  assert.equal(end.endLine, 5);
  assert.equal(Object.hasOwn(end, 'nextOffset'), false);

  const alias = await call('read', { path: 'notes.txt', offset: '2', limit: '1' });
  assert.equal(alias.content, '2\ttwo\n[Showing lines 2-2 of 5. 3 more lines. Call read with offset=3.]');
  assert.equal(alias.nextOffset, 3);

  const crlf = await call('read', { file_path: 'crlf.txt' });
  assert.equal(crlf.content, '1\ta\n2\tb');
  assert.equal(crlf.totalLines, 2);

  const empty = await call('read', { file_path: 'empty.txt' });
  assert.equal(empty.content, '');
  assert.equal(empty.startLine, null);
  assert.equal(empty.endLine, null);
  assert.equal(empty.totalLines, 0);
  assert.equal(empty.returnedLines, 0);

  assert.equal((await call('read', { file_path: 'gone.txt' })).error.code, 'file_not_found');
  assert.equal((await call('read', { file_path: 'sub' })).error.code, 'is_directory');
});

test('file tools: read caps one call by lines and by characters and continues with nextOffset', async t => {
  const lines = Array.from({ length: 220 }, (_, i) => `L${String(i + 1).padStart(4, '0')} ${'a'.repeat(194)}`);
  const { call } = project(t, { files: { 'big.txt': `${lines.join('\n')}\n` } });

  const first = await call('read', { file_path: 'big.txt' });
  assert.equal(first.ok, true);
  assert.ok(first.content.length <= 32000, 'one call never returns more than 32,000 characters');
  assert.ok(first.returnedLines > 0 && first.returnedLines < 220);
  assert.equal(first.totalLines, 220);
  assert.equal(first.truncated, true);
  assert.equal(first.nextOffset, first.returnedLines + 1);
  assert.match(first.content, new RegExp(`Call read with offset=${first.nextOffset}`));

  let offset = 1;
  let seen = 0;
  let pages = 0;
  while (offset) {
    const page = await call('read', { file_path: 'big.txt', offset, limit: 2000 });
    assert.equal(page.ok, true);
    assert.ok(page.content.length <= 32000);
    seen += page.returnedLines;
    pages += 1;
    offset = page.nextOffset ?? 0;
    assert.ok(pages < 10, 'pagination makes progress');
  }
  assert.equal(seen, 220);
  assert.ok(pages >= 2);
});

test('file tools: write creates nested files atomically and returns the verified hash', async t => {
  const { workspace, call } = project(t);
  const result = await call('write', { file_path: 'nested/dir/a.txt', content: 'hello' });
  assert.deepEqual(result, { ok: true, path: 'nested/dir/a.txt', bytes: 5, hash: sha256('hello') });
  const dir = join(workspace, 'nested', 'dir');
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'hello');
  assert.deepEqual(readdirSync(dir), ['a.txt'], 'no temporary file is left behind');
});

test('file tools: overwriting needs a prior read and an unchanged hash', async t => {
  const { workspace, call } = project(t, { files: { 'doc.txt': 'old' } });
  const target = join(workspace, 'doc.txt');

  const noRead = await call('write', { file_path: 'doc.txt', content: 'new' });
  assert.equal(noRead.ok, false);
  assert.equal(noRead.error.code, 'read_required');
  assert.equal(readFileSync(target, 'utf8'), 'old');

  await call('read', { file_path: 'doc.txt' });
  writeFileSync(target, 'external');
  const stale = await call('write', { file_path: 'doc.txt', content: 'new' });
  assert.equal(stale.ok, false);
  assert.equal(stale.error.code, 'stale_read');
  assert.equal(readFileSync(target, 'utf8'), 'external');

  await call('read', { file_path: 'doc.txt' });
  const done = await call('write', { file_path: 'doc.txt', content: 'final' });
  assert.equal(done.ok, true);
  assert.equal(done.hash, sha256('final'));
  assert.equal(readFileSync(target, 'utf8'), 'final');
  assert.deepEqual(readdirSync(workspace), ['doc.txt'], 'the atomic replace leaves no temporary file');
});

test('file tools: edit requires a unique match, supports replace_all and keeps the read state current', async t => {
  const { workspace, call } = project(t, { files: { 'code.txt': 'alpha\nbeta\nalpha\n', 'other.txt': 'alpha\n' } });
  const target = join(workspace, 'code.txt');

  assert.equal((await call('edit', { file_path: 'code.txt', old_string: 'alpha', new_string: 'gamma' })).error.code, 'read_required');
  await call('read', { file_path: 'code.txt' });

  const multiple = await call('edit', { file_path: 'code.txt', old_string: 'alpha', new_string: 'gamma' });
  assert.equal(multiple.error.code, 'edit_multiple_matches');
  assert.match(multiple.error.message, /appears 2 times/);
  assert.equal(readFileSync(target, 'utf8'), 'alpha\nbeta\nalpha\n');

  const none = await call('edit', { file_path: 'code.txt', old_string: 'missing', new_string: 'x' });
  assert.equal(none.error.code, 'edit_no_match');

  const one = await call('edit', { file_path: 'code.txt', old_string: 'beta', new_string: 'BETA' });
  assert.equal(one.ok, true);
  assert.equal(one.replacements, 1);
  assert.equal(one.hash, sha256('alpha\nBETA\nalpha\n'));
  assert.equal(readFileSync(target, 'utf8'), 'alpha\nBETA\nalpha\n');

  const all = await call('edit', { file_path: 'code.txt', old_string: 'alpha', new_string: 'gamma', replace_all: true });
  assert.equal(all.ok, true);
  assert.equal(all.replacements, 2);
  assert.equal(all.hash, sha256('gamma\nBETA\ngamma\n'));
  assert.equal(readFileSync(target, 'utf8'), 'gamma\nBETA\ngamma\n');
  assert.deepEqual(readdirSync(workspace).sort(), ['code.txt', 'other.txt']);

  const missingFile = await call('edit', { file_path: 'gone.txt', old_string: 'a', new_string: 'b' });
  assert.equal(missingFile.error.code, 'file_not_found');
  const emptyOld = await call('edit', { file_path: 'code.txt', old_string: '', new_string: 'x' });
  assert.equal(emptyOld.error.code, 'invalid_arguments');

  await call('read', { file_path: 'other.txt' });
  writeFileSync(join(workspace, 'other.txt'), 'changed outside\n');
  const staleEdit = await call('edit', { file_path: 'other.txt', old_string: 'alpha', new_string: 'beta' });
  assert.equal(staleEdit.error.code, 'stale_read');
  assert.equal(readFileSync(join(workspace, 'other.txt'), 'utf8'), 'changed outside\n');
});

test('file tools: paths outside the workspace are refused for every file tool', async t => {
  const { base, workspace, call } = project(t, { files: { 'inside.txt': 'safe\n' } });
  writeFileSync(join(base, 'secret.txt'), 'outside secret\n');

  assert.equal((await call('read', { file_path: '../secret.txt' })).error.code, 'outside_workspace');
  assert.equal((await call('read', { file_path: join(base, 'secret.txt') })).error.code, 'outside_workspace');
  assert.equal((await call('read', { file_path: join(workspace, '..', 'secret.txt') })).error.code, 'outside_workspace');

  const writeOut = await call('write', { file_path: '../evil.txt', content: 'x' });
  assert.equal(writeOut.error.code, 'outside_workspace');
  assert.equal(existsSync(join(base, 'evil.txt')), false);

  assert.equal((await call('edit', { file_path: '../secret.txt', old_string: 'a', new_string: 'b' })).error.code, 'outside_workspace');
  assert.equal((await call('glob', { pattern: '**/*', path: '..' })).error.code, 'outside_workspace');
  assert.equal((await call('grep', { pattern: 'secret', path: '..' })).error.code, 'outside_workspace');
  assert.equal((await call('read', { file_path: 'bad\0name.txt' })).error.code, 'invalid_path');
  assert.equal((await call('read', { file_path: 'inside.txt' })).ok, true);
});

test('file tools: Windows device names and alternate data streams are refused', async t => {
  const { workspace, call } = project(t, { platform: 'win32' });
  for (const bad of ['CON', 'nul', 'con.txt', 'sub/PRN', 'COM1.log', 'LPT9', 'dir/NUL.txt']) {
    const result = await call('read', { file_path: bad });
    assert.equal(result.ok, false, bad);
    assert.equal(result.error.code, 'unsafe_path', bad);
  }
  const stream = await call('write', { file_path: 'normal.txt:stream', content: 'x' });
  assert.equal(stream.ok, false);
  assert.equal(stream.error.code, 'invalid_path');
  assert.equal(existsSync(join(workspace, 'normal.txt')), false);
  const writeCon = await call('write', { file_path: 'sub/CON', content: 'x' });
  assert.equal(writeCon.error.code, 'unsafe_path');
  assert.equal(existsSync(join(workspace, 'sub')), false);
});

test('file tools: a symlink pointing outside the workspace is refused and skipped by search', async t => {
  const { base, workspace, call } = project(t, { files: { 'inside.txt': 'inside needle\n' } });
  const outside = join(base, 'outside');
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, 'secret.txt'), 'outside needle\n');
  writeFileSync(join(outside, 'escape.js'), 'outside needle\n');
  const link = join(workspace, 'link');
  try { symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (e) { t.skip(`symlinks are not available here: ${e.message}`); return; }

  assert.equal((await call('read', { file_path: 'link/secret.txt' })).error.code, 'outside_workspace');
  const writeOut = await call('write', { file_path: 'link/evil.txt', content: 'x' });
  assert.equal(writeOut.error.code, 'outside_workspace');
  assert.equal(existsSync(join(outside, 'evil.txt')), false);
  assert.equal((await call('grep', { pattern: 'needle', path: 'link' })).error.code, 'outside_workspace');

  const found = await call('glob', { pattern: '**/*' });
  assert.deepEqual(found.files, ['inside.txt'], 'the symlink is not followed or listed');
  const hits = await call('grep', { pattern: 'needle' });
  assert.equal(hits.ok, true);
  assert.deepEqual(hits.matches.split('\n'), ['inside.txt:1: inside needle']);
});

test('file tools: glob matches relative patterns and skips .git/node_modules', async t => {
  const { call } = project(t, {
    files: {
      'src/a.js': 'a\n', 'src/b.ts': 'b\n', 'src/nested/c.js': 'c\n', 'other/d.js': 'd\n',
      'README.md': 'readme\n', 'node_modules/pkg/x.js': 'x\n', '.git/config': '[core]\n',
    },
  });
  assert.deepEqual((await call('glob', { pattern: '**/*.js' })).files, ['other/d.js', 'src/a.js', 'src/nested/c.js']);
  assert.deepEqual((await call('glob', { pattern: '**/*.js', path: 'src' })).files, ['src/a.js', 'src/nested/c.js']);
  assert.deepEqual((await call('glob', { pattern: '*.md' })).files, ['README.md']);
  assert.deepEqual((await call('glob', { pattern: 'src/*.js' })).files, ['src/a.js']);
  assert.deepEqual((await call('glob', { pattern: 'src/?.js' })).files, ['src/a.js']);
  assert.equal((await call('glob', { pattern: '**/*', path: 'gone' })).error.code, 'path_not_found');
  assert.equal((await call('glob', { pattern: '**/*', path: 'README.md' })).error.code, 'not_a_directory');
  assert.equal((await call('glob', { pattern: '../*.js' })).error.code, 'invalid_glob');
  assert.equal((await call('glob', { pattern: '/src/*.js' })).error.code, 'invalid_glob');
  assert.equal((await call('glob', { pattern: '' })).error.code, 'invalid_arguments');
});

test('file tools: glob caps its answer at 1,000 sorted entries', async t => {
  const { workspace, call } = project(t);
  const many = join(workspace, 'many');
  mkdirSync(many);
  for (let i = 0; i < 1005; i++) writeFileSync(join(many, `f${String(i).padStart(4, '0')}.txt`), '');
  const result = await call('glob', { pattern: 'many/*.txt' });
  assert.equal(result.ok, true);
  assert.equal(result.count, 1000);
  assert.equal(result.files.length, 1000);
  assert.equal(result.truncated, true);
  assert.equal(result.files[0], 'many/f0000.txt');
  assert.equal(result.files[999], 'many/f0999.txt');
  assert.match(result.hint, /Narrow the pattern or path/);
});

test('file tools: grep returns path:line text with case, glob, path and result caps', async t => {
  const { call } = project(t, {
    files: {
      'a.txt': 'Hello world\nsecond line\nhello again\n',
      'b.js': 'const hello = 1;\n',
      'sub/c.txt': 'HELLO sub\n',
      'bin.dat': 'hello\0binary\n',
      'node_modules/x.js': 'hello\n',
      '.git/config': 'hello\n',
      'many.txt': Array.from({ length: 250 }, () => 'needle').join('\n'),
      'wide.txt': Array.from({ length: 8 }, () => `hit ${'x'.repeat(9995)}`).join('\n'),
    },
  });

  const plain = await call('grep', { pattern: 'hello' });
  assert.equal(plain.ok, true);
  assert.equal(plain.count, 2);
  assert.equal(plain.truncated, false);
  assert.equal(plain.matches, 'a.txt:3: hello again\nb.js:1: const hello = 1;');

  const insensitive = await call('grep', { pattern: 'hello', ignore_case: true });
  assert.equal(insensitive.count, 4);
  assert.deepEqual(insensitive.matches.split('\n'), [
    'a.txt:1: Hello world', 'a.txt:3: hello again', 'b.js:1: const hello = 1;', 'sub/c.txt:1: HELLO sub',
  ]);

  const jsOnly = await call('grep', { pattern: 'hello', ignore_case: true, glob: '*.js' });
  assert.equal(jsOnly.matches, 'b.js:1: const hello = 1;');
  const subOnly = await call('grep', { pattern: 'hello', ignore_case: true, glob: 'sub/*' });
  assert.equal(subOnly.matches, 'sub/c.txt:1: HELLO sub');
  const singleFile = await call('grep', { pattern: 'second', path: 'a.txt' });
  assert.equal(singleFile.matches, 'a.txt:2: second line');
  assert.equal((await call('grep', { pattern: 'second', path: 'gone.txt' })).error.code, 'path_not_found');
  assert.equal((await call('grep', { pattern: '[' })).error.code, 'invalid_pattern');
  assert.equal((await call('grep', { pattern: '' })).error.code, 'invalid_arguments');

  const limited = await call('grep', { pattern: 'hello', ignore_case: true, max_results: 1 });
  assert.equal(limited.count, 1);
  assert.equal(limited.truncated, true);
  assert.match(limited.hint, /Narrow the search/);
  assert.equal(limited.matches, 'a.txt:1: Hello world');

  const many = await call('grep', { pattern: 'needle' });
  assert.equal(many.count, 200);
  assert.equal(many.truncated, true);
  assert.match(many.hint, /Narrow the search/);
  assert.equal(many.matches.split('\n').length, 200);

  const wide = await call('grep', { pattern: '^hit ' });
  assert.ok(wide.matches.length <= 60000, 'grep output stays within 60,000 characters');
  assert.equal(wide.count, 5);
  assert.equal(wide.truncated, true);
  assert.ok(wide.matches.split('\n').every(line => line.startsWith('wide.txt:')));
});

test('file tools: glob and grep follow .gitignore and expose next-step hints', async t => {
  const { call } = project(t, {
    files: {
      '.gitignore': 'dist/\n*.log\n!keep.log\n',
      'src/app.js': 'needle app\n',
      'src/keep.log': 'needle keep\n',
      'src/debug.log': 'needle debug\n',
      'dist/app.js': 'needle decoy\n',
      'packages/a/.gitignore': '*.secret\n',
      'packages/a/hidden.secret': 'needle hidden\n',
      'packages/a/shown.txt': 'needle shown\n',
    },
  });
  assert.deepEqual((await call('glob', { pattern: '**/*.js' })).files, ['src/app.js']);
  assert.deepEqual((await call('glob', { pattern: '**/*.log' })).files, ['src/keep.log']);
  const hits = await call('grep', { pattern: 'needle' });
  assert.equal(hits.ok, true);
  assert.deepEqual(hits.matches.split('\n'), [
    'packages/a/shown.txt:1: needle shown',
    'src/app.js:1: needle app',
    'src/keep.log:1: needle keep',
  ]);
});

test('file tools: read points to a nested instruction file only when project instructions are on', async t => {
  const { call } = project(t, {
    files: {
      '.gitignore': 'ignored/\n',
      'AGENTS.md': 'root rules\n',
      'packages/app/AGENTS.md': 'app rules\n',
      'packages/app/src/x.js': 'x\n',
      'ignored/AGENTS.md': 'ignored rules\n',
      'ignored/file.js': 'ignored\n',
    },
  });
  const off = await call('read', { file_path: 'packages/app/src/x.js' });
  assert.equal(Object.hasOwn(off, 'projectHint'), false);

  const on = await call('read', { file_path: 'packages/app/src/x.js' }, { projectInstructions: true });
  assert.equal(on.ok, true);
  assert.equal(on.instructionFile, 'packages/app/AGENTS.md');
  assert.match(on.projectHint, /Read that file before changing files here/);

  const rootFile = await call('read', { file_path: 'AGENTS.md' }, { projectInstructions: true });
  assert.equal(Object.hasOwn(rootFile, 'projectHint'), false);
  const nestedFile = await call('read', { file_path: 'packages/app/AGENTS.md' }, { projectInstructions: true });
  assert.equal(Object.hasOwn(nestedFile, 'projectHint'), false);
  const ignoredFile = await call('read', { file_path: 'ignored/file.js' }, { projectInstructions: true });
  assert.equal(Object.hasOwn(ignoredFile, 'projectHint'), false);
});

test('file tools: the edit schema asks for old_string copied from the latest read and closed delimiters', t => {
  const { registry, workspace } = project(t);
  const schema = registry.openAiSchemas({ workspace, sessionId: 'session-1' })
    .find(tool => tool.function.name === 'edit');
  assert.match(schema.function.description, /latest read result/);
  assert.match(schema.function.description, /parenthesis, bracket, brace, quote and backtick/);
  const fields = schema.function.parameters.properties;
  assert.match(fields.old_string.description, /latest read result/);
  assert.match(fields.new_string.description, /backtick/);
});

test('file tools: a missing workspace is a readable tool error', async t => {
  const { base, call } = project(t);
  const noFolder = await call('glob', { pattern: '**/*' }, { workspace: '' });
  assert.equal(noFolder.ok, false);
  assert.equal(noFolder.error.code, 'no_workspace');
  const gone = await call('read', { file_path: 'a.txt' }, { workspace: join(base, 'missing') });
  assert.equal(gone.ok, false);
  assert.equal(gone.error.code, 'no_workspace');
});
