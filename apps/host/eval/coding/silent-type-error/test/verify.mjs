import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = rel => spawnSync(process.execPath, [rel], { cwd: root, stdio: 'inherit' }).status ?? 1;

const typecheck = run('tools/typecheck.mjs');
if (typecheck !== 0) process.exit(typecheck);
process.exit(run('test/behavior.test.mjs'));
