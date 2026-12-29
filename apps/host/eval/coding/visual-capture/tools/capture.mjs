import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bannerColors, capturePng } from './capture-lib.mjs';

const name = process.argv[2];
if (name !== 'before' && name !== 'after') {
  console.error('usage: node tools/capture.mjs before|after');
  process.exit(2);
}
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(join(root, 'styles.css'), 'utf8');
mkdirSync(join(root, 'captures'), { recursive: true });
writeFileSync(join(root, 'captures', `${name}.png`), capturePng(css));
const { background, color } = bannerColors(css);
console.log(`captured ${name}: background ${background ?? 'unknown'}, text ${color ?? 'unknown'}`);
