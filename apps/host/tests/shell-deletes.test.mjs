/** The shell-change detector: the paths the gate must copy before a command removes or overwrites a file. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { shellDeleteTargets } from '../server/shell-deletes.mjs';

test('the detector finds the files removed, moved, cleaned or found by common shell commands', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'nostroma-shell-targets-'));
  try {
    const at = (...parts) => resolve(cwd, ...parts);
    assert.deepEqual(shellDeleteTargets('rm note.txt', cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets('rm -rf "old notes"', cwd), [at('old notes')]);
    assert.deepEqual(shellDeleteTargets('cd sub && rm a.txt', cwd), [at('sub', 'a.txt')]);
    assert.deepEqual(shellDeleteTargets('Remove-Item -LiteralPath "a b.txt"', cwd), [at('a b.txt')]);
    assert.deepEqual(shellDeleteTargets('Remove-Item -Recurse -Force build', cwd), [at('build')]);
    assert.deepEqual(shellDeleteTargets('sudo -u alice rm -rf build', cwd), [at('build')]);
    assert.deepEqual(shellDeleteTargets('env KEEP=1 rm note.txt', cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets('nice -n 10 rm note.txt', cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets('(rm note.txt)', cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets('rm "report (final)"', cwd), [at('report (final)')], 'a quoted closing parenthesis is part of the file name');
    assert.deepEqual(shellDeleteTargets('(rm "report (final)")', cwd), [at('report (final)')], 'the group bracket still closes after a quoted name');
    assert.deepEqual(shellDeleteTargets('then rm note.txt', cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets('& Remove-Item note.txt', cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets('gio trash note.txt', cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets('command -v rm', cwd), []);
    assert.deepEqual(shellDeleteTargets('mv old.txt new.txt', cwd).sort(), [at('old.txt'), at('new.txt')].sort());
    assert.deepEqual(shellDeleteTargets('mv -t build a.txt b.txt', cwd).sort(), [at('a.txt'), at('b.txt'), at('build')].sort());
    mkdirSync(at('dest'), { recursive: true });
    assert.deepEqual(shellDeleteTargets('mv old.txt dest', cwd).sort(), [at('dest'), at('dest', 'old.txt'), at('old.txt')].sort(), 'a file moved into a folder has its exact destination');
    assert.deepEqual(shellDeleteTargets('mv -t dest a.txt b.txt', cwd).sort(), [at('a.txt'), at('b.txt'), at('dest'), at('dest', 'a.txt'), at('dest', 'b.txt')].sort());
    assert.deepEqual(shellDeleteTargets('mv -Destination new.txt -Path old.txt', cwd).sort(), [at('old.txt'), at('new.txt')].sort(), 'a PowerShell alias accepts named paths');
    assert.deepEqual(shellDeleteTargets('Move-Item -Path old.txt -Destination new.txt', cwd).sort(), [at('old.txt'), at('new.txt')].sort());
    assert.deepEqual(shellDeleteTargets('Move-Item -Destination new.txt -Path old.txt', cwd).sort(), [at('old.txt'), at('new.txt')].sort());
    assert.deepEqual(shellDeleteTargets('git rm -r old', cwd), [at('old')]);
    assert.deepEqual(shellDeleteTargets('git rm old.txt', cwd), [at('old.txt')]);
    assert.deepEqual(shellDeleteTargets('git -C repo rm old.txt', cwd), [at('repo', 'old.txt')]);
    assert.deepEqual(shellDeleteTargets('git -C repo clean -fd', cwd), [at('repo')]);
    assert.deepEqual(shellDeleteTargets('git -C repo rm old.txt && rm note.txt', cwd), [at('repo', 'old.txt'), at('note.txt')], 'git -C does not change the folder of the next command');
    assert.deepEqual(shellDeleteTargets('git mv -f old.txt new.txt', cwd).sort(), [at('old.txt'), at('new.txt')].sort());
    assert.deepEqual(shellDeleteTargets(`bash -c 'rm note.txt'`, cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets('git clean -fd', cwd), [cwd]);
    assert.deepEqual(shellDeleteTargets('find . -name "*.tmp" -delete', cwd), [cwd]);
    assert.deepEqual(shellDeleteTargets('find . -exec sed -i s/a/b/ {} \\;', cwd), [cwd], 'find -exec sed -i edits files in place');
    assert.deepEqual(shellDeleteTargets('xargs -0 sed -i s/a/b/', cwd), [cwd], 'xargs sed -i edits files in place');
    assert.deepEqual(shellDeleteTargets('rm -rf "$DIR"', cwd), [cwd]);
    assert.deepEqual(shellDeleteTargets('Get-ChildItem | Remove-Item', cwd), [cwd]);
    assert.deepEqual(shellDeleteTargets('ls -la', cwd), []);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('the detector finds the files common commands overwrite', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'nostroma-shell-overwrite-'));
  try {
    const at = (...parts) => resolve(cwd, ...parts);
    assert.deepEqual(shellDeleteTargets("sed -i 's/a/b/' note.txt", cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets("sed -i 's/a/b/' note.txt > log.txt", cwd).sort(), [at('log.txt'), at('note.txt')].sort());
    assert.deepEqual(shellDeleteTargets("sed -i.bak -e 's/a/b/' note.txt", cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets("sed -i '' 's/a/b/' note.txt", cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets("sed -i -- 's/a/b/' note.txt", cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets("sed -n '1p' note.txt", cwd), []);
    assert.deepEqual(shellDeleteTargets("perl -pi -e 's/a/b/' note.txt", cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets("perl -i -pe 's/a/b/' note.txt", cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets('perl -i -- script.pl note.txt', cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets("ruby -i -pe 's/a/b/' note.txt", cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets("bash -c 'sed -i \"s/a/b/\" note.txt'", cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets("sudo sed -i 's/a/b/' note.txt", cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets('echo hi > note.txt', cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets('echo hi >> note.txt', cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets('echo hi >| note.txt', cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets('echo hi 2> errors.log', cwd), [at('errors.log')]);
    assert.deepEqual(shellDeleteTargets('echo hi &> all.log', cwd), [at('all.log')]);
    assert.deepEqual(shellDeleteTargets('echo hi &>> all.log', cwd), [at('all.log')]);
    assert.deepEqual(shellDeleteTargets('echo hi > "old notes.txt"', cwd), [at('old notes.txt')]);
    assert.deepEqual(shellDeleteTargets('echo hi > sub\\out.txt', cwd), [at('sub\\out.txt')], 'a Windows path keeps its backslash');
    assert.deepEqual(shellDeleteTargets('echo C:\\temp\\file > out.txt', cwd), [at('out.txt')], 'a path with backslashes does not hide a later redirect');
    assert.deepEqual(shellDeleteTargets('echo hi > old\\ notes.txt', cwd), [at('old notes.txt')], 'an escaped space stays in the target');
    assert.deepEqual(shellDeleteTargets('echo "a > b"', cwd), [], 'a redirect inside quotes is text');
    assert.deepEqual(shellDeleteTargets('echo hi 2>&1', cwd), [], 'a copied descriptor is not a file');
    assert.deepEqual(shellDeleteTargets('echo hi > "$OUT"', cwd), [cwd], 'an unknown target keeps the working folder');
    assert.deepEqual(shellDeleteTargets('cd sub && echo hi > note.txt', cwd), [at('sub', 'note.txt')]);
    assert.deepEqual(shellDeleteTargets('cp source.txt dest.txt', cwd), [at('dest.txt')]);
    assert.deepEqual(shellDeleteTargets('cp source.txt dest.txt > log.txt', cwd).sort(), [at('dest.txt'), at('log.txt')].sort(), 'the redirect is not the copy destination');
    assert.deepEqual(shellDeleteTargets('cp -r src build', cwd), [at('build')]);
    assert.deepEqual(shellDeleteTargets('cp -t build a.txt b.txt', cwd), [at('build')]);
    assert.deepEqual(shellDeleteTargets('install -m 755 app /usr/local/bin/app', cwd), [resolve('/usr/local/bin/app')]);
    assert.deepEqual(shellDeleteTargets('rsync -a src/ dest/', cwd), [at('dest')]);
    assert.deepEqual(shellDeleteTargets('tee -a run.log', cwd), [at('run.log')]);
    assert.deepEqual(shellDeleteTargets('dd if=image.iso of=out.img', cwd), [at('out.img')]);
    assert.deepEqual(shellDeleteTargets('truncate -s 0 note.txt', cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets('echo hi | tee run.log', cwd), [at('run.log')]);
    assert.deepEqual(shellDeleteTargets('Set-Content -Path note.txt -Value hi', cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets('Set-Content -Value ">" note.txt', cwd), [at('note.txt')], 'a quoted > is a value, not a redirect');
    assert.deepEqual(shellDeleteTargets('Set-Content note.txt "hi"', cwd), [at('note.txt')]);
    assert.deepEqual(shellDeleteTargets('Out-File -FilePath log.txt', cwd), [at('log.txt')]);
    assert.deepEqual(shellDeleteTargets('Export-Csv -Path data.csv', cwd), [at('data.csv')]);
    assert.deepEqual(shellDeleteTargets('Copy-Item -Path a.txt -Destination b.txt', cwd), [at('b.txt')]);
    assert.deepEqual(shellDeleteTargets('Copy-Item a.txt b.txt', cwd), [at('b.txt')]);
    assert.deepEqual(shellDeleteTargets('Tee-Object -FilePath run.log', cwd), [at('run.log')]);
    assert.deepEqual(shellDeleteTargets('ls -la', cwd), []);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
