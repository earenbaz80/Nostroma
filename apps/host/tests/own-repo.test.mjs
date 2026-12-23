/**
 * P6.1: repository understanding helpers. Tests cover .gitignore-aware walking (nested rules,
 * directory patterns, negations, anchoring and default skipped folders) and nested instruction
 * discovery without reading nested contents into the prompt.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  findNestedInstructionFiles, isIgnoredPath, nearestNestedInstruction, walkRepoFiles,
} from '../server/agent/own-repo.mjs';

function project(t, files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'nostroma-repo-'));
  t.after(() => { try { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, ...rel.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

test('own repo: .gitignore skips files, directories, anchored patterns and honors later negations', t => {
  const root = project(t, {
    '.gitignore': [
      '# generated output',
      'dist/',
      '*.log',
      '!important.log',
      'generated/**',
      '/root-only.txt',
      'nested/*.tmp',
      'build/',
      '',
    ].join('\n'),
    'src/app.js': 'app\n',
    'src/app.log': 'log\n',
    'src/important.log': 'keep log\n',
    'dist/bundle.js': 'decoy\n',
    'generated/a.js': 'generated decoy\n',
    'root-only.txt': 'ignored at root\n',
    'sub/root-only.txt': 'kept in subfolder\n',
    'nested/drop.tmp': 'drop\n',
    'nested/keep.txt': 'keep\n',
    'sub/nested/keep.tmp': 'keep tmp outside nested rule\n',
    'build/tool.js': 'build decoy\n',
    'node_modules/pkg/index.js': 'dependency\n',
    '.git/config': '[core]\n',
  });

  const listed = walkRepoFiles(root, root).files.map(file => file.rel);
  assert.deepEqual(listed, [
    '.gitignore',
    'nested/keep.txt',
    'src/app.js',
    'src/important.log',
    'sub/nested/keep.tmp',
    'sub/root-only.txt',
  ]);
  assert.equal(isIgnoredPath(root, 'src/app.log'), true);
  assert.equal(isIgnoredPath(root, 'src/important.log'), false);
  assert.equal(isIgnoredPath(root, 'dist', true), true);
  assert.equal(isIgnoredPath(root, 'sub/root-only.txt'), false);
});

test('own repo: a nested .gitignore only applies inside its folder and negation wins there', t => {
  const root = project(t, {
    '.gitignore': '*.tmp\n',
    'pkg/.gitignore': '*.secret\n!keep.secret\nlocal.tmp\n',
    'top.tmp': 'ignored\n',
    'pkg/a.tmp': 'ignored by parent\n',
    'pkg/a.secret': 'ignored by nested file\n',
    'pkg/keep.secret': 'kept\n',
    'pkg/nested/b.secret': 'ignored inside pkg\n',
    'other/b.secret': 'not ignored outside pkg\n',
    'pkg/nested/c.tmp': 'ignored by parent\n',
  });

  const all = walkRepoFiles(root, root).files.map(file => file.rel);
  assert.deepEqual(all, [
    '.gitignore',
    'other/b.secret',
    'pkg/.gitignore',
    'pkg/keep.secret',
  ]);

  // Starting a search in a subfolder still sees ancestor .gitignore files.
  const pkgOnly = walkRepoFiles(root, join(root, 'pkg'), { relBase: 'pkg' }).files.map(file => file.rel);
  assert.deepEqual(pkgOnly, ['pkg/.gitignore', 'pkg/keep.secret']);
});

test('own repo: nested instruction paths are listed without root files, ignored folders or contents', t => {
  const root = project(t, {
    '.gitignore': 'ignored/\n',
    'AGENTS.md': 'ROOT-INSTRUCTIONS\n',
    'CLAUDE.md': 'ROOT-CLAUDE\n',
    'packages/app/AGENTS.md': 'APP-INSTRUCTIONS\n',
    'packages/app/CLAUDE.md': 'APP-CLAUDE\n',
    'packages/app/src/main.js': 'main\n',
    'packages/lib/nested/CLAUDE.md': 'LIB-CLAUDE\n',
    'packages/lib/nested/code.js': 'code\n',
    'ignored/AGENTS.md': 'IGNORED-INSTRUCTIONS\n',
    'node_modules/pkg/AGENTS.md': 'DEPENDENCY-INSTRUCTIONS\n',
  });

  const found = findNestedInstructionFiles(root);
  assert.deepEqual(found.files, [
    'packages/app/AGENTS.md',
    'packages/app/CLAUDE.md',
    'packages/lib/nested/CLAUDE.md',
  ]);
  assert.equal(found.total, 3);
  assert.equal(found.truncated, false);

  const limited = findNestedInstructionFiles(root, { limit: 1 });
  assert.deepEqual(limited.files, ['packages/app/AGENTS.md']);
  assert.equal(limited.total, 3);
  assert.equal(limited.truncated, true);

  assert.equal(nearestNestedInstruction(root, 'packages/app/src/main.js'), 'packages/app/AGENTS.md');
  assert.equal(nearestNestedInstruction(root, 'packages/lib/nested/code.js'), 'packages/lib/nested/CLAUDE.md');
  assert.equal(nearestNestedInstruction(root, 'AGENTS.md'), null);
  assert.equal(nearestNestedInstruction(root, 'packages/app/AGENTS.md'), null);
  assert.equal(nearestNestedInstruction(root, 'outside/file.js'), null);
});
