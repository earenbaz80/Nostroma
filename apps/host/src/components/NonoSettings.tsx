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

/** One face, drawn with the same classes and stylesheet as the live Nono. It has
 *  no listeners, no timers and no drag: the dialog is a catalogue, not a second
 *  assistant. */
function NonoPreview({ mood, offer = false }: { mood: Mood; offer?: boolean }) {
  return <div className="nono nono-preview" data-mood={mood} data-offer={offer || undefined} aria-hidden="true">
    <span className="nono__face">
      <span className="nono__eyes"><span className="nono__eye"/><span className="nono__eye"/></span>
    </span>
  </div>;
}

/** Settings → Reading & focus → Nono settings: the two switches that decide what
 *  Nono does, beside every expression it can make. */
export function NonoSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const prefs = useNonoPrefs();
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
        <figure className="nono-settings__expression" key={mood}>
          <NonoPreview mood={mood}/>
          <figcaption><strong>{tr(expression.label)}</strong><span className="xs muted">{tr(expression.hint)}</span></figcaption>
        </figure>)}
      <figure className="nono-settings__expression">
        <NonoPreview mood="idle" offer/>
        <figcaption><strong>{tr(OFFER.label)}</strong><span className="xs muted">{tr(OFFER.hint)}</span></figcaption>
      </figure>
    </div>
  </Dialog>;
}
