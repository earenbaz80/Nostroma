/**
 * The start: a full window where the name is drawn in blocks, a line saying
 * what the host is doing, and the way out for anyone who does not want to wait.
 *
 * It leaves once the host answers, and `ready` is the answer. Nothing here
 * writes anything: it covers the shell while it boots and fades, and the saved
 * language is already in place when it appears (main.tsx waits for it), so the
 * line is in the reader's own language.
 *
 * The drawing is the same mark the start screen no longer draws: the name in
 * blocks, carrying a cyan copy a pixel to the left and a red one to the right,
 * with three bursts of displaced slices when the window appears. The glitch is
 * the only motion on this screen and it does not loop: what is left is the bar,
 * the step line and the way out.
 */
import { tr } from '../lib/i18n';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** The name, drawn in blocks. `.` is a gap, so the shape of the drawing stays
 *  readable in the source and no line carries a space at its end. */
const WORDMARK = [
  '█...█ █████ █████ █████ ████. █████ █...█ .███.',
  '██..█ █...█ █.... ..█.. █...█ █...█ ██.██ █...█',
  '█.█.█ █...█ █████ ..█.. ████. █...█ █.█.█ █████',
  '█..██ █...█ ....█ ..█.. █.█.. █...█ █...█ █...█',
  '█...█ █████ █████ ..█.. █..█. █████ █...█ █...█',
].join('\n').replace(/\./g, ' ');

const STEPS = ['reading your profile', 'reaching the local engine', 'opening the project', 'nearly there'];
/** After this the bar has made its one move and waits for the host with the rest of the screen. */
const CREEP = 900;
/** How long the window stays at least: a start that blinks past looks broken. */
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
    const markRef = useRef<HTMLDivElement>(null);
    const nameRef = useRef<HTMLSpanElement>(null);

    /* The drawing is one line of 47 characters, so it can be as large as the frame
       is wide — and on a narrow window it should be, instead of sitting at a floor
       of 8px in a frame with room to spare. CSS leaves a size that always fits;
       this measures the drawing at that size and takes the rest of the room, so the
       answer comes from the glyphs the browser actually laid out rather than from
       an assumed width per character (which rounds differently at every size).
       It runs before the first paint and again on resize and when the face is in. */
    useLayoutEffect(() => {
        const fit = () => {
            const name = nameRef.current, frame = markRef.current;
            if (!name || !frame)
                return;
            name.style.fontSize = '';
            name.style.letterSpacing = '';
            const base = parseFloat(getComputedStyle(name).fontSize) || 0;
            const width = name.scrollWidth;
            const frameStyle = getComputedStyle(frame);
            const room = document.documentElement.clientWidth - 24 - parseFloat(frameStyle.paddingLeft) - parseFloat(frameStyle.paddingRight);
            if (!base || !width || room <= 0)
                return;
            const size = Math.min(17, base * (room / width));
            if (size <= 0)
                return;
            name.style.fontSize = `${size}px`;
            /* A block glyph rounds to whole pixels, so the size that should just
               fit can come out a little wide: measure the drawing again and take
               the last percent off rather than trusting the arithmetic. */
            let text = name.scrollWidth;
            if (text > room) {
                name.style.fontSize = `${Math.max(1, size * (room / text) * 0.999)}px`;
                text = name.scrollWidth;
            }
            /* Below the cap, the few pixels the rounding leaves over go into the
               spaces between the blocks, so the drawing reaches the frame's padding
               at every window instead of stopping a few percent short of it. Above
               the cap the size is the design's and the room stays as it is. */
            if (size < 16.99) {
                const gap = (room - text) / 47;
                if (Math.abs(gap) > 0.02)
                    name.style.letterSpacing = `${gap}px`;
            }
        };
        fit();
        void document.fonts?.ready.then(fit).catch(() => undefined);
        window.addEventListener('resize', fit);
        return () => window.removeEventListener('resize', fit);
    }, []);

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
       the frame is drawn before anything is asked of the host. */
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
        <div className="boot__mark" ref={markRef}>
            <span className="boot__name" aria-hidden="true" data-text={WORDMARK} ref={nameRef}>{WORDMARK}</span>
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
