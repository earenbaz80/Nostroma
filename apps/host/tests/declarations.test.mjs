// The probe that waits on a gesture waits on the time the page declares for it,
// and a zero there is not "no wait": Playwright reads a zero timeout as no limit,
// so the run hung with nothing saying which read came back empty. These are the
// rules the read obeys, without a browser: the gallery runs a whole catalogue to
// reach the same code, and a guard that only a full run can test is a guard that
// is tested when it is already too late.
import assert from 'node:assert/strict';
import test from 'node:test';

import { longestDeclared, requireDeclaration } from '../scripts/declarations.mjs';

test('the longest declared time is read, in ms, from either unit', () => {
  assert.equal(longestDeclared('0.3s'), 300, 'a transition in seconds is milliseconds to wait on');
  assert.equal(longestDeclared('200ms'), 200, 'a gesture declared in ms is taken as it is');
  assert.equal(longestDeclared('0.15s, 1.9s'), 1900, 'a list waits on its longest');
  assert.equal(longestDeclared('0s, 0s'), 0, 'a moment that declares no time reads as none');
  assert.equal(longestDeclared(''), 0, 'an empty property reads as none too');
  assert.equal(longestDeclared(null), 0, 'and so does a read that never happened');
});

test('a declaration that is there is used as the bound', () => {
  assert.equal(requireDeclaration({ selector: '.nono__eye', property: 'animationDuration', raw: '1.9s' }), 1900);
});

test('a selector that matches nothing fails and names itself', () => {
  assert.throws(
    () => requireDeclaration({ selector: '.nono__eye-not-there', property: 'transitionDuration', raw: null }),
    (error) => {
      assert.equal(error.unmeasurable, true, 'the run can tell this from a finding it reports');
      assert.match(error.message, /nothing matches `\.nono__eye-not-there`/, 'the selector is in the line');
      assert.match(error.message, /transitionDuration/, 'and so is the property that was wanted');
      return true;
    },
  );
});

test('a moment that declares no time fails instead of waiting forever', () => {
  assert.throws(
    () => requireDeclaration({ selector: '.nono__eyes', property: 'animationDuration', raw: '0s, 0s' }),
    (error) => {
      assert.equal(error.unmeasurable, true);
      assert.match(error.message, /`\.nono__eyes` declares animationDuration `0s, 0s`/, 'it says what the page answered');
      assert.match(error.message, /no end/, 'and why a wait on it would never return');
      return true;
    },
  );
});

test('a zero timeout is never handed to a wait', () => {
  assert.throws(() => requireDeclaration({ selector: '.x', property: 'animationDuration', raw: '0s' }), /no end/);
  assert.equal(longestDeclared('0s'), 0, 'the zero stays a zero here, and only here: it becomes an error above');
});
