// The plus and the close mark share one 12 by 12 square, from 6 to 18 in the 24 box.
// The retired icon draws its plus from 4 to 20, so a layer change that brings that path back must fail
// here rather than in a screenshot.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const sprite = await readFile(new URL('../public/icons/sprite.svg', import.meta.url), 'utf8');

const drawing = (id) => {
  const symbol = sprite.match(new RegExp(`<symbol id="${id}"[^>]*>([\\s\\S]*?)</symbol>`));
  assert.ok(symbol, `${id} is in the sprite`);
  const paths = [...symbol[1].matchAll(/\sd="([^"]+)"/g)].map(p => p[1].trim());
  assert.equal(paths.length, 1, `${id} is drawn with one path`);
  return { body: symbol[1], path: paths[0] };
};

test('the plus and the close mark use the same 6 to 18 square', () => {
  const plus = drawing('i-plus');
  const x = drawing('i-x');
  assert.equal(plus.path, 'M12 6v12M6 12h12', 'the plus runs 6 to 18 on both axes');
  assert.equal(x.path, 'M6 6l12 12M18 6 6 18', 'the close mark runs 6 to 18 on both axes');
  assert.notEqual(plus.path, 'M12 4v16M4 12h16', 'the plus is not the retired 4 to 20 drawing');
  for (const [id, mark] of [['i-plus', plus], ['i-x', x]]) {
    assert.match(mark.body, /stroke-width="1\.5"/, `${id} keeps the 1.5 stroke`);
    assert.match(mark.body, /stroke-linecap="square"/, `${id} keeps the square caps`);
  }
});
