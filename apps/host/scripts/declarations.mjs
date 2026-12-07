/**
 * What the probes read off the page, and when that read is usable.
 *
 * A probe that waits on a gesture waits on the time the page declares for it
 * (`animationDuration`, `transitionDuration`). The read has two ways to be
 * useless, and both used to end in a zero that Playwright takes as "no limit":
 * a selector that matches nothing, and a moment that declares no time at all.
 * A wait built on that zero never returned, with nothing saying which read was
 * missing. These keep the decision in one place: the probe reads the raw
 * declaration, and this says whether it is a time it can wait on.
 *
 * They are kept apart from the browser on purpose: the rule that a missing or
 * empty declaration fails is asserted in tests/declarations.test.mjs without
 * launching Chromium.
 */

/** A failure the probe cannot read past, told apart from a finding it reports. */
export function unmeasurable(message) {
  const error = new Error(message);
  error.unmeasurable = true;
  return error;
}

/**
 * The longest of the times in a computed `animationDuration`/`transitionDuration`,
 * in ms. `0.3s, 1.9s` is 1900; `200ms` is 200. A property the page did not
 * declare at all reads as `0s` in the browser, and that is 0 here.
 */
export function longestDeclared(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return 0;
  return raw.split(',').reduce((longest, one) => {
    const time = one.trim();
    const value = parseFloat(time) || 0;
    return Math.max(longest, /ms$/.test(time) ? value : value * 1000);
  }, 0);
}

/**
 * The time to wait on, or an error that says why there is none.
 *
 * `raw` is what the page answered: `null` when the selector matched nothing,
 * otherwise the computed property's text.
 */
export function requireDeclaration({ selector, property, raw }) {
  if (raw === null || raw === undefined) {
    throw unmeasurable(`nothing matches \`${selector}\`, so the ${property} to wait on could not be read`);
  }
  const longest = longestDeclared(raw);
  if (!longest) {
    throw unmeasurable(`\`${selector}\` declares ${property} ${raw.trim() ? `\`${raw.trim()}\`` : 'nothing'}: a wait on it would have no end (a zero timeout is no limit to Playwright)`);
  }
  return longest;
}
