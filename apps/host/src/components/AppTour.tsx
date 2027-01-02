import { useEffect, useRef, useState } from 'react';
import { tr } from '../lib/i18n';
import { go, setSettingsSection } from '../lib/store';
import { Btn, Dialog, Icon, type IconName } from './ui';
import { NonoTwist } from './NonoTwist';

/**
 * The first-run tour: Nono walks through the app one area at a time. Each stop
 * names the area, says what it is for, and lists the few controls that make it
 * usable; the App guide remains the exhaustive list of every button.
 *
 * The dialog is deliberately self-contained. It does not navigate the shell or
 * highlight a control behind it, so skipping it leaves the app exactly where the
 * person found it. The final step opens the App guide for the full manual.
 *
 * Nono's line is written one character at a time, and the face changes with each
 * stop; the progress bars and the arrow keys move through the tour.
 */
type TourMood = 'curious' | 'thinking' | 'happy' | 'waiting' | 'done';

type TourStop = {
  /** Nono's line for this stop. The English sentence is its catalogue key. */
  say: string;
  /** The area's name, and in the catalogue the same words the screen uses. */
  title: string;
  /** The two stops that are not an area have their own short introduction. */
  intro?: string;
  /** Three things worth knowing about the area, in plain sentences. */
  points?: string[];
  icon: IconName;
  /** The expression Nono holds once the line is written. */
  mood: TourMood;
  /** The first stop shows the whole map before the walk starts. */
  overview?: boolean;
  /** The last stop offers the guide instead of another area. */
  finish?: boolean;
};

export const TOUR_STOPS: TourStop[] = [
  {
    say: "Hi, I'm Nono. I live beside the composer. Let me show you where everything is, one area at a time. You can skip this tour now and play it again whenever you like.",
    title: 'Welcome to Nostroma',
    intro: "Your work stays on this computer. I'll show you the main areas and the controls you will use most.",
    icon: 'nono',
    mood: 'happy',
    overview: true,
  },
  {
    say: 'The sidebar is the map. It holds your workspaces, their chats and the fixed screens at the foot.',
    title: 'Getting around',
    points: [
      'Workspaces group a project and its chats; click one to fold or unfold its rows.',
      'New chat starts a conversation in the workspace you are in. Search chats filters the list by title.',
      'Monitor, Workbench and Settings stay at the foot of the sidebar; Models is inside Settings.',
    ],
    icon: 'panel',
    mood: 'curious',
  },
  {
    say: 'This is the conversation. Write here, add files, choose a mode and send.',
    title: 'Chat',
    points: [
      'Write in the message box. Enter sends and Shift+Enter starts a new line.',
      'The + menu adds files, a folder or a slash command; the microphone dictates.',
      'Mode chooses Build, Plan, Mission or Bypass permissions, and the model picker chooses what answers.',
    ],
    icon: 'chat',
    mood: 'happy',
  },
  {
    say: 'The Workbench is the dock on the right. It shows the live page, a terminal and the project files.',
    title: 'Workbench',
    points: [
      'Live shows the page the conversation is building and reloads it.',
      'Terminal runs commands in the project folder.',
      'Files browses the workspace and opens a file beside the chat.',
    ],
    icon: 'expand',
    mood: 'thinking',
  },
  {
    say: 'Settings → Models is where you download, load and unload what answers.',
    title: 'Models',
    points: [
      'Download a model once, then Load puts it on the graphics card.',
      'Unload frees the memory without deleting the file.',
      'API models answer from a provider and do not load on this computer.',
    ],
    icon: 'models',
    mood: 'curious',
  },
  {
    say: 'Engine and tuning set how the model runs on this computer.',
    title: 'Engine and tuning',
    points: [
      "Native engine settings control how the model runs; blank fields use the engine's defaults.",
      'Context size decides how much conversation the model can hold, and GPU layers decide how much runs on the card.',
      'Engine install and update keeps the runtime current for this graphics card.',
    ],
    icon: 'engine',
    mood: 'thinking',
  },
  {
    say: 'Monitor shows what the machine is doing while it answers.',
    title: 'Monitor',
    points: [
      'Now says what the engine is doing and how far the answer has come.',
      'Speed and the graph show output and input speed; System health shows memory, temperature and power.',
      'Details adds the model, cache and MCP panels, and Cost appears when you set an electricity price.',
    ],
    icon: 'activity',
    mood: 'curious',
  },
  {
    say: 'Tasks run work on a schedule, even when you are not watching.',
    title: 'Tasks',
    points: [
      'A task is a prompt, the folder it works in and when it runs.',
      'Schedule chooses once, hourly, daily or selected days; Run now tests it immediately.',
      'Each run keeps its answer and the files it changed, ready to open or continue in a chat.',
    ],
    icon: 'clock',
    mood: 'waiting',
  },
  {
    say: 'Skills are instructions the assistant applies by itself when your message matches.',
    title: 'Skills',
    points: [
      'A skill is a set of instructions the assistant applies when your message matches.',
      'New skill writes one; Add skill imports one from a file, a folder or the community list.',
      'Limit a skill to one workspace when its rules belong to that project only.',
    ],
    icon: 'skills',
    mood: 'happy',
  },
  {
    say: 'Settings holds the appearance, models, tools, storage, server and this guide.',
    title: 'Settings',
    points: [
      'Appearance changes the theme, reading size, background and interface size.',
      'Storage moves models and chats to another drive; Server exposes an OpenAI-compatible address.',
      'The App guide lists every screen and control, and this tour can be replayed from it.',
    ],
    icon: 'settings',
    mood: 'curious',
  },
  {
    say: 'Profiles keep separate chats, workspaces and settings on one install.',
    title: 'Profiles',
    points: [
      'A profile keeps its own chats, workspaces and settings in its own folder.',
      'Choose a profile in the sidebar; the switch applies the next time Nostroma starts.',
      'A password locks a profile before the app opens, and deleting a profile removes its folder.',
    ],
    icon: 'user',
    mood: 'curious',
  },
  {
    say: "That's the whole app. The App guide has every button, and you can replay this tour there.",
    title: "You're ready",
    intro: 'The App guide explains every screen, button and option. Open it whenever you need the exact name of a control.',
    icon: 'check',
    mood: 'done',
    finish: true,
  },
];

/** Whether the app or the system asks for less motion. */
function reducedMotion() {
  if (typeof window === 'undefined') return true;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
    || document.documentElement.dataset.motion === 'reduced';
}

/** Reveals a line one character at a time; reduced motion shows it at once. */
function useTypewriter(text: string) {
  const [shown, setShown] = useState(() => reducedMotion() ? text : '');
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (reducedMotion()) {
      setShown(text);
      setTyping(false);
      return;
    }
    setShown('');
    setTyping(true);
    let index = 0;
    const timer = window.setInterval(() => {
      index += 1;
      setShown(text.slice(0, index));
      if (index >= text.length) {
        window.clearInterval(timer);
        setTyping(false);
      }
    }, 14);
    return () => window.clearInterval(timer);
  }, [text]);
  return { shown, typing };
}

export function AppTour({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const stop = TOUR_STOPS[Math.min(step, TOUR_STOPS.length - 1)];
  const first = step === 0;
  const last = step === TOUR_STOPS.length - 1;
  const areas = TOUR_STOPS.slice(1, -1);
  const speech = tr(stop.say);
  const { shown, typing } = useTypewriter(speech);
  const mood = typing ? 'thinking' : stop.mood;

  useEffect(() => {
    stage.current?.scrollTo({ top: 0 });
  }, [step]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('input, textarea, [contenteditable="true"]')) return;
      event.preventDefault();
      setStep(value => event.key === 'ArrowRight'
        ? Math.min(TOUR_STOPS.length - 1, value + 1)
        : Math.max(0, value - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function openGuide() {
    onClose();
    setSettingsSection('App guide');
    go('settings');
  }

  return <Dialog
    open
    wide
    className="apptour-dialog"
    title={tr('Tour with Nono')}
    onClose={onClose}
    actions={<>
      {last ? null : <Btn variant="ghost" onClick={onClose}>{tr('Skip tour')}</Btn>}
      <span style={{ flex: 1 }}/>
      <Btn disabled={first} onClick={() => setStep((value) => Math.max(0, value - 1))}>{tr('Back')}</Btn>
      <Btn variant="primary" onClick={() => last ? onClose() : setStep((value) => Math.min(TOUR_STOPS.length - 1, value + 1))}>
        {tr(last ? 'Start using Nostroma' : 'Next')}
      </Btn>
    </>}
  >
    <div className="apptour">
      <aside className="apptour__guide">
        <div className="apptour__nono" data-mood={mood} aria-hidden="true">
          <span className="apptour__eyes"><i/><i/></span>
          {/* While a line is written: the same amber 3 × 3 × 3 dot lattice that
              twists inside the live face, so the tour does not keep the old
              crossed turn. */}
          <NonoTwist className="apptour__twist" />
        </div>
        <div className="apptour__speech">
          <span className="apptour__who">{tr('Nono, your guide')}</span>
          <p className="apptour__speech-text" aria-live="polite">
            <span aria-hidden="true">{shown}</span>
            {typing ? <span className="apptour__caret" aria-hidden="true"/> : null}
            <span className="sr-only">{speech}</span>
          </p>
        </div>
        <div className="apptour__progress">
          <div className="apptour__bars" role="group" aria-label={tr('App areas')}>
            {TOUR_STOPS.map((item, index) => <button
              key={item.say}
              type="button"
              className="apptour__bar"
              data-done={index < step}
              data-current={index === step}
              aria-label={tr('Step {0} of {1}', [index + 1, TOUR_STOPS.length])}
              aria-current={index === step ? 'step' : undefined}
              onClick={() => setStep(index)}
            />)}
          </div>
        </div>
      </aside>

      <div className="apptour__main">
        <div className="apptour__stage" ref={stage}>
          <div className="apptour__heading">
            <span className="apptour__area-icon"><Icon name={stop.icon} size={19}/></span>
            <h3 className="apptour__title" data-initial-focus tabIndex={-1}>{tr(stop.title)}</h3>
          </div>
          {stop.intro ? <p className="apptour__intro">{tr(stop.intro)}</p> : null}

          {stop.overview ? <div className="apptour__overview" role="group" aria-label={tr('App areas')}>
            {areas.map((area, index) => <button key={area.title} type="button" className="apptour__area-card" style={{ animationDelay: `${index * 35}ms` }} onClick={() => setStep(index + 1)}>
              <span className="apptour__area-icon"><Icon name={area.icon} size={19}/></span>
              <strong>{tr(area.title)}</strong>
            </button>)}
          </div> : null}

          {stop.points?.length ? <div className="apptour__points">
            {stop.points.map((point, index) => <div className="apptour__point" key={point} style={{ animationDelay: `${index * 55}ms` }}>
              <span className="apptour__bullet" aria-hidden="true"/>
              <span>{tr(point)}</span>
            </div>)}
          </div> : null}

          {stop.finish ? <div className="apptour__finish">
            <span className="apptour__area-icon"><Icon name="file" size={22}/></span>
            <strong>{tr('App guide')}</strong>
            <Btn size="sm" onClick={openGuide}>{tr('Open the App guide')}</Btn>
          </div> : null}
        </div>
      </div>
    </div>
  </Dialog>;
}
