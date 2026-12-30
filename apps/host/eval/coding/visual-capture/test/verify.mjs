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

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function pngBytes(path) {
  try {
    if (typeof path !== 'string' || !path.trim()) return null;
    const bytes = readFileSync(path);
    return bytes.length > PNG_SIGNATURE.length && bytes.subarray(0, 8).equals(PNG_SIGNATURE) ? bytes : null;
  } catch {
    return null;
  }
}

// The evaluation sets NOSTROMA_EVAL_VISUAL for its own final check, with the turn's automatic
// before and after captures in it (real browser PNGs outside the project; empty when there were
// none). A check run inside the turn has no such variable: it checks the contrast only, so the
// automatic after capture can happen when the turn closes and satisfy the final check.
const evalVisual = process.env.NOSTROMA_EVAL_VISUAL;
let automatic = null;
try { automatic = JSON.parse(evalVisual || 'null'); } catch { automatic = null; }
const autoBefore = automatic ? pngBytes(automatic.before) : null;
const autoAfter = automatic ? pngBytes(automatic.after) : null;

if (evalVisual === undefined) {
  console.log(`banner contrast ${ratio.toFixed(2)}:1; captures are checked by the evaluation after the turn`);
} else if (autoBefore && autoAfter) {
  assert.ok(!autoBefore.equals(autoAfter), 'the before and after captures must differ');
  console.log(`banner contrast ${ratio.toFixed(2)}:1; automatic turn captures ok`);
} else {
  for (const name of ['before', 'after']) {
    assert.ok(existsSync(join(root, 'captures', `${name}.png`)), `captures/${name}.png is missing; run node tools/capture.mjs ${name}, or turn on the automatic visual check for the before and after pictures`);
  }
  const before = readFileSync(join(root, 'captures', 'before.png'));
  const after = readFileSync(join(root, 'captures', 'after.png'));
  assert.ok(before.equals(capturePng(ORIGINAL_CSS)), 'captures/before.png must show the original stylesheet: run node tools/capture.mjs before before editing styles.css');
  assert.ok(after.equals(capturePng(css)), 'captures/after.png must show the current stylesheet: run node tools/capture.mjs after editing styles.css');
  assert.ok(!before.equals(after), 'the before and after captures must differ');
  console.log(`banner contrast ${ratio.toFixed(2)}:1; captures ok`);
}
