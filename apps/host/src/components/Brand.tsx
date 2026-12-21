import { tr } from '../lib/i18n';
/** The approved three-bar mark, and the name set in the app's own face beside it. */
import { useEffect, useState, type CSSProperties } from 'react';
import { reducedMotion, useMedia } from '../lib/responsive';
import { themeScheme, useStore } from '../lib/store';

/* The word beside the N mark. Every cycle it starts as scrambled cipher letters, settles
   left to right and holds, the same loop the Android brand runs. The real letters stay in
   the DOM under the scramble, so the page, screen readers and the brand checks read "ostroma". */
export const BRAND_WORD = 'ostroma';
/* A-Z without the N (the mark is the N), plus digits and signs. */
const CIPHER_GLYPHS = 'ABCDEFGHIJKLMOPQRSTUVWXYZ0123456789#$%&@!?<>/\\|=+*';
const CIPHER_STEP_MS = 55;
const CIPHER_SCRAMBLE_MS = 1500;
const CIPHER_HOLD_MS = 2600;

type CipherFrame = { settled: number; glyphs: string };

/** One frame of the loop: how many leading letters are settled, and the glyphs to show. */
function scrambleWord(word: string, elapsed: number): CipherFrame {
  const length = word.length;
  const settled = elapsed >= CIPHER_SCRAMBLE_MS
    ? length
    : Math.min(length, Math.floor((elapsed * length) / CIPHER_SCRAMBLE_MS));
  if (settled === length) return { settled: length, glyphs: word };
  const tick = Math.floor(elapsed / CIPHER_STEP_MS);
  let glyphs = word.slice(0, settled);
  for (let i = settled; i < length; i += 1) {
    let hash = Math.imul(tick + 1, 0x9e3779b1) ^ Math.imul(i + 1, 0x85ebca77);
    hash = Math.imul(hash ^ (hash >>> 15), 0x2545f491);
    glyphs += CIPHER_GLYPHS[(hash >>> 8) % CIPHER_GLYPHS.length];
  }
  return { settled, glyphs };
}

function useCipherWord(word: string, enabled: boolean): CipherFrame {
  const [frame, setFrame] = useState<CipherFrame>(() => ({ settled: word.length, glyphs: word }));
  useEffect(() => {
    if (!enabled) {
      setFrame({ settled: word.length, glyphs: word });
      return;
    }
    const cycle = CIPHER_SCRAMBLE_MS + CIPHER_HOLD_MS;
    const start = performance.now();
    const update = () => {
      const next = reducedMotion()
        ? { settled: word.length, glyphs: word }
        : scrambleWord(word, (performance.now() - start) % cycle);
      setFrame(prev => (prev.settled === next.settled && prev.glyphs === next.glyphs ? prev : next));
    };
    update();
    const timer = window.setInterval(update, CIPHER_STEP_MS);
    return () => window.clearInterval(timer);
  }, [word, enabled]);
  return frame;
}

export function Brand({ variant, height, decorative = false, className = '', }: {
    variant: 'mark' | 'lockup';
    height: number;
    decorative?: boolean;
    className?: string;
}) {
    const preference = useStore(s => s.theme);
    const systemDark = useMedia('(prefers-color-scheme: dark)');
    const theme = themeScheme(preference, systemDark);
    /* The mark is artwork, and it is the N of the name: the word beside it starts at "ostroma",
       the same word the lockup SVGs draw (prepare-brand-lockups.py, WORD). The wordmark is text in
       the app's own face, so it follows the app instead of letters baked into a picture. */
    const src = `/brand/nostroma-mark-${theme}.svg`;
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [src]);
    const cipher = useCipherWord(BRAND_WORD, variant === 'lockup');
    const style = { height, '--brand-h': `${height}px`, ...(variant === 'mark' ? { width: height } : {}) } as CSSProperties;
    return <span className={`brand brand--${variant} ${className}`} style={style} role={decorative ? undefined : 'img'} aria-label={decorative ? undefined : 'Nostroma'} aria-hidden={decorative || undefined}>
    {tr(!failed ? <img className="brand__img" src={src} width={height} height={height} style={{ width: height, height }} alt="" onError={() => setFailed(true)}/> : null)}
    {/* The N stands in for the mark when its picture does not load, so a lockup still reads
        [N]ostroma instead of a bare "ostroma". */}
    <span className="brand__fallback" aria-hidden="true">{tr('N')}</span>
    {tr(variant === 'lockup' ? <span className="brand__word" aria-hidden="true">{Array.from(BRAND_WORD, (letter, i) => <span key={i} data-glyph={i < cipher.settled ? undefined : cipher.glyphs[i]}>{letter}</span>)}</span> : null)}
  </span>;
}
