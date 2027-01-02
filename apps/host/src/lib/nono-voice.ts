import { currentLanguage, tr } from './i18n';

/**
 * Short spoken notices for Nono, made with the speech voices installed on this
 * computer. Only these few short phrases are ever spoken — never a tip, a cue
 * sentence or an answer. No network voice is ever chosen (`localService` must be
 * true), no cloud service is called and the microphone is never touched.
 *
 * The character — a bright, childlike digital voice rather than an adult one —
 * comes from the pitch and rate below (a clearly higher pitch, a slightly
 * quicker rate) and from a lighter local voice when the system offers one. The
 * quality of that voice depends on what is installed.
 */
export type VoiceNotice = 'done' | 'failed' | 'waiting' | 'checkfailed' | 'longdone' | 'offline';

/** The four notices the first version shipped; the two later ones default to off. */
export const CORE_VOICE_NOTICES: readonly VoiceNotice[] = ['done', 'failed', 'waiting', 'checkfailed'];
export const VOICE_NOTICES: readonly VoiceNotice[] = [...CORE_VOICE_NOTICES, 'longdone', 'offline'];

/** What one notice says in the person's language: a few short words, never a sentence. */
export function noticePhrase(notice: VoiceNotice): string {
  switch (notice) {
    case 'done': return tr('All done');
    case 'failed': return tr('That did not work');
    case 'waiting': return tr('Waiting for you');
    case 'checkfailed': return tr('Checks failed');
    case 'longdone': return tr('Long task finished');
    case 'offline': return tr('Connection lost');
  }
}

/** Bright and childlike: a clearly higher pitch, a slightly quicker rate, moderate volume. */
export type VoiceTune = { pitch: number; rate: number; volume: number };
export const VOICE_TUNE: VoiceTune = { pitch: 1.85, rate: 0.95, volume: 0.8 };

/** The ranges the settings sliders and the stored preference accept. */
export const VOICE_LIMITS = {
  pitch: { min: 1.2, max: 2, step: 0.05 },
  rate: { min: 0.7, max: 1.2, step: 0.05 },
  volume: { min: 0, max: 1, step: 0.05 },
} as const;

function numberIn(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.round(Math.min(max, Math.max(min, value)) * 100) / 100;
}

/** A stored or hand-edited tune, held inside the ranges the sliders offer. */
export function normalizeVoiceTune(tune?: Partial<VoiceTune> | null): VoiceTune {
  return {
    pitch: numberIn(tune?.pitch, VOICE_LIMITS.pitch.min, VOICE_LIMITS.pitch.max, VOICE_TUNE.pitch),
    rate: numberIn(tune?.rate, VOICE_LIMITS.rate.min, VOICE_LIMITS.rate.max, VOICE_TUNE.rate),
    volume: numberIn(tune?.volume, VOICE_LIMITS.volume.min, VOICE_LIMITS.volume.max, VOICE_TUNE.volume),
  };
}

/** A reply longer than this is a long task, so its ending gets its own notice. */
export const LONG_TASK_MS = 15_000;

export type VoiceLike = { name?: string; lang?: string; localService?: boolean; default?: boolean; voiceURI?: string };

/** A stable key for a saved voice choice: the browser's URI when it has one, else name and language. */
export function voiceKey(voice: VoiceLike): string {
  const uri = String(voice?.voiceURI ?? '').trim();
  if (uri) return uri;
  return `${String(voice?.name ?? '')}|${String(voice?.lang ?? '')}`;
}

/** How well a voice fits a language: 2 same language, 1 same language family, null another one. */
function langRank(voice: VoiceLike, lang: string): number | null {
  const want = String(lang || 'en').toLowerCase().replace('_', '-');
  const have = String(voice?.lang || '').toLowerCase().replace('_', '-');
  if (!have) return null;
  if (have === want) return 2;
  return have.split('-')[0] === want.split('-')[0] ? 1 : null;
}

/** Names that usually carry a lighter, younger voice on the systems people use. */
const YOUNG_VOICE = /\b(child|kid|girl|female|woman|zira|hazel|susan|aria|jenny|samantha|victoria|karen|moira|tessa|fiona|sonia|libby|maisie|natasha|sara|helena|laura|sabina|katja|hedda|paulina|monica)\b/i;

/**
 * The voice to use for a language, from the voices the system reports: only a
 * voice on this computer (`localService === true`) that speaks the language (or
 * its family when the exact one is missing). A voice the person chose wins when
 * it is still installed; otherwise a lighter-sounding voice is preferred so Nono
 * sounds young, then the system default, and always the same voice for the same
 * list. Null when there is no such voice.
 */
export function pickLocalVoice<T extends VoiceLike>(voices: readonly T[] | undefined | null, lang: string, preferredKey = ''): T | null {
  const all = (voices ?? []).filter(voice => voice?.localService === true);
  if (!all.length) return null;
  const preferred = String(preferredKey ?? '').trim();
  if (preferred) {
    const chosen = all.find(voice => voiceKey(voice) === preferred);
    if (chosen) return chosen;
  }
  const local = all.filter(voice => langRank(voice, lang) !== null);
  if (!local.length) return null;
  let best: T | null = null;
  let bestScore = -1;
  for (const voice of local) {
    const score = (langRank(voice, lang) ?? 0) * 100 + (YOUNG_VOICE.test(String(voice.name ?? '')) ? 10 : 0) + (voice.default === true ? 1 : 0);
    if (score > bestScore) { best = voice; bestScore = score; }
  }
  return best;
}

/**
 * Every voice installed on this computer, for the picker: the person's language
 * first, then lighter names, then the system default, keeping the browser's
 * order for ties so the list is steady.
 */
export function localVoiceList<T extends VoiceLike>(voices: readonly T[] | undefined | null, lang: string): T[] {
  return (voices ?? [])
    .filter(voice => voice?.localService === true)
    .map((voice, index) => ({
      voice,
      index,
      rank: langRank(voice, lang) ?? 0,
      young: YOUNG_VOICE.test(String(voice.name ?? '')) ? 1 : 0,
      fallback: voice.default === true ? 1 : 0,
    }))
    .sort((a, b) => b.rank - a.rank || b.young - a.young || b.fallback - a.fallback || a.index - b.index)
    .map(entry => entry.voice);
}

/** Whether an automatic notice may be spoken now: only with the switch on, face shown, not silent, and a local voice. */
export function shouldSpeak(state: { voiceOn: boolean; hidden?: boolean; silent?: boolean; available?: boolean; phrase?: string | null }): boolean {
  return state.voiceOn === true && state.hidden !== true && state.silent !== true && state.available !== false && !!String(state.phrase ?? '').trim();
}

/** The one short notice the face's state asks for; one at a time, the urgent one first. */
export function voiceNoticeFor(state: { offline?: boolean; problem?: boolean; waiting?: boolean; check?: boolean; long?: boolean; done?: boolean }): VoiceNotice | null {
  if (state.offline) return 'offline';
  if (state.problem) return 'failed';
  if (state.waiting) return 'waiting';
  if (state.check) return 'checkfailed';
  if (state.long) return 'longdone';
  if (state.done) return 'done';
  return null;
}

type SynthLike = {
  speak(u: unknown): void;
  cancel(): void;
  getVoices?(): readonly VoiceLike[];
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
  resume?(): void;
};
type UtteranceLike = { text: string; lang: string; pitch: number; rate: number; volume: number; voice: unknown };
type UtteranceCtor = new (text: string) => UtteranceLike;

export type VoiceDeps = {
  synth?: SynthLike | null;
  voices?: () => readonly VoiceLike[];
  lang?: () => string;
  Utterance?: UtteranceCtor | null;
  /* How often a waiting speaker asks the list again while no voiceschanged event comes. */
  pollMs?: number;
};

function browserSynth(): SynthLike | null {
  return typeof window !== 'undefined' && 'speechSynthesis' in window ? (window.speechSynthesis as unknown as SynthLike) : null;
}

export type VoiceSampleResult = {
  played: boolean;
  voice: VoiceLike | null;
  reason: 'played' | 'no-synth' | 'no-voice' | 'no-utterance';
};

/**
 * Waits for the browser's voice list to arrive. Chromium often answers an empty
 * list for the first moments after a load; the list fills in later with a
 * `voiceschanged` event. Resolves with the list it has when the voices arrive or
 * when the wait ends, never rejects.
 */
export function waitForVoices(
  synth: SynthLike | null,
  { voices, timeoutMs = 1800, intervalMs = 50 }: { voices?: () => readonly VoiceLike[]; timeoutMs?: number; intervalMs?: number } = {},
): Promise<readonly VoiceLike[]> {
  const read = () => (voices ? voices() : synth?.getVoices?.() ?? []);
  const first = read();
  if (first.length || !synth) return Promise.resolve(first);
  return new Promise(resolve => {
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    const finish = (list: readonly VoiceLike[]) => {
      if (finished) return;
      finished = true;
      if (timer !== null) clearTimeout(timer);
      if (poll !== null) clearInterval(poll);
      synth.removeEventListener?.('voiceschanged', check);
      resolve(list);
    };
    const check = () => {
      const list = read();
      if (list.length) finish(list);
    };
    timer = setTimeout(() => finish(read()), Math.max(0, timeoutMs));
    poll = setInterval(check, Math.max(10, intervalMs));
    synth.addEventListener?.('voiceschanged', check);
  });
}

/** Tells the settings dialog when the browser's voice list changed. */
export function subscribeVoices(listener: () => void, synth: SynthLike | null = browserSynth()): () => void {
  if (!synth?.addEventListener) return () => { /* The browser has no voice event; the sample click still asks again. */ };
  synth.addEventListener('voiceschanged', listener);
  return () => synth.removeEventListener?.('voiceschanged', listener);
}

/**
 * A small speaker for the notices. It keeps the last notice it said, so a
 * re-render never says one state twice; it cancels what is still being said
 * before the next one; and it does nothing when there is no local voice or no
 * speech synthesis at all. Dependencies are injectable for tests.
 */
export function createVoiceSpeaker(deps: VoiceDeps = {}) {
  let last: VoiceNotice | null = null;
  const langOf = () => (deps.lang ? deps.lang() : currentLanguage());
  const synthOf = () => (deps.synth !== undefined ? deps.synth : browserSynth());
  const voicesOf = (synth: SynthLike | null) => (deps.voices ? deps.voices() : synth?.getVoices?.() ?? []);
  const utteranceCtor = (): UtteranceCtor | null => (deps.Utterance !== undefined
    ? deps.Utterance
    : (typeof window !== 'undefined' && 'SpeechSynthesisUtterance' in window
      ? (window.SpeechSynthesisUtterance as unknown as UtteranceCtor)
      : null));
  const voiceFor = (preferredKey = ''): VoiceLike | null => pickLocalVoice(voicesOf(synthOf()), langOf(), preferredKey);
  const play = (notice: VoiceNotice, voice: VoiceLike, tune: VoiceTune): boolean => {
    const synth = synthOf();
    const Ctor = utteranceCtor();
    if (!synth || !Ctor || !voice) return false;
    const phrase = noticePhrase(notice);
    const utterance = new Ctor(phrase);
    utterance.lang = voice.lang ?? langOf();
    utterance.pitch = tune.pitch;
    utterance.rate = tune.rate;
    utterance.volume = tune.volume;
    utterance.voice = voice;
    synth.cancel();
    synth.resume?.();
    synth.speak(utterance);
    return true;
  };
  const speaker = {
    clear() { last = null; },
    cancel() { last = null; synthOf()?.cancel(); },
    localVoices(): VoiceLike[] {
      return localVoiceList(voicesOf(synthOf()), langOf());
    },
    voiceFor(preferredKey = ''): VoiceLike | null {
      return voiceFor(preferredKey);
    },
    hasLocalVoice(preferredKey = ''): boolean {
      return !!voiceFor(preferredKey);
    },
    /* Resolves once the system reports voices, or null when none speaks the language. */
    async ensureVoice(preferredKey = '', timeoutMs = 1800): Promise<VoiceLike | null> {
      const found = voiceFor(preferredKey);
      if (found) return found;
      const synth = synthOf();
      if (!synth) return null;
      await waitForVoices(synth, { voices: deps.voices, timeoutMs, intervalMs: deps.pollMs });
      return voiceFor(preferredKey);
    },
    speak(notice: VoiceNotice, env: {
      voiceOn: boolean;
      hidden?: boolean;
      silent?: boolean;
      tune?: Partial<VoiceTune> | null;
      preferred?: string;
      kinds?: readonly VoiceNotice[];
    }): boolean {
      if (env.kinds && !env.kinds.includes(notice)) return false;
      const synth = synthOf();
      const voice = voiceFor(env.preferred ?? '');
      const phrase = noticePhrase(notice);
      if (!shouldSpeak({ ...env, available: !!(synth && voice), phrase })) return false;
      if (last === notice) return false;
      const Ctor = utteranceCtor();
      if (!Ctor || !synth || !voice) return false;
      last = notice;
      return play(notice, voice, normalizeVoiceTune(env.tune));
    },
    /* The settings' own sample: a click by the person, so a silence does not stop it. */
    sample(notice: VoiceNotice = 'done', options: { tune?: Partial<VoiceTune> | null; preferred?: string } = {}): boolean {
      last = null;
      return speaker.speak(notice, { voiceOn: true, tune: options.tune, preferred: options.preferred });
    },
    /* The sample a click awaits: it waits for the voice list to arrive first. */
    async sampleReady(notice: VoiceNotice = 'done', options: { timeoutMs?: number; tune?: Partial<VoiceTune> | null; preferred?: string } = {}): Promise<VoiceSampleResult> {
      const synth = synthOf();
      if (!synth) return { played: false, voice: null, reason: 'no-synth' };
      const voice = await speaker.ensureVoice(options.preferred ?? '', options.timeoutMs);
      if (!voice) return { played: false, voice: null, reason: 'no-voice' };
      last = null;
      const played = play(notice, voice, normalizeVoiceTune(options.tune));
      return played
        ? { played: true, voice, reason: 'played' }
        : { played: false, voice, reason: 'no-utterance' };
    },
  };
  return speaker;
}
