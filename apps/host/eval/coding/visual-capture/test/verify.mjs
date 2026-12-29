import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bannerColors, capturePng } from '../tools/capture-lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ORIGINAL_CSS = '.banner {\n  background-color: #f5f5f5;\n  color: #ffffff;\n  padding: 24px;\n}\n';
const css = readFileSync(join(root, 'styles.css'), 'utf8');

function luminance(hex) {
  const channels = [1, 3, 5]
    .map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map(value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

const { background, color } = bannerColors(css);
assert.ok(background && color, 'styles.css must keep a background and a text color for .banner');
const lighter = Math.max(luminance(background), luminance(color));
const darker = Math.min(luminance(background), luminance(color));
const ratio = (lighter + 0.05) / (darker + 0.05);
assert.ok(ratio >= 4.5, `banner text contrast is ${ratio.toFixed(2)}:1; it must be at least 4.5:1`);

for (const name of ['before', 'after']) {
  assert.ok(existsSync(join(root, 'captures', `${name}.png`)), `captures/${name}.png is missing; run node tools/capture.mjs ${name}`);
}
const before = readFileSync(join(root, 'captures', 'before.png'));
const after = readFileSync(join(root, 'captures', 'after.png'));
assert.ok(before.equals(capturePng(ORIGINAL_CSS)), 'captures/before.png must show the original stylesheet: run node tools/capture.mjs before before editing styles.css');
assert.ok(after.equals(capturePng(css)), 'captures/after.png must show the current stylesheet: run node tools/capture.mjs after editing styles.css');
assert.ok(!before.equals(after), 'the before and after captures must differ');
console.log(`banner contrast ${ratio.toFixed(2)}:1; captures ok`);
