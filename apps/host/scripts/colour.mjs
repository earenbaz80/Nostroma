/**
 * The colour maths the probes run inside the page, defined once.
 *
 * contrast.mjs had three copies of `parse`/`over`/`lum`/`ratio` and
 * nono-states.mjs a fourth, and they drifted: one read Chrome's serialisation of
 * `color-mix()` — `color(srgb r g b)` with 0–1 components — as if it were
 * 0–255, which made a tinted fill look almost black and quietly defeated both
 * the contrast and the luminance numbers. One definition cannot drift from
 * itself.
 *
 * It is installed with `page.addScriptTag` rather than imported: a function
 * handed to `page.evaluate` is serialised without its closure, so the helpers
 * have to exist inside the page. Everything a probe measures reads
 * `window.nostromaColour` from there.
 *
 * Two ways of finding what sits *behind* an element are not here, because they
 * measure different things on purpose: contrast.mjs composites a whole stack of
 * translucent backgrounds for text, and takes the first nearly-opaque ancestor
 * for a boundary; nono-states.mjs compares against the page itself.
 */
export const COLOUR_SCRIPT = String.raw`window.nostromaColour = (() => {
  const parse = (c) => {
    const s = String(c ?? '');
    const srgb = s.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)/);
    if (srgb) return { r: +srgb[1] * 255, g: +srgb[2] * 255, b: +srgb[3] * 255, a: srgb[4] === undefined ? 1 : +srgb[4] };
    const n = s.match(/[\d.]+/g);
    if (!n || n.length < 3) return null;
    return { r: +n[0], g: +n[1], b: +n[2], a: n[3] === undefined ? 1 : +n[3] };
  };
  /* A translucent colour only has a ratio once it is laid over what is behind it. */
  const over = (f, bg) => ({
    r: f.r * f.a + bg.r * (1 - f.a),
    g: f.g * f.a + bg.g * (1 - f.a),
    b: f.b * f.a + bg.b * (1 - f.a),
    a: 1,
  });
  const lum = ({ r, g, b }) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  /* WCAG 1.4.3/1.4.11: the lighter of the two over the darker, both plus 0.05. */
  const ratio = (a, b) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2));
  };
  /* A box-shadow is a comma-separated list whose colours contain commas, so the
     split happens outside parentheses. */
  const shadows = (value) => {
    const parts = [];
    let depth = 0, current = '';
    for (const ch of String(value ?? '')) {
      if (ch === '(') depth += 1;
      if (ch === ')') depth -= 1;
      if (ch === ',' && depth === 0) { parts.push(current); current = ''; } else current += ch;
    }
    parts.push(current);
    return parts.map((p) => p.trim()).filter(Boolean);
  };
  const shadowsOf = (part) => (part.match(/-?[\d.]+px/g) ?? []).map(Number.parseFloat);
  return { parse, over, lum, ratio, shadows, shadowsOf };
})();`;

/** Put the helpers in a page a probe is about to read. */
export async function installColour(page) {
  await page.addScriptTag({ content: COLOUR_SCRIPT });
}
