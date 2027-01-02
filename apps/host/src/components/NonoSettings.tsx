import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { tr } from '../lib/i18n';
import { inQuietHours, setNonoPrefs, useNonoPrefs } from '../lib/nono-prefs';
import { clearWebLog, readWebLog, type WebLogEntry } from '../lib/nono-web';
import { clearMemory, forgetProject, NONO_MEMORY, readMemory, type MemoryBook } from '../lib/nono-memory';
import { clearLedger, noticeRank, readLedger, type NoticeEntry, type NoticeLedger } from '../lib/nono-ledger';
import { Btn, Dialog } from './ui';
import { allTips, markFor, resetNono, resetNonoPlace, type Mood } from './Nono';
import { NonoTwist } from './NonoTwist';

/** Every expression Nono has, with the words the dialog uses for it. A record of
 *  the component's own Mood makes a new expression fail to typecheck until it is
 *  drawn here too. The hint says when the face comes, never what it does: with
 *  less motion the change is a single frame, so a promise of movement would be
 *  false for half the people reading it. */
const EXPRESSIONS: Record<Mood, { label: string; hint: string }> = {
  idle: { label: 'Idle', hint: 'Nothing needs the eyes.' },
  curious: { label: 'Curious', hint: 'You are typing, a message arrived, or you picked words.' },
  thinking: { label: 'Thinking', hint: 'An answer is streaming.' },
  waiting: { label: 'Waiting', hint: 'Nono needs your answer.' },
  done: { label: 'Done', hint: 'The last answer just ended, and the eyes nod in green.' },
  happy: { label: 'Happy', hint: 'The pointer is on Nono, or its tip is open.' },
  oops: { label: 'Oops', hint: 'The last reply failed.' },
  sad: { label: 'Sad', hint: 'A long answer has come, and the face sits with it.' },
  annoyed: { label: 'Annoyed', hint: 'A step in the last reply failed or was refused.' },
};

const OFFER = { label: 'Has something to say', hint: 'The halo and the bulb when Nono has a tip or a question.' };

/** The moments Nono makes beside the moods it holds: a blink while nothing else
 *  happens, a sleep after a while, a wink when it is clicked or a copy is made,
 *  a read when a file opens, a write while a step writes one, the checking arc
 *  while a shell command runs, a sweep when a search runs and a nod when a
 *  helper starts. A record of the eight keeps the catalogue honest about what
 *  the live Nono does (src/components/Nono.tsx). */
type Moment = 'blink' | 'asleep' | 'wink' | 'read' | 'write' | 'check' | 'scan' | 'helper';
const MOMENTS: Record<Moment, { label: string; hint: string }> = {
  blink: { label: 'Blink', hint: 'The lids close once every few seconds while nothing else is happening.' },
  asleep: { label: 'Sleep', hint: "Nothing has happened for a while: the lids rest, the blink slows, and the z's drift up." },
  wink: { label: 'Wink', hint: 'A click on Nono, or a copy: one eye closes for a moment.' },
  read: { label: 'Read', hint: 'A file opens in the project: the pair reads down its first lines once.' },
  write: { label: 'Writing', hint: 'A step writes a file: the pair narrows and one eye ticks twice.' },
  check: { label: 'Checking', hint: 'A shell command runs: the arc around the pair starts with it and fills when the result is in.' },
  scan: { label: 'Search', hint: 'A search runs: the pair sweeps across once, left to right.' },
  helper: { label: 'Helper', hint: 'A helper starts working: the pair nods twice.' },
};

/** The expressions whose only movement is the change into them: the stylesheet
 *  poses these seven, so a still tile shows no motion at all. Thinking, Oops,
 *  Read and Wink own a loop or a moment of their own and are not on this
 *  clock. */
const ARRIVING: Mood[] = ['idle', 'curious', 'sad', 'waiting', 'annoyed', 'done', 'happy'];

/** How long the tile holds the resting pose before it settles into its own: one
 *  frame, so the browser paints the start of the change the live face runs. A
 *  change with no frame between the two is read as no change at all. */
const ARRIVE_DELAY = 20;

/** One face, drawn with the same classes and stylesheet as the live Nono. It has
 *  no listener for the pointer's aim and no drag: the dialog is a catalogue, not
 *  a second assistant. It keeps one timer, to let an expression arrive from the
 *  resting pose (`asked`), and the figure around it keeps another, to hold a
 *  moment when a finger taps it (there is no pointer to hover with). The ask
 *  comes from the figure, because the face is a third of the tile's height and
 *  a pointer over the caption is still a pointer on the tile. The mark beside
 *  the face is the corner's own (`markFor` in Nono.tsx), drawn by the same
 *  stylesheet with the same ink: a bulb on the offer and a question on the face
 *  that waits, so a reader scanning the grid sees which tile has something to
 *  say without pointing at it. */
function NonoPreview({ mood, offer = false, mark, moment, asked = 0 }: { mood: Mood; offer?: boolean; mark?: 'say' | 'ask' | null; moment?: Moment; asked?: number }) {
  /* An expression is a pose, so a still tile cannot show what the live face does
     with it: the eyes change. Pointing at the tile, or touching it, starts the
     pair in the resting pose and lets it settle into this one — the transition
     the app runs when a mood arrives, never a loop the catalogue invents. With
     less motion that transition is a single frame (nono.css), so the change is
     instant and only the pose is left. The tile is drawn in its own pose when
     nobody asks, so a reader still sees every expression it can make. */
  const [shown, setShown] = useState<Mood>(mood);
  const settle = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { setShown(mood); }, [mood]);
  useEffect(() => () => window.clearTimeout(settle.current), []);
  /* The tile's count is the ask. It runs as an effect rather than in the
     pointer's handler because the resting pose has to be committed before the
     expression's, with a forced read in between: without that the browser
     coalesces both commits into one and the change is a jump. */
  useEffect(() => {
    if (!asked || moment || !ARRIVING.includes(mood)) return;
    window.clearTimeout(settle.current);
    setShown('idle');
    settle.current = window.setTimeout(() => {
      const eye = box.current?.querySelector('.nono__eye');
      if (eye) void getComputedStyle(eye).scale;
      setShown(mood);
    }, ARRIVE_DELAY);
  }, [asked]);
  return <div className="nono nono-preview" data-mood={shown} data-offer={offer || undefined} data-mark={mark ?? undefined} ref={box}
    data-blink={moment === 'blink' || undefined}
    data-asleep={moment === 'asleep' || undefined}
    data-wink={moment === 'wink' || undefined}
    data-read={moment === 'read' || undefined}
    data-scan={moment === 'scan' || undefined}
    data-helper={moment === 'helper' || undefined}
    data-typing={moment === 'write' || undefined}
    /* The arc is a gauge, so the tile asks for its full turn: the component
       writes the same length, and a tile left at zero would draw nothing. */
    data-check={moment === 'check' ? '2' : undefined}
    style={moment === 'check' ? ({ '--nono-check': '1' } as CSSProperties) : undefined} aria-hidden="true">
    {moment === 'asleep' ? <span className="nono__zzz" aria-hidden="true"><span>z</span><span>z</span><span>z</span></span> : null}
    <span className="nono__face">
      <span className="nono__eyes"><span className="nono__eye"/><span className="nono__eye"/></span>
      <NonoTwist />
    </span>
    {/* Drawn by the stylesheet, never by the type: the mark is beside the
        face, so the tile keeps one shape that reads as Nono. */}
    <span className="nono__mark" aria-hidden="true" />
  </div>;
}

/** One breath of the slowest mood: the lattice twists and turns for one loop
 *  (`nono-twist-*`, 2.73 s), so a tap's look shows the whole loop and the tile
 *  waits again after it. */
const LOOK_MS = 2900;

/** A minute of the day as the time field shows it, or nothing when it is off. */
const clockOf = (minute: number) => minute < 0 ? '' : `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const minuteOf = (value: string) => {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : -1;
};

/** Settings → Reading & focus → Nono settings: the two switches that decide what
 *  Nono does, the button that puts a dragged face back, and every expression it
 *  can make. A pointer plays the tile it is over; a finger, which cannot hover,
 *  asks for one breath with a tap. */
/** The poses with a shape of their own: the pointer's corner would ride
 *  with the shape, so those tiles keep their own clip. */
const TURNED: Mood[] = ['thinking', 'done', 'happy'];

export function NonoSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const prefs = useNonoPrefs();
  const quietNow = inQuietHours(prefs);
  const until = prefs.silentUntil > Date.now();
  const breaths = useRef(new Map<HTMLElement, number>());
  /* How many times each expression was asked for: pointing at a tile or touching
     it is what starts the pair in the resting pose, and the count is that ask
     (NonoPreview does the change). Keyed by the expression, not by its place in
     the list, so a new one does not shift another's. */
  const [asks, setAsks] = useState<Record<string, number>>({});
  const ask = (key: string) => setAsks((was) => ({ ...was, [key]: (was[key] ?? 0) + 1 }));
  /* The local web lookup log: read when the dialog opens, so a proposal made
     while it was closed is there, and cleared without a reload. */
  const [log, setLog] = useState<WebLogEntry[]>([]);
  useEffect(() => { if (open) setLog(readWebLog()); }, [open]);
  /* The local project memory: read when the dialog opens and after every
     Forget, so what the list shows is what the browser keeps. */
  const [memory, setMemory] = useState<MemoryBook>({ projects: {} });
  useEffect(() => { if (open) setMemory(readMemory()); }, [open]);
  /* The local notice log: read when the dialog opens, so notices counted while it
     was closed are there, and cleared without a reload. */
  const [ledger, setLedger] = useState<NoticeLedger>({});
  useEffect(() => { if (open) setLedger(readLedger()); }, [open]);
  /* The face reads its memory again when the dialog forgets a project or all of
     them, so a forgotten pending notice does not stay on screen. */
  const refreshMemory = (book: MemoryBook) => {
    setMemory(book);
    try { window.dispatchEvent(new Event(NONO_MEMORY)); } catch { /* no window in a test */ }
  };
  useEffect(() => () => breaths.current.forEach((id) => window.clearTimeout(id)), []);
  /** One breath where there is no pointer to hover with: the tile plays for the
   *  length of its mood's loop and stops, and a second tap while one runs starts
   *  the wait again rather than a second breath. A mouse tap is left alone,
   *  because its pointer already plays the tile. */
  /* A tile wears the same soft corner as the live face: the pointer's direction
     is handed to the eye, which rounds towards it, and the expression stays as
     it is. The three poses with a shape of their own (thinking, done, happy)
     keep their own clip: a pointer corner would not fit the shape they draw. */
  function aimCorner(event: ReactPointerEvent<HTMLElement>) {
    const face = event.currentTarget.querySelector<HTMLElement>('.nono-preview');
    if (!face) return;
    if (TURNED.includes(face.dataset.mood as Mood)) {
      face.style.setProperty('--nono-point-x', '0px');
      face.style.setProperty('--nono-point-y', '0px');
      return;
    }
    const box = face.getBoundingClientRect();
    const dx = event.clientX - (box.left + box.width / 2);
    const dy = event.clientY - (box.top + box.height / 2);
    const reach = Math.hypot(dx, dy) || 1;
    face.style.setProperty('--nono-point-x', `${((dx / reach) * 6.4).toFixed(2)}px`);
    face.style.setProperty('--nono-point-y', `${((dy / reach) * 6.4).toFixed(2)}px`);
  }
  function straightCorner(event: ReactPointerEvent<HTMLElement>) {
    const face = event.currentTarget.querySelector<HTMLElement>('.nono-preview');
    face?.style.setProperty('--nono-point-x', '0px');
    face?.style.setProperty('--nono-point-y', '0px');
  }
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
  /* The notice log reads as sentences for tips (their own words, in this
     language) and as a short kind and id for cues and offers, which have no
     sentence of their own. Best rank first, then the most recent. */
  const tipText = new Map(allTips().map((tip) => [tip.key, tip.text]));
  const ledgerEntries = Object.values(ledger).sort((a, b) => noticeRank(b) - noticeRank(a) || b.lastAt - a.lastAt);
  const noticeName = (entry: NoticeEntry) => entry.kind === 'tip'
    ? (tipText.get(entry.key) ?? entry.key)
    : `${tr(entry.kind === 'cue' ? 'Cue' : 'Offer')} · ${entry.key}`;
  return <Dialog
    open={open}
    sheet
    className="nono-settings-dialog"
    title={tr('Nono settings')}
    onClose={onClose}
    actions={<Btn onClick={onClose}>{tr('Done')}</Btn>}
  >
    <p className="small muted nono-settings__intro">{tr('Choose how Nono behaves, and see every expression it can make.')}</p>
    <div className="nono-settings__layout">
    <div className="nono-settings__pane nono-settings__pane--controls">
    <div className="nono-settings__switches">
      <div className="nono-settings__switch">
        <div>
          <div className="field__label">{tr('Show Nono')}</div>
          <p className="field__hint">{tr('The assistant beside the composer, with two eyes that follow the work and hand over one tip at a time.')}</p>
        </div>
        <button type="button" className="ns-toggle" role="switch" aria-checked={!prefs.hidden} aria-label={tr('Show Nono')}
          onClick={() => setNonoPrefs({ hidden: !prefs.hidden })}/>
      </div>
      <div className="nono-settings__switch">
        <div>
          <div className="field__label">{tr('Quiet Nono')}</div>
          <p className="field__hint">{tr('Nono stays still — no blinking, no looking around, and no breathing while an answer arrives.')}</p>
        </div>
        <button type="button" className="ns-toggle" role="switch" aria-checked={prefs.quiet} aria-label={tr('Quiet Nono')}
          onClick={() => setNonoPrefs({ quiet: !prefs.quiet })}/>
      </div>
      <div className="nono-settings__switch">
        <div>
          <div className="field__label">{tr('Look things up on the web')}</div>
          <p className="field__hint">{tr('When an error is unknown, a newer version is mentioned or a question asks for documentation, Nono offers one web search. It shows the exact words first, never includes code, paths or addresses, and only searches after you write the request and send it.')}</p>
        </div>
        <button type="button" className="ns-toggle" role="switch" aria-checked={prefs.webLookup} aria-label={tr('Look things up on the web')}
          onClick={() => setNonoPrefs({ webLookup: !prefs.webLookup })}/>
      </div>
      <div className="nono-settings__switch">
        <div>
          <div className="field__label">{tr('Remember this project')}</div>
          <p className="field__hint">{tr('Keeps the last failure and its cause, the decisions you made, the files you touched most and the model used for this project, in this browser only. Nothing is sent. Nono offers one notice when you open the project with a failure still pending.')}</p>
        </div>
        <button type="button" className="ns-toggle" role="switch" aria-checked={prefs.projectMemory} aria-label={tr('Remember this project')}
          onClick={() => setNonoPrefs({ projectMemory: !prefs.projectMemory })}/>
      </div>
      <div className="nono-settings__switch">
        <div>
          <div className="field__label">{tr('Explain failures from history')}</div>
          <p className="field__hint">{tr('When a reply fails again, Nono compares this project’s past chats, the last check run and your local web lookups to say what happened before, the cause and what worked, with its sources. Local only, and off until you turn it on.')}</p>
        </div>
        <button type="button" className="ns-toggle" role="switch" aria-checked={prefs.diagnosis} aria-label={tr('Explain failures from history')}
          onClick={() => setNonoPrefs({ diagnosis: !prefs.diagnosis })}/>
      </div>
      <div className="nono-settings__switch">
        <div>
          <div className="field__label">{tr('Anticipate problems')}</div>
          <p className="field__hint">{tr('Warns before trouble: the context is about to fill, files changed and the checks have not run, a dependency has a public security notice, or a question has waited over a day in another chat. For the notice only the public package name and version are looked up. Off until you turn it on.')}</p>
        </div>
        <button type="button" className="ns-toggle" role="switch" aria-checked={prefs.anticipation} aria-label={tr('Anticipate problems')}
          onClick={() => setNonoPrefs({ anticipation: !prefs.anticipation })}/>
      </div>
      <div className="nono-settings__switch">
        <div>
          <div className="field__label">{tr('Keep a local notice log')}</div>
          <p className="field__hint">{tr('Records which notices Nono used, put off or closed, and how often, in this browser only. Nothing is sent. Nono uses this log to order and prune its notices.')}</p>
        </div>
        <button type="button" className="ns-toggle" role="switch" aria-checked={prefs.noticeLog} aria-label={tr('Keep a local notice log')}
          onClick={() => setNonoPrefs({ noticeLog: !prefs.noticeLog })}/>
      </div>
      <div className="nono-settings__switch">
        <div>
          <div className="field__label">{tr('Put Nono back')}</div>
          <p className="field__hint">{tr('Sends Nono back to the edge of the chat when it has been dragged somewhere else.')}</p>
        </div>
        <Btn size="sm" onClick={resetNonoPlace}>{tr('Put Nono back')}</Btn>
      </div>
      <div className="nono-settings__switch">
        <div>
          <div className="field__label">{tr('Silence for an hour')}</div>
          <p className="field__hint">{until
            ? tr('Nono is silent until {0}.', [new Date(prefs.silentUntil).toLocaleTimeString()])
            : quietNow
              ? tr('Nono is silent during its quiet hours.')
              : tr('Nono says nothing for an hour, and keeps its face.')}</p>
        </div>
        {until
          ? <Btn size="sm" onClick={() => setNonoPrefs({ silentUntil: 0 })}>{tr('Resume Nono')}</Btn>
          : <Btn size="sm" onClick={() => setNonoPrefs({ silentUntil: Date.now() + 60 * 60 * 1000 })}>{tr('Silence for an hour')}</Btn>}
      </div>
      <div className="nono-settings__switch">
        <div>
          <div className="field__label">{tr('Quiet hours')}</div>
          <p className="field__hint">{tr('Nono says nothing between these times, and keeps its face. Leave both empty to turn them off.')}</p>
        </div>
        <div className="nono-settings__times">
          <label className="input-field"><span>{tr('From')}</span><input className="ns-input" type="time" value={clockOf(prefs.quietFrom)}
            onChange={(event) => setNonoPrefs({ quietFrom: minuteOf(event.target.value) })}/></label>
          <label className="input-field"><span>{tr('To')}</span><input className="ns-input" type="time" value={clockOf(prefs.quietTo)}
            onChange={(event) => setNonoPrefs({ quietTo: minuteOf(event.target.value) })}/></label>
        </div>
      </div>
      <div className="nono-settings__switch">
        <div>
          <div className="field__label">{tr('Corner')}</div>
          <p className="field__hint">{tr('Put Nono at the top corner of the chat instead of the bottom.')}</p>
        </div>
        <div className="nono-settings__times" role="group" aria-label={tr('Corner')}>
          {(['bottom', 'top'] as const).map((corner) => <button key={corner} type="button" className="ns-btn ns-btn--sm"
            aria-pressed={prefs.corner === corner}
            onClick={() => setNonoPrefs({ corner })}>{tr(corner === 'bottom' ? 'Bottom' : 'Top')}</button>)}
        </div>
      </div>
      <div className="nono-settings__switch">
        <div>
          <div className="field__label">{tr('Reset Nono')}</div>
          <p className="field__hint">{tr('Forget the tips Nono hid or used, what it already said, and where it sits.')}</p>
        </div>
        <Btn size="sm" onClick={() => { resetNono(); setLog([]); setMemory(readMemory()); setLedger({}); }}>{tr('Reset Nono')}</Btn>
      </div>
    </div>
    <h3 className="h4 nono-settings__title">{tr('Every tip')}</h3>
    <p className="small muted">{tr('A tip you hide is never shown again.')}</p>
    <div className="nono-settings__tips">
      {allTips().map((tip) => {
        /* The English sentence keys the tip, so the switch keeps its state in
           every language; only the words beside it are translated. */
        const muted = prefs.muted.includes(tip.key);
        return <div className="nono-settings__tip" key={tip.key}>
          <span className="small">{tip.text}</span>
          <button type="button" className="ns-btn ns-btn--ghost ns-btn--sm" aria-pressed={muted}
            onClick={() => setNonoPrefs({ muted: muted ? prefs.muted.filter((one) => one !== tip.key) : [...prefs.muted, tip.key] })}>
            {tr(muted ? 'Show this tip' : 'Hide this tip')}
          </button>
        </div>;
      })}
    </div>
    <h3 className="h4 nono-settings__title">{tr('Web lookups')}</h3>
    <p className="small muted">{tr('Each proposed search, with its time and whether you sent it. Kept in this browser only.')}</p>
    {log.length ? <>
      <div className="nono-settings__tips">
        {log.map((entry) => <div className="nono-settings__tip" key={`${entry.at}-${entry.kind}-${entry.query}`}>
          <span className="small">{new Date(entry.at).toLocaleString()} · {tr(entry.kind === 'error' ? 'Error' : entry.kind === 'version' ? 'Version' : 'Documentation')} · {entry.query} · {tr(entry.used ? 'Sent' : 'Proposed')}</span>
        </div>)}
      </div>
      <Btn size="sm" onClick={() => { clearWebLog(); setLog([]); }}>{tr('Clear')}</Btn>
    </> : <p className="small muted">{tr('No web lookups yet.')}</p>}
    <h3 className="h4 nono-settings__title">{tr('Project memory')}</h3>
    <p className="small muted">{tr('What Nono remembers about each project, kept in this browser only. Nothing is sent anywhere.')}</p>
    {Object.values(memory.projects).length ? <>
      <div className="nono-settings__tips">
        {Object.values(memory.projects).sort((a, b) => b.updatedAt - a.updatedAt).map((project) => <div className="nono-settings__tip" key={project.id}>
          <span className="small">{[
            project.name,
            ...(project.model ? [tr('Model: {0}', [project.model])] : []),
            ...(project.lastFailure ? [tr('Last failure: {0}', [project.lastFailure.summary])] : []),
            ...(project.lastFailure?.cause ? [tr('Cause: {0}', [project.lastFailure.cause])] : []),
            ...(project.hotFiles.length ? [tr('Hot files: {0}', [project.hotFiles.map((file) => file.path).join(', ')])] : []),
            ...(project.decisions.length ? [tr('Decisions: {0}', [project.decisions.map((one) => one.text).join('; ')])] : []),
          ].join(' · ')}</span>
          <button type="button" className="ns-btn ns-btn--ghost ns-btn--sm"
            onClick={() => refreshMemory(forgetProject(project.id))}>{tr('Forget')}</button>
        </div>)}
      </div>
      <Btn size="sm" onClick={() => { clearMemory(); refreshMemory(readMemory()); }}>{tr('Forget all')}</Btn>
    </> : <p className="small muted">{tr('No project memory yet.')}</p>}
    <h3 className="h4 nono-settings__title">{tr('Notice log')}</h3>
    <p className="small muted">{tr('Which notices Nono used, put off or closed, with their counts and last time. Kept in this browser only; no telemetry is sent.')}</p>
    {ledgerEntries.length ? <>
      <div className="nono-settings__tips">
        {ledgerEntries.map((entry) => <div className="nono-settings__tip" key={`${entry.kind}:${entry.key}`}>
          <span className="small">{noticeName(entry)} · {tr('showed {0} · used {1} · put off {2} · closed {3}', [entry.shown, entry.used, entry.snoozed, entry.dismissed + entry.hidden])} · {new Date(entry.lastAt).toLocaleString()}</span>
        </div>)}
      </div>
      <Btn size="sm" onClick={() => { clearLedger(); setLedger({}); }}>{tr('Clear')}</Btn>
    </> : <p className="small muted">{tr('No notices recorded yet.')}</p>}
    </div>
    <div className="nono-settings__pane nono-settings__pane--gallery">
    <h3 className="h4 nono-settings__title">{tr('Expressions')}</h3>
    <div className="nono-settings__expressions">
      {(Object.entries(EXPRESSIONS) as [Mood, { label: string; hint: string }][]).map(([mood, expression]) =>
        <figure className="nono-settings__expression" key={mood} data-expression={mood}
          onPointerEnter={() => ask(mood)}
          onPointerDown={() => ask(mood)}
          onPointerMove={aimCorner}
          onPointerLeave={straightCorner}
          onClick={(event) => lookOnce(event.currentTarget)}>
          <NonoPreview mood={mood} asked={asks[mood] ?? 0}
            mark={markFor({ waiting: mood === 'waiting', open: false, offer: false })}/>
          <figcaption><strong>{tr(expression.label)}</strong><span className="xs muted">{tr(expression.hint)}</span></figcaption>
        </figure>)}
      <figure className="nono-settings__expression" onPointerMove={aimCorner} onPointerLeave={straightCorner} onClick={(event) => lookOnce(event.currentTarget)}>
        <NonoPreview mood="idle" offer mark={markFor({ waiting: false, open: false, offer: true })}/>
        <figcaption><strong>{tr(OFFER.label)}</strong><span className="xs muted">{tr(OFFER.hint)}</span></figcaption>
      </figure>
    </div>
    <p className="small muted">{tr('Nono changes its eyes with what the chat is doing. This is every face it can make.')}</p>
    <p className="small muted">{tr('Point at an expression, or tap it, to see it. Follow system: still when the system asks for less motion. Full moves it even then, and Reduced keeps it still.')}</p>
    <h3 className="h4 nono-settings__title">{tr('The moments')}</h3>
    <p className="small muted">{tr('Nono also blinks, sleeps, winks, reads, writes and checks on its own. These it makes, whatever the chat is doing.')}</p>
    <div className="nono-settings__expressions">
      {(Object.entries(MOMENTS) as [Moment, { label: string; hint: string }][]).map(([moment, words]) =>
        <figure className="nono-settings__expression" key={moment} onPointerMove={aimCorner} onPointerLeave={straightCorner} onClick={(event) => lookOnce(event.currentTarget)}>
          <NonoPreview mood="idle" moment={moment}/>
          <figcaption><strong>{tr(words.label)}</strong><span className="xs muted">{tr(words.hint)}</span></figcaption>
        </figure>)}
    </div>
    </div>
    </div>
  </Dialog>;
}
