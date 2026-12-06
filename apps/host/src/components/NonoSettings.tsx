import { useEffect, useRef } from 'react';
import { tr } from '../lib/i18n';
import { setNonoPrefs, useNonoPrefs } from '../lib/nono-prefs';
import { Btn, Dialog } from './ui';
import type { Mood } from './Nono';

/** Every expression Nono has, with the words the dialog uses for it. A record of
 *  the component's own Mood makes a new expression fail to typecheck until it is
 *  drawn here too. */
const EXPRESSIONS: Record<Mood, { label: string; hint: string }> = {
  idle: { label: 'Idle', hint: 'Nothing needs the eyes.' },
  curious: { label: 'Curious', hint: 'You are typing, a message arrived, or you picked words.' },
  thinking: { label: 'Thinking', hint: 'An answer is streaming.' },
  waiting: { label: 'Waiting', hint: 'Nono needs your answer.' },
  done: { label: 'Done', hint: 'The last answer just ended.' },
  happy: { label: 'Happy', hint: 'The pointer is on Nono.' },
  oops: { label: 'Oops', hint: 'The last reply failed.' },
};

const OFFER = { label: 'Has something to say', hint: 'The halo when Nono has a tip or a question.' };

/** The moments Nono makes on its own, beside the moods it holds: a blink while
 *  nothing else happens, a sleep after a while, and a wink when it is clicked or
 *  a copy is made. A record of the three keeps the catalogue honest about what
 *  the live Nono does (src/components/Nono.tsx). */
type Moment = 'blink' | 'asleep' | 'wink' | 'read';
const MOMENTS: Record<Moment, { label: string; hint: string }> = {
  blink: { label: 'Blink', hint: 'The lids close once every few seconds while nothing else is happening.' },
  asleep: { label: 'Sleep', hint: "Nothing has happened for a while: the lids rest, the blink slows, and the z's drift up." },
  wink: { label: 'Wink', hint: 'A click on Nono, or a copy: one eye closes for a moment.' },
  read: { label: 'Read', hint: 'A file opens in the project: the pair reads down its first lines once.' },
};

/** One face, drawn with the same classes and stylesheet as the live Nono. It has
 *  no listeners, no timers and no drag: the dialog is a catalogue, not a second
 *  assistant. Only the figure around it holds a timer, to ask for one breath
 *  when a finger taps it (there is no pointer to hover with). */
function NonoPreview({ mood, offer = false, moment }: { mood: Mood; offer?: boolean; moment?: Moment }) {
  return <div className="nono nono-preview" data-mood={mood} data-offer={offer || undefined}
    data-blink={moment === 'blink' || undefined}
    data-asleep={moment === 'asleep' || undefined}
    data-wink={moment === 'wink' || undefined}
    data-read={moment === 'read' || undefined} aria-hidden="true">
    {moment === 'asleep' ? <span className="nono__zzz" aria-hidden="true"><span>z</span><span>z</span><span>z</span></span> : null}
    <span className="nono__face">
      <span className="nono__eyes"><span className="nono__eye"/><span className="nono__eye"/></span>
    </span>
  </div>;
}

/** The length of the slowest loop a mood declares (`nono-think` and its ring run
 *  for 1.9 s): one breath, and the tile waits again. */
const LOOK_MS = 1900;

/** Settings → Reading & focus → Nono settings: the two switches that decide what
 *  Nono does, beside every expression it can make. A pointer plays the tile it is
 *  over; a finger, which cannot hover, asks for one breath with a tap. */
export function NonoSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const prefs = useNonoPrefs();
  const breaths = useRef(new Map<HTMLElement, number>());
  useEffect(() => () => breaths.current.forEach((id) => window.clearTimeout(id)), []);
  /** One breath where there is no pointer to hover with: the tile plays for the
   *  length of its mood's loop and stops, and a second tap while one runs starts
   *  the wait again rather than a second breath. A mouse tap is left alone,
   *  because its pointer already plays the tile. */
  function lookOnce(figure: HTMLElement) {
    if (!window.matchMedia('(hover: none)').matches)
        return;
    const running = breaths.current.get(figure);
    if (running)
        window.clearTimeout(running);
    figure.dataset.look = '';
    breaths.current.set(figure, window.setTimeout(() => {
        delete figure.dataset.look;
        breaths.current.delete(figure);
    }, LOOK_MS));
  }
  return <Dialog
    open={open}
    sheet
    title={tr('Nono settings')}
    onClose={onClose}
    actions={<Btn onClick={onClose}>{tr('Done')}</Btn>}
  >
    <p className="small muted">{tr('Choose how Nono behaves, and see every expression it can make.')}</p>
    <div className="nono-settings__switches">
      <div className="nono-settings__switch">
        <div>
          <div className="field__label">{tr('Show Nono')}</div>
          <p className="field__hint">{tr('The assistant beside the composer, with two eyes that follow the work and hand over one tip at a time.')}</p>
        </div>
        <button type="button" className="st-toggle" role="switch" aria-checked={!prefs.hidden} aria-label={tr('Show Nono')}
          onClick={() => setNonoPrefs({ hidden: !prefs.hidden })}/>
      </div>
      <div className="nono-settings__switch">
        <div>
          <div className="field__label">{tr('Quiet Nono')}</div>
          <p className="field__hint">{tr('Nono stays still — no blinking, no looking around, and no breathing while an answer arrives.')}</p>
        </div>
        <button type="button" className="st-toggle" role="switch" aria-checked={prefs.quiet} aria-label={tr('Quiet Nono')}
          onClick={() => setNonoPrefs({ quiet: !prefs.quiet })}/>
      </div>
    </div>
    <h3 className="h4 nono-settings__title">{tr('Expressions')}</h3>
    <p className="small muted">{tr('Nono changes its eyes with what the chat is doing. This is every face it can make.')}</p>
    <p className="small muted">{tr('Point at an expression to watch it move.')}</p>
    <div className="nono-settings__expressions">
      {(Object.entries(EXPRESSIONS) as [Mood, { label: string; hint: string }][]).map(([mood, expression]) =>
        <figure className="nono-settings__expression" key={mood} onClick={(event) => lookOnce(event.currentTarget)}>
          <NonoPreview mood={mood}/>
          <figcaption><strong>{tr(expression.label)}</strong><span className="xs muted">{tr(expression.hint)}</span></figcaption>
        </figure>)}
      <figure className="nono-settings__expression" onClick={(event) => lookOnce(event.currentTarget)}>
        <NonoPreview mood="idle" offer/>
        <figcaption><strong>{tr(OFFER.label)}</strong><span className="xs muted">{tr(OFFER.hint)}</span></figcaption>
      </figure>
    </div>
    <h3 className="h4 nono-settings__title">{tr('The moments')}</h3>
    <p className="small muted">{tr('Nono also blinks, sleeps, winks and reads on its own. These it makes, whatever the chat is doing.')}</p>
    <div className="nono-settings__expressions">
      {(Object.entries(MOMENTS) as [Moment, { label: string; hint: string }][]).map(([moment, words]) =>
        <figure className="nono-settings__expression" key={moment} onClick={(event) => lookOnce(event.currentTarget)}>
          <NonoPreview mood="idle" moment={moment}/>
          <figcaption><strong>{tr(words.label)}</strong><span className="xs muted">{tr(words.hint)}</span></figcaption>
        </figure>)}
    </div>
  </Dialog>;
}
