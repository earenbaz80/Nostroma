/** The dock's widest width: the window less where the conversation starts and the strip it keeps, in the page's
 *  own pixels. The bug this covers: at 90% the dock stopped 92px short of the window, and at 125% it ran past it,
 *  because screen pixels were written back as CSS lengths (#4653). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { workbenchCeiling } from '../src/lib/column-width.ts';

const strip = 48, min = 200, max = 3840;

test('the ceiling leaves the strip it is asked for, at every interface size', () => {
  assert.equal(workbenchCeiling({ viewportWidth: 1600, start: 300, scale: 1, strip, min, max }), 1252);
  /* 90%: 1440 screen pixels are 1600 of the page's own; (1440 - 270 - 48) / 0.9 = 1246.7 */
  assert.equal(workbenchCeiling({ viewportWidth: 1440, start: 270, scale: 0.9, strip, min, max }), 1246);
  /* 125%: (1800 - 337.5 - 48) / 1.25 = 1131.6 — written unchanged it ran 232px past the window instead */
  assert.equal(workbenchCeiling({ viewportWidth: 1800, start: 337.5, scale: 1.25, strip, min, max }), 1131);
});

test('the ceiling never goes below the column or above the widest a 4K window allows', () => {
  /* A window too narrow for both: the dock keeps its own floor and the window decides the rest. */
  assert.equal(workbenchCeiling({ viewportWidth: 500, start: 300, scale: 1, strip, min, max }), min);
  assert.equal(workbenchCeiling({ viewportWidth: 6000, start: 300, scale: 1, strip, min, max }), max);
});

test('a scale that makes no sense counts as 100% instead of dividing by zero', () => {
  for (const scale of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(workbenchCeiling({ viewportWidth: 1600, start: 300, scale, strip, min, max }), 1252, String(scale));
  }
});
