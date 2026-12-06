// Settings -> Tools -> Project instructions: the row says whether the project has AGENTS.md or CLAUDE.md and how much
// each weighs, so a person who turned the switch on knows what the agent will read (and that a large file is cut at 64 KB).
// The host reads sizes only, in a workspace it knows; the panel draws them beside the switch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { INSTRUCTIONS_MAX_BYTES, INSTRUCTION_FILES, projectInstructions } from '../server/agent/project-instructions.mjs';

const root = resolve(import.meta.dirname, '..');

test('the project instruction files and their sizes are read from the folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-instructions-'));
  try {
    writeFileSync(join(dir, 'AGENTS.md'), 'a'.repeat(1234));
    writeFileSync(join(dir, 'CLAUDE.md'), 'b'.repeat(INSTRUCTIONS_MAX_BYTES + 5));
    writeFileSync(join(dir, 'README.md'), 'not instructions');
    const found = projectInstructions(dir);
    assert.equal(found.folder, dir);
    assert.deepEqual(found.files.map(f => [f.name, f.bytes, f.clipped]), [['AGENTS.md', 1234, false], ['CLAUDE.md', INSTRUCTIONS_MAX_BYTES + 5, true]], 'only the two files the agent reads, with their sizes and the cap');
    assert.deepEqual(INSTRUCTION_FILES, ['AGENTS.md', 'CLAUDE.md'], 'the same order the agent reads them in');
    assert.equal(INSTRUCTIONS_MAX_BYTES, 65536, 'the cap the profile gives the plugin');
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); }
});

test('a folder with neither file, and no folder at all, say so with an empty list', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-instructions-'));
  try {
    assert.deepEqual(projectInstructions(dir), { folder: dir, files: [] }, 'a project with neither file');
    assert.deepEqual(projectInstructions(null), { folder: null, files: [] }, 'no project open');
    assert.deepEqual(projectInstructions(''), { folder: null, files: [] }, 'an empty folder is no folder');
    assert.deepEqual(projectInstructions(join(dir, 'missing')), { folder: join(dir, 'missing'), files: [] }, 'a folder that is gone reads as empty');
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); }
});

test('the host serves the sizes for a workspace it knows, and the panel draws them beside the switch', () => {
  const host = readFileSync(join(root, 'server', 'index.mjs'), 'utf8');
  assert.match(host, /path === '\/api\/agent\/instructions' && method === 'GET'/, 'the host serves the row');
  assert.match(host, /workspaces\.find\(w => w\.id === id\)[\s\S]{0,200}?projectInstructions\(workspace\?\.path \?\? null\)/, 'reads only a workspace it knows, never a folder from the request');
  const panel = readFileSync(join(root, 'src', 'components', 'SettingsTools.tsx'), 'utf8');
  assert.match(panel, /api\.get<InstructionsFound>\(`\/api\/agent\/instructions\?workspace=\$\{encodeURIComponent\(activeWorkspace\)\}`\)/, 'the panel asks for the project the chat has open');
  assert.match(panel, /data-project-instructions/, 'and draws the answer beside the switch');
  assert.match(panel, /tr\('Found \{0\}\.', \[instructions\.files\.map/, 'the files and their sizes are named');
  assert.match(panel, /fileSize\(f\.bytes \/ 1024\)/, 'sizes use the app’s own size words');
  assert.match(panel, /tr\('Only the first 64 KB of \{0\} is read\.'/, 'and the cap is said when a file is larger');
  assert.match(panel, /tr\('No AGENTS\.md or CLAUDE\.md in this project\.'\)/, 'a project with neither says so');
  assert.match(panel, /tr\('Open a project folder to see its AGENTS\.md or CLAUDE\.md here\.'\)/, 'and no project says that');
});
