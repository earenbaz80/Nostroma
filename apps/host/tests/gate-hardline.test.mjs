/**
 * Safety floor and protected instruction files: the floor holds in every mode, quoted prose
 * still runs, and AGENTS.md / CLAUDE.md cannot be changed in Bypass or without approval.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  adjudicate, hardFloorDecision, protectedInstructionPath, protectedInstructionTarget, PROTECTED_BYPASS_REASON,
} from '../server/agent/gate-policy.mjs';
import { createFileTools } from '../server/agent/own-tools-fs.mjs';

const shell = command => ({ name: 'bash', arguments: { command } });
const write = file_path => ({ name: 'write', arguments: { file_path, content: 'new' } });
const edit = file_path => ({ name: 'edit', arguments: { file_path, old_string: 'old', new_string: 'new' } });
const encoded = text => Buffer.from(text, 'utf16le').toString('base64');

test('safety floor: catastrophic shell commands are refused in Manual, Plan and Bypass', () => {
  const commands = [
    'rm -rf /', 'rm -rf /*', 'rm -fr /home', 'rm -rf ~', 'rm -rf $HOME', 'rm -rf "${HOME}"',
    'rm -rf /etc', 'rm -rf /usr/*', 'mkfs.ext4 /dev/sda1', 'dd if=/dev/zero of=/dev/sda',
    'kill -9 -1', 'shutdown -h now', 'reboot', 'systemctl poweroff', 'init 0',
    'cat image.raw > /dev/sda', ':(){ :|:& };:',
    'rm -rf C:\\', 'rm -rf C:/*', 'Remove-Item -Recurse -Force C:\\', 'rd /s /q C:\\',
    'Format-Volume -DriveLetter D', 'Clear-Disk -Number 1', 'format.com D:',
    'Stop-Computer -Force', 'Restart-Computer',
    'find / -delete', 'xargs rm -rf /', 'rm -rf /tmp/../etc', 'busybox rm -rf /',
    'bash <<< "rm -rf /"', 'python -c "import shutil; shutil.rmtree(chr(47))"',
    'node -e "require(\'fs\').rmSync(\'/\', { recursive: true })"',
  ];
  for (const command of commands) {
    const floor = hardFloorDecision(shell(command));
    assert.ok(floor, `blocked: ${command}`);
    assert.equal(floor.action, 'deny');
    assert.equal(floor.hardline, true);
    for (const mode of ['manual', 'plan', 'bypass']) {
      const decision = adjudicate({ mode, exec: shell(command) });
      assert.equal(decision.action, 'deny', `${mode}: ${command}`);
      assert.match(decision.reason, /Blocked in every mode/);
    }
  }
});

test('safety floor: wrappers are scanned, quoted prose and ordinary deletes still run', () => {
  for (const command of [
    "bash -c 'rm -rf /'", 'sh -lc "rm -rf ~"', 'eval "rm -rf /"',
    'pwsh -NoProfile -Command "Remove-Item -Recurse -Force C:\\"',
    `powershell -EncodedCommand ${encoded('Remove-Item -Recurse C:\\')}`,
    'cmd /c rd /s /q C:\\',
    'echo ok && rm -rf /',
  ]) assert.ok(hardFloorDecision(shell(command)), `wrapper blocked: ${command}`);

  for (const command of [
    'git commit -m "rm -rf /"', 'echo "shutdown now"', "printf '%s' ':(){ :|:& };:'",
    'pwsh -Command "Write-Host \'Remove-Item -Recurse C:\\\'"',
    'rm -rf dist', 'rm -rf /tmp/build', 'rm -rf C:\\build', 'Remove-Item -Recurse .\\build',
    'Remove-Item -Recurse C:\\Users\\me\\cache', 'kill 1234', 'git status',
  ]) assert.equal(hardFloorDecision(shell(command)), null, `allowed: ${command}`);
});

test('protected files: AGENTS.md and CLAUDE.md ask in Manual and are refused in Bypass', () => {
  assert.equal(protectedInstructionPath('AGENTS.md'), 'AGENTS.md');
  assert.equal(protectedInstructionPath('packages/app/Claude.MD'), 'Claude.MD');
  assert.equal(protectedInstructionPath('AGENTS.md:stream'), 'AGENTS.md');
  assert.equal(protectedInstructionPath('notes/agents.md.txt'), null);
  assert.equal(protectedInstructionTarget({ name: 'write', arguments: { file_path: 'C:\\repo\\AGENTS.md' } }), 'AGENTS.md');
  assert.equal(protectedInstructionTarget(shell('echo hi > sub/CLAUDE.md')), 'CLAUDE.md');
  assert.equal(protectedInstructionTarget(shell('cat AGENTS.md')), null, 'reading stays look-only');

  for (const exec of [
    write('AGENTS.md'), edit('packages/app/CLAUDE.md'), shell('echo new > AGENTS.md'), shell('Set-Content CLAUDE.md -Value new'),
    shell('python -c "open(AGENTS.md, w).write(x)"'),
    shell('node -e "require(\'fs\').writeFileSync(\'AGENTS.md\', x)"'),
    shell('echo new > AGENTS.md:stream'),
  ]) {
    const asked = adjudicate({ mode: 'manual', exec });
    assert.equal(asked.action, 'ask', exec.name);
    assert.equal(asked.protected, true);
    assert.match(asked.reason, /protected instruction file/);
    const bypass = adjudicate({ mode: 'bypass', exec });
    assert.equal(bypass.action, 'deny');
    assert.match(bypass.reason, /does not run in Bypass/);
    assert.equal(adjudicate({ mode: 'plan', exec }).action, 'deny');
    assert.equal(adjudicate({ mode: 'manual', exec, canAsk: false }).action, 'deny');
  }
  assert.match(PROTECTED_BYPASS_REASON('AGENTS.md'), /Switch to Manual/);
  assert.equal(adjudicate({ mode: 'bypass', exec: shell('cat AGENTS.md') }).action, 'allow');
  assert.equal(adjudicate({ mode: 'bypass', exec: shell('git commit -m "docs: AGENTS.md"') }).action, 'allow');
  assert.equal(adjudicate({ mode: 'bypass', exec: shell('echo AGENTS.md') }).action, 'allow');
});

test('protected files: the file tool refuses an unapproved write and accepts the approved flag', async t => {
  const base = mkdtempSync(join(tmpdir(), 'nostroma-protected-'));
  t.after(() => { try { rmSync(base, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  mkdirSync(join(base, 'sub'), { recursive: true });
  writeFileSync(join(base, 'AGENTS.md'), 'old\n');
  writeFileSync(join(base, 'sub', 'CLAUDE.md'), 'old\n');
  const tools = createFileTools();
  const call = async (name, args, extra = {}) => {
    const tool = tools.find(item => item.name === name);
    return tool.execute(args, { workspace: base, sessionId: 'protected-session', ...extra });
  };

  const refused = await call('write', { file_path: 'AGENTS.md', content: 'new\n' });
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, 'protected_instruction');
  assert.equal(readFileSync(join(base, 'AGENTS.md'), 'utf8'), 'old\n');
  const refusedStream = await call('write', { file_path: 'AGENTS.md:stream', content: 'new\n' });
  assert.equal(refusedStream.ok, false);
  assert.ok(['protected_instruction', 'invalid_path'].includes(refusedStream.error.code), 'a named stream path is refused before any write');

  await call('read', { file_path: 'sub/CLAUDE.md' });
  const refusedEdit = await call('edit', { file_path: 'sub/CLAUDE.md', old_string: 'old', new_string: 'new' });
  assert.equal(refusedEdit.ok, false);
  assert.equal(refusedEdit.error.code, 'protected_instruction');
  assert.equal(readFileSync(join(base, 'sub', 'CLAUDE.md'), 'utf8'), 'old\n');

  await call('read', { file_path: 'AGENTS.md' });
  const approvedWrite = await call('write', { file_path: 'AGENTS.md', content: 'new\n' }, { protectedWriteApproved: true });
  assert.equal(approvedWrite.ok, true);
  assert.equal(readFileSync(join(base, 'AGENTS.md'), 'utf8'), 'new\n');
  await call('read', { file_path: 'sub/CLAUDE.md' });
  const approvedEdit = await call('edit', { file_path: 'sub/CLAUDE.md', old_string: 'old', new_string: 'new' }, { protectedWriteApproved: true });
  assert.equal(approvedEdit.ok, true);
  assert.equal(readFileSync(join(base, 'sub', 'CLAUDE.md'), 'utf8'), 'new\n');
});
