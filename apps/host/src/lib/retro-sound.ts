/**
 * Short game-like sounds for the interface. They are made with a Web Audio
 * oscillator, so the app needs no sound files and no network request. The
 * preference is off by default: someone who wants them turns them on in
 * Settings > Appearance > General.
 *
 * One click listener covers every button, link, menu item, summary and switch.
 * A second covers keyboard actions that have no click, such as global
 * shortcuts. The sounds stay quiet and very short; a missing AudioContext or a
 * browser that blocks audio is ignored, never an error in the interface.
 */

interface Note {
  f: number;
  d: number;
  type?: OscillatorType;
  slide?: number;
}

/** The sounds, and the only list of their names: a name that is not here cannot
 *  be played, and a name that is here is always a case. */
const SOUNDS = {
  tap: [{ f: 880, d: 0.035 }, { f: 1174, d: 0.025 }],
  open: [{ f: 392, d: 0.04 }, { f: 523, d: 0.05 }, { f: 659, d: 0.07 }],
  close: [{ f: 523, d: 0.04 }, { f: 392, d: 0.05 }, { f: 294, d: 0.08 }],
  toggle: [{ f: 660, d: 0.035 }, { f: 990, d: 0.04 }],
  send: [{ f: 523, d: 0.04 }, { f: 659, d: 0.04 }, { f: 784, d: 0.05 }, { f: 1046, d: 0.09 }],
  success: [{ f: 659, d: 0.05, type: 'triangle' }, { f: 784, d: 0.05, type: 'triangle' }, { f: 1046, d: 0.1, type: 'triangle' }],
  error: [{ f: 196, d: 0.12, type: 'sawtooth', slide: 110 }, { f: 130, d: 0.16, type: 'sawtooth' }],
  warn: [{ f: 330, d: 0.08, type: 'triangle' }, { f: 262, d: 0.12, type: 'triangle' }],
  info: [{ f: 440, d: 0.04, type: 'triangle' }],
  stop: [{ f: 330, d: 0.05 }, { f: 196, d: 0.1 }],
} satisfies Record<string, Note[]>;

export type RetroSound = keyof typeof SOUNDS;
const HIT = 'button, a[href], summary, [role="button"], [role="menuitem"], [role="tab"], [role="switch"], input[type="checkbox"], input[type="radio"], .ns-toggle';
/** Keys that can be an action without a modifier. Enter and Space are omitted:
 *  they click a control or send a message, and that path already has its sound. */
const KEY_ACTIONS = new Set(['Escape', '?', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Delete']);
const VOLUME = 0.055;
let enabled = false;
let context: AudioContext | null = null;
let lastSound: RetroSound | null = null;
let lastAt = 0;

export function setRetroSoundsEnabled(value: boolean): void {
  enabled = value;
}

function audioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const ctor = window.AudioContext
    ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!ctor) return null;
  if (!context || context.state === 'closed') context = new ctor();
  if (context.state === 'suspended') void context.resume().catch(() => undefined);
  return context;
}

function note(ctx: AudioContext, tone: Note, at: number): void {
  const start = Math.max(ctx.currentTime, at);
  const stop = start + tone.d;
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = tone.type ?? 'square';
  oscillator.frequency.setValueAtTime(tone.f, start);
  if (tone.slide) oscillator.frequency.exponentialRampToValueAtTime(tone.slide, stop);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(VOLUME, start + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, stop);
  oscillator.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start(start);
  oscillator.stop(stop + 0.01);
}

/**
 * Play one sound. `force` lets the Settings preview work while the feature is
 * off, so a person can hear it before turning it on.
 */
export function playRetroSound(name: RetroSound, force = false): void {
  if (!force && !enabled) return;
  const now = Date.now();
  // A double click, or a button that sends two clicks, should make one sound.
  if (lastSound === name && now - lastAt < 28) return;
  const ctx = audioContext();
  if (!ctx) return;
  lastSound = name;
  lastAt = now;
  try {
    let at = ctx.currentTime + 0.008;
    for (const tone of SOUNDS[name]) {
      note(ctx, tone, at);
      at += tone.d + 0.012;
    }
  } catch { /* audio is a decoration; the interface goes on without it */ }
}

/** Which sound a control makes, or null when it is not a control. */
export function soundForControl(element: Element): RetroSound | null {
  if (element.closest('[data-no-retro-sound]')) return null;
  const control = element.closest(HIT);
  if (!control || control.matches(':disabled, [aria-disabled="true"]')) return null;
  /* Send plays its own sound in the submit path; a second one here would be
     the same sound twice. */
  if (control.matches('.composer__send')) return null;
  if (control.matches('summary')) {
    const details = control.parentElement;
    return details?.tagName === 'DETAILS' && details.hasAttribute('open') ? 'close' : 'open';
  }
  if (control.matches('[role="switch"], input[type="checkbox"], input[type="radio"], .ns-toggle')) return 'toggle';
  return 'tap';
}

/**
 * Attach the one listener the app needs. Returns its cleanup, so a page that is
 * torn down does not leave a listener behind.
 */
export function installRetroSounds(): () => void {
  if (typeof document === 'undefined') return () => undefined;
  const onClick = (event: MouseEvent): void => {
    if (!enabled || event.button !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const sound = soundForControl(target);
    if (sound) playRetroSound(sound);
  };
  /* A keyboard shortcut does not click a control, so the click listener never
     sees it. Wait until the app's own handler has run, then sound only when it
     called preventDefault: that is the signal that the key did something. Enter
     and Space are left to the click they make and to the composer's send sound. */
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!enabled || event.isComposing || event.repeat || event.key === 'Enter' || event.key === ' ') return;
    const action = event.metaKey || event.ctrlKey || event.altKey || KEY_ACTIONS.has(event.key);
    if (!action) return;
    // The app handles the key in the window bubble phase, after this capture
    // listener. A timeout waits for that handler to call preventDefault; a
    // microtask can run before it, which made every global shortcut silent.
    setTimeout(() => {
      if (!enabled || !event.defaultPrevented) return;
      playRetroSound(event.key === 'Escape' ? 'close' : 'tap');
    }, 0);
  };
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKeyDown, true);
  return () => {
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKeyDown, true);
  };
}
