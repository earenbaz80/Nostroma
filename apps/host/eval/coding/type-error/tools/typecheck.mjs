import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tsc = process.env.NOSTROMA_EVAL_TSC || join(root, 'node_modules', 'typescript', 'bin', 'tsc');
if (!existsSync(tsc)) {
  console.error('type check could not run: the TypeScript compiler was not found. Set NOSTROMA_EVAL_TSC to the tsc script path.');
  process.exit(2);
}
const result = spawnSync(process.execPath, [tsc, '--noEmit', '-p', 'tsconfig.json'], { cwd: root, encoding: 'utf8' });
if (result.error) {
  console.error(`type check could not run: ${result.error.message}`);
  process.exit(2);
}
process.stdout.write(result.stdout ?? '');
process.stderr.write(result.stderr ?? '');
process.exit(result.status ?? 1);
