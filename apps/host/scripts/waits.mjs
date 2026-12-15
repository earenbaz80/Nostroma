/**
 * The waits the probes share.
 *
 * Every one of them is a condition the page itself reports, never a clock. The
 * bubble probe learned this the hard way: a page that drew before its language
 * arrived measured the first tip in English and then again translated, so the
 * same tip was counted twice and the total moved between 504 and 506; a render
 * that never came ended in a silent timeout. A sleep cannot tell either case
 * from a fast machine, and it charges every fast machine the time of the slowest
 * one.
 *
 * The app already says what the probes need to know:
 *
 * - `.boot` covers the shell until the host answers, and leaves ~1.1 s later.
 *   Its absence is "the window is drawn" — what the 900–1400 ms sleeps before a
 *   measurement were guessing at.
 * - `html[data-theme]` / `html[data-skin]` is what applying a theme ends with.
 * - `.app[data-focus="true"]` is focus mode; `--ns-content-fs` is the reading
 *   size; `GET /api/chats` is the hydration that must finish before a probe
 *   writes a chat.
 * - `data-ready` on the document is the dev pages' own word for "found the
 *   strings, painted, and here is the first tip" (src/dev/nono-bubble.tsx).
 * - `document.fonts.ready` matters because the probes measure text.
 *
 * The last step of every composite wait is two animation frames: a DOM change
 * and the frame that shows it are different events, and a probe that reads
 * between them measures the previous paint.
 */

/** Round-trips through the page until `fn(arg)` is truthy or the timeout names it. */
async function waitFor(page, what, fn, arg, { timeout = 15000, polling = 100 } = {}) {
  try {
    await page.waitForFunction(fn, arg, { timeout, polling });
  } catch {
    throw new Error(`waited ${timeout} ms for ${what}`);
  }
}

/** Two frames: the second one is the first with the change already painted. */
export async function waitForPaint(page) {
  await page.evaluate(() => new Promise((done) => {
    requestAnimationFrame(() => requestAnimationFrame(() => done(true)));
  }));
}

/** The fonts the text is measured in have to be the ones the reader gets. */
export async function waitForFonts(page) {
  await page.evaluate(() => document.fonts.ready.then(() => true));
}

/**
 * The dev pages' word that they found the strings and painted (see
 * src/dev/nono-bubble.tsx). A page that could not boot says `error` and, if the
 * probe collected its messages, why.
 */
export async function waitForReady(page, { expected = 'bubble', timeout = 60000, errors = [] } = {}) {
  try {
    await waitFor(page, `the page to say data-ready="${expected}"`, (want) => {
      const ready = document.documentElement.dataset.ready;
      return ready === want || ready === 'error';
    }, expected, { timeout });
  } catch {
    /* A wait that expires has to say what the page was doing: a page still on
       its first import and one that threw look the same from a timeout alone,
       and the messages the probe collected were thrown away with it. */
    const said = await page.evaluate(() => document.documentElement.dataset.ready ?? null).catch(() => null);
    const why = errors.length ? `; the page said: ${errors.join(' · ')}` : '';
    throw new Error(`waited ${timeout} ms for data-ready="${expected}"; the document said ${said === null ? 'nothing' : `"${said}"`}${why}`);
  }
  const booted = await page.evaluate(() => document.documentElement.dataset.ready);
  if (booted !== expected) throw new Error(`the page did not boot${errors.length ? `: ${errors.join(' · ')}` : ''}`);
}

/**
 * The window is drawn: the boot cover has left, the screen's own root is up, the
 * fonts it draws in are in, and the frame that shows it is committed.
 *
 * `.boot` is only there on a load; on a route change inside the app the selector
 * is already absent and this costs one query.
 */
export async function waitForScreen(page, selector, { timeout = 30000 } = {}) {
  await page.waitForSelector('.boot', { state: 'detached', timeout });
  await page.waitForSelector(selector, { state: 'visible', timeout });
  await waitForFonts(page);
  await waitForPaint(page);
}

/** The route a key press asked for is the one in the address bar, drawn. */
export async function waitForHash(page, route, { timeout = 15000 } = {}) {
  await waitFor(page, `the route "${route}"`, (want) => {
    const [first] = location.hash.replace(/^#\/?/, '').split(/[/?]/);
    return first === want;
  }, route, { timeout });
  await waitForPaint(page);
}

/** A theme applies by reloading: it is in place when the document says so. */
export async function waitForTheme(page, want, { timeout = 15000 } = {}) {
  await waitFor(page, `the theme "${want}"`, (value) => {
    const { theme, skin } = document.documentElement.dataset;
    return theme === value || skin === value;
  }, want, { timeout });
  /* A theme the app switches to fades in: the colours the probe reads are the
     ones the transition ends on, not the ones it passes through. */
  await waitForTransitions(page, '');
  await waitForPaint(page);
}

/** A state the app removes rather than sets, e.g. leaving focus mode. */
export async function waitForMissing(page, selector, { timeout = 15000 } = {}) {
  await waitFor(page, `${selector} to go away`, (sel) => !document.querySelector(sel), selector, { timeout });
  await waitForPaint(page);
}

/** A setting the probe just changed: `--ns-content-fs` is `16px` when it took. */
export async function waitForStyle(page, property, value, { timeout = 15000 } = {}) {
  await waitFor(page, `${property} to be ${value}`, ([name, want]) =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim() === want, [property, value], { timeout });
  await waitForPaint(page);
}

/** An attribute the app sets to say a state, e.g. `.app[data-focus="true"]`. */
export async function waitForAttribute(page, selector, attribute, value, { timeout = 15000 } = {}) {
  await waitFor(page, `${selector}[${attribute}="${value}"]`, ([sel, name, want]) =>
    document.querySelector(sel)?.getAttribute(name) === want, [selector, attribute, value], { timeout });
  await waitForPaint(page);
}

/**
 * The first of these that renders: a send answers with a message when a model
 * replies, and with the toast that says there is no model when there is none.
 */
export async function waitForAny(page, selectors, { timeout = 20000 } = {}) {
  await waitFor(page, `any of ${selectors.join(', ')}`, (list) =>
    !!document.querySelector(list.join(',')), selectors, { timeout });
  await waitForPaint(page);
}

/** A text on screen, not the box that will hold it. */
export async function waitForText(page, selector, { timeout = 20000 } = {}) {
  await waitFor(page, `text inside ${selector}`, (sel) =>
    (document.querySelector(sel)?.textContent ?? '').trim().length > 0, selector, { timeout });
}

/**
 * A click is answered when another text is on screen: that is the condition,
 * whether it arrives in 60 ms or in a second.
 */
export async function waitForTextChange(page, selector, before, { timeout = 20000 } = {}) {
  await waitFor(page, `text in ${selector} different from "${before ?? ''}"`, ([sel, prev]) => {
    const text = (document.querySelector(sel)?.textContent ?? '').trim();
    return !!text && text !== prev;
  }, [selector, before], { timeout });
}

/** The pointer is on the element and whatever that starts has finished. */
export async function waitForHover(page, selector, { timeout = 5000 } = {}) {
  await waitFor(page, `the pointer over ${selector}`, (sel) =>
    !!document.querySelector(sel)?.matches(':hover'), selector, { timeout, polling: 50 });
  /* Document-wide: hovering a control that expands the rail moves the layout
     the measured button sits in, and that movement is a transition too. */
  await waitForTransitions(page, '');
  await waitForPaint(page);
}

/** The keyboard's focus ring is drawn, not simulated. */
export async function waitForFocusRing(page, { timeout = 5000 } = {}) {
  await waitFor(page, 'a focus ring', () => {
    const el = document.activeElement;
    if (!el || el === document.body) return false;
    const style = getComputedStyle(el);
    return (parseFloat(style.outlineWidth) || 0) > 0 && style.outlineStyle !== 'none';
  }, null, { timeout });
  await waitForTransitions(page, '');
  await waitForPaint(page);
}

/**
 * A loop inside `selector` has played `elapsed` ms of its own clock. CSS
 * animations count from zero when they start, so the page says how far the
 * gesture is instead of a constant guessing how long a machine takes; with
 * more than one iteration `currentTime` keeps counting across them.
 */
export async function waitForAnimationTime(page, selector, elapsed, { index = 0, timeout = 15000 } = {}) {
  await waitFor(page, `the animation in ${selector}[${index}] to reach ${elapsed} ms`, ([sel, at, which]) => {
    const el = document.querySelectorAll(sel)[which];
    return (el?.getAnimations({ subtree: true }) ?? [])
      .some((one) => one.playState === 'running' && (one.currentTime ?? 0) >= at);
  }, [selector, elapsed, index], { timeout, polling: 'raf' });
}

/**
 * The transitions the last action started, finished. Looping animations are not
 * transitions and never end, so they are left out.
 */
export async function waitForTransitions(page, selector) {
  await page.evaluate((sel) => new Promise((done) => {
    const root = sel ? document.querySelector(sel) : document;
    if (!root) return done(true);
    const running = () => root.getAnimations({ subtree: true }).filter((a) => {
      if (a.playState !== 'running') return false;
      const timing = a.effect?.getTiming?.();
      return !timing || timing.iterations !== Infinity;
    });
    const step = () => {
      const list = running();
      if (!list.length) return done(true);
      Promise.all(list.map((a) => a.finished.catch(() => null))).then(() => requestAnimationFrame(step));
    };
    requestAnimationFrame(step);
  }), selector);
}

/**
 * A ceiling on silence, not on a step.
 *
 * Every wait in this file is a condition the page reports, and a condition that
 * never comes is a wait that never ends: a zero timeout (no limit at all), a page
 * that never paints, a promise whose other side is gone. The probes print as they
 * go, so a line is the sign that the run is still moving and the last line names
 * where it stopped. When nothing has been printed for `seconds`, the run is over.
 *
 * The number has to be measured, not guessed: it is set twice the longest silence
 * a full green run shows, so a slow machine is not mistaken for a stuck one. Each
 * call says what it was measured against.
 */
export function watchProgress(seconds, { exit = (code) => process.exit(code) } = {}) {
  let lastAt = Date.now();
  let lastLine = 'the start';
  for (const name of ['log', 'error']) {
    const told = console[name].bind(console);
    console[name] = (...args) => {
      lastAt = Date.now();
      lastLine = String(args[0] ?? name);
      told(...args);
    };
  }
  const timer = setInterval(() => {
    if (Date.now() - lastAt < seconds * 1000) return;
    console.log(`\nno line for ${seconds} s after "${lastLine}" — stopping instead of waiting forever`);
    exit(1);
  }, 5000);
  timer.unref?.();
  return timer;
}
