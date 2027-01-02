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
export type VoiceNotice = 'done' | 'failed' | 'waiting' | 'checkfailed';

export const VOICE_NOTICES: readonly VoiceNotice[] = ['done', 'failed', 'waiting', 'checkfailed'];

/** What one notice says in the person's language: a few short words, never a sentence. */
export function noticePhrase(notice: VoiceNotice): string {
  switch (notice) {
    case 'done': return tr('All done');
    case 'failed': return tr('That did not work');
    case 'waiting': return tr('Waiting for you');
    case 'checkfailed': return tr('Checks failed');
  }
}

/** Bright and childlike: a clearly higher pitch, a slightly quicker rate, moderate volume. */
export const VOICE_TUNE = { pitch: 1.85, rate: 0.95, volume: 0.8 } as const;

export type VoiceLike = { name?: string; lang?: string; localService?: boolean; default?: boolean; voiceURI?: string };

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
 * its family when the exact one is missing). A lighter-sounding voice is
 * preferred so Nono sounds young, then the system default, and always the same
 * voice for the same list. Null when there is no such voice.
 */
export function pickLocalVoice<T extends VoiceLike>(voices: readonly T[] | undefined | null, lang: string): T | null {
  const local = (voices ?? []).filter(voice => voice?.localService === true && langRank(voice, lang) !== null);
  if (!local.length) return null;
  let best: T | null = null;
  let bestScore = -1;
  for (const voice of local) {
    const score = (langRank(voice, lang) ?? 0) * 100 + (YOUNG_VOICE.test(String(voice.name ?? '')) ? 10 : 0) + (voice.default === true ? 1 : 0);
    if (score > bestScore) { best = voice; bestScore = score; }
  }
  return best;
}

/** Whether an automatic notice may be spoken now: only with the switch on, face shown, not silent, and a local voice. */
export function shouldSpeak(state: { voiceOn: boolean; hidden?: boolean; silent?: boolean; available?: boolean; phrase?: string | null }): boolean {
  return state.voiceOn === true && state.hidden !== true && state.silent !== true && state.available !== false && !!String(state.phrase ?? '').trim();
}

/** The one short notice the face's state asks for; one at a time, the urgent one first. */
export function voiceNoticeFor(state: { problem?: boolean; waiting?: boolean; check?: boolean; done?: boolean }): VoiceNotice | null {
  if (state.problem) return 'failed';
  if (state.waiting) return 'waiting';
  if (state.check) return 'checkfailed';
  if (state.done) return 'done';
  return null;
}

type SynthLike = { speak(u: unknown): void; cancel(): void; getVoices?(): VoiceLike[] };
type UtteranceLike = { text: string; lang: string; pitch: number; rate: number; volume: number; voice: unknown };
type UtteranceCtor = new (text: string) => UtteranceLike;

export type VoiceDeps = {
  synth?: SynthLike | null;
  voices?: () => readonly VoiceLike[];
  lang?: () => string;
  Utterance?: UtteranceCtor | null;
};

function browserSynth(): SynthLike | null {
  return typeof window !== 'undefined' && 'speechSynthesis' in window ? (window.speechSynthesis as unknown as SynthLike) : null;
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
  const speaker = {
    clear() { last = null; },
    cancel() { last = null; synthOf()?.cancel(); },
    hasLocalVoice(): boolean {
      return !!pickLocalVoice(voicesOf(synthOf()), langOf());
    },
    speak(notice: VoiceNotice, env: { voiceOn: boolean; hidden?: boolean; silent?: boolean }): boolean {
      const synth = synthOf();
      const voice = pickLocalVoice(voicesOf(synth), langOf());
      const phrase = noticePhrase(notice);
      if (!shouldSpeak({ ...env, available: !!(synth && voice), phrase })) return false;
      if (last === notice) return false;
      const Ctor = deps.Utterance !== undefined
        ? deps.Utterance
        : (typeof window !== 'undefined' && 'SpeechSynthesisUtterance' in window
          ? (window.SpeechSynthesisUtterance as unknown as UtteranceCtor)
          : null);
      if (!Ctor || !synth || !voice) return false;
      last = notice;
      synth.cancel();
      const utterance = new Ctor(phrase);
      utterance.lang = voice.lang ?? langOf();
      utterance.pitch = VOICE_TUNE.pitch;
      utterance.rate = VOICE_TUNE.rate;
      utterance.volume = VOICE_TUNE.volume;
      utterance.voice = voice;
      synth.speak(utterance);
      return true;
    },
    /* The settings' own sample: a click by the person, so a silence does not stop it. */
    sample(notice: VoiceNotice = 'done'): boolean {
      last = null;
      return speaker.speak(notice, { voiceOn: true });
    },
  };
  return speaker;
}
