/**
 * The start: a full window where the name is set large, a line saying what the
 * host is doing, and the way out for anyone who does not want to wait.
 *
 * It leaves once the host answers, and `ready` is the answer. Nothing here
 * writes anything: it covers the shell while it boots and fades, and the saved
 * language is already in place when it appears (main.tsx waits for it), so the
 * line is in the reader's own language.
 *
 * The name is drawn as a still pixel-art wordmark: no noise, no glitch and no
 * font, so the only movement left is the bar and the step line.
 */
import { tr } from '../lib/i18n';
import { useEffect, useState } from 'react';

/** The name, drawn as pixels: five columns per letter, one column between
 *  letters, seven rows. The `#` marks a filled pixel. */
const WORD = 'NOSTROMA';
const GLYPHS: Record<string, readonly string[]> = {
    N: ['#   #', '##  #', '# # #', '#  ##', '#   #', '#   #', '#   #'],
    O: [' ### ', '#   #', '#   #', '#   #', '#   #', '#   #', ' ### '],
    S: [' ####', '#    ', '#    ', ' ### ', '    #', '    #', '#### '],
    T: ['#####', '  #  ', '  #  ', '  #  ', '  #  ', '  #  ', '  #  '],
    R: ['#### ', '#   #', '#   #', '#### ', '# #  ', '#  # ', '#   #'],
    M: ['#   #', '## ##', '# # #', '#   #', '#   #', '#   #', '#   #'],
    A: [' ### ', '#   #', '#   #', '#####', '#   #', '#   #', '#   #'],
};
const PIXEL_ROWS = Array.from({ length: 7 }, (_, row) =>
    WORD.split('').map(letter => GLYPHS[letter][row]).join(' '));
const PIXEL_WIDTH = PIXEL_ROWS[0].length;

const STEPS = ['reading your profile', 'reaching the local engine', 'opening the project', 'nearly there'];
/** After this the bar has made its one move and waits for the host with the rest of the screen. */
const CREEP = 900;
/** How long the window stays at least: a start that blinks past looks broken.
 *  The title is static, so 700 leaves the whole mark visible without stretching
 *  the wait. */
const LEAST = 700;
/** After this, the way out is offered; a host that never answers is not a wait. */
const OFFER_WAY_OUT = 6000;
const FADE = 420;

export function BootScreen({ ready }: { ready: boolean }) {
    const [crept, setCrept] = useState(false);
    const [step, setStep] = useState(0);
    const [leaving, setLeaving] = useState(false);
    const [gone, setGone] = useState(false);
    const [wayOut, setWayOut] = useState(false);

    /* The bar moves once, early, and then holds: it is a sign that the start is
       running, not a measurement of what the host is doing. */
    useEffect(() => {
        const wait = window.setTimeout(() => setCrept(true), CREEP);
        return () => window.clearTimeout(wait);
    }, []);

    useEffect(() => {
        if (ready || gone) return;
        const tick = window.setInterval(() => setStep(value => Math.min(STEPS.length - 1, value + 1)), 2600);
        const offer = window.setTimeout(() => setWayOut(true), OFFER_WAY_OUT);
        return () => { window.clearInterval(tick); window.clearTimeout(offer); };
    }, [ready, gone]);

    /* A window that is ready when it opens still shows the name for a moment:
       the mark is drawn before anything is asked of the host. */
    useEffect(() => {
        if (!ready || leaving || gone) return;
        const wait = window.setTimeout(() => setLeaving(true), LEAST);
        return () => window.clearTimeout(wait);
    }, [ready, leaving, gone]);

    useEffect(() => {
        if (!leaving) return;
        const away = window.setTimeout(() => setGone(true), FADE);
        return () => window.clearTimeout(away);
    }, [leaving]);

    if (gone) return null;

    /* The bar is written as a scale, not as a width: a width the compositor
       would lay out again is the one thing the design system forbids animating. */
    const progress = (ready ? 100 : crept ? 92 : 12) / 100;
    return <div className="boot" data-leaving={leaving || undefined} role="status" aria-live="polite" aria-label={tr('Nostroma is starting')}>
        <div className="boot__mark">
            <svg className="boot__name" viewBox={`0 0 ${PIXEL_WIDTH} ${PIXEL_ROWS.length}`} aria-hidden="true" focusable="false">
                {PIXEL_ROWS.flatMap((row, y) => [...row].map((cell, x) => cell === '#'
                    ? <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" />
                    : null))}
            </svg>
            <span className="boot__said">{tr('Nostroma is starting')}</span>
            <span className="boot__step">{tr(STEPS[ready ? STEPS.length - 1 : step])}…</span>
            <span className="boot__track" aria-hidden="true"><span style={{ transform: `scaleX(${progress})` }} /></span>
        </div>
        <div className="boot__foot">
            <span className="boot__version">0.2.16</span>
            {wayOut && !ready ? <button type="button" className="boot__way" onClick={() => setLeaving(true)}>{tr('Go to the chat anyway')}</button> : null}
        </div>
    </div>;
}
