import { useSyncExternalStore } from 'react';
import {
  CORE_VOICE_NOTICES, VOICE_LIMITS, VOICE_NOTICES, VOICE_TUNE, type VoiceNotice,
} from './nono-voice';

/**
 * What the person asked of Nono: whether it is on the screen at all, whether it
 * stays still, which tips were put away for good, and until when it is silent.
 *
 * Kept in the browser under its own key, beside the corner it was dragged to
 * (src/components/Nono.tsx), rather than in the app's preferences: Nono is the
 * chat's companion, and every one of these flags has to leave the default path
 * exactly as it was — visible, blinking, following the work — for anyone who
 * never touches it.
 *
 * The switches are in Settings → Reading & focus, so hiding Nono cannot be a
 * one-way trip.
 */
export type NonoPrefs = {
  hidden: boolean;
  quiet: boolean;
  /* Whether Nono says a few short notices aloud, with the voices installed on this
     computer only. Off until the person turns it on. */
  voice: boolean;
  /* The moments that speak when voice notices are on. The two later notices stay
     off until the person turns them on. */
  voiceKinds: VoiceNotice[];
  /* The stored childlike tune: brighter pitch, slightly quicker rate, moderate volume. */
  voicePitch: number;
  voiceRate: number;
  voiceVolume: number;
  /* The chosen local voice key (`voiceKey` in nono-voice.ts); empty picks for the language. */
  voiceVoice: string;
  /* The tips the person never wants again, by their English sentence. */
  muted: string[];
  /* A time in milliseconds until which Nono says nothing: 0 is not silent. */
  silentUntil: number;
  /* A quiet window in minutes of the day: -1 turns it off. The window may cross
     midnight, so 22:00 to 08:00 is quiet all night. */
  quietFrom: number;
  quietTo: number;
  /* The corner of the chat Nono sits in: the bottom one, above the composer, or
     the top one, under the toolbar. */
  corner: 'bottom' | 'top';
};

export const NONO_PREFS_KEY = 'nostroma.nono.prefs.v1';

/** Visible, and moving: the assistant as it has always been. */
export const NONO_DEFAULTS: NonoPrefs = {
  hidden: false,
  quiet: false,
  voice: false,
  voiceKinds: [...CORE_VOICE_NOTICES],
  voicePitch: VOICE_TUNE.pitch,
  voiceRate: VOICE_TUNE.rate,
  voiceVolume: VOICE_TUNE.volume,
  voiceVoice: '',
  muted: [],
  silentUntil: 0,
  quietFrom: -1,
  quietTo: -1,
  corner: 'bottom',
};

/** A minute of the day a quiet window may start or end at, or -1 for none. */
const quietMinute = (value: unknown): number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) < 24 * 60 ? value as number : -1;

const clampNumber = (value: unknown, min: number, max: number, fallback: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.round(Math.min(max, Math.max(min, value)) * 100) / 100;
};

/**
 * What was saved, and nothing else: the flags as booleans, the tips as
 * sentences, the silence as a time, and the voice tune inside its ranges. A blob
 * edited by hand, or one written by a later version, leaves the defaults in
 * place rather than turning the assistant off for a typo.
 */
export function readNonoPrefs(
  store: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage,
): NonoPrefs {
  try {
    const value = JSON.parse(store?.getItem(NONO_PREFS_KEY) ?? 'null');
    const muted = Array.isArray(value?.muted)
      ? value.muted.filter((one: unknown): one is string => typeof one === 'string' && one.length > 0 && one.length <= 240).slice(-80)
      : [];
    const voiceKinds = Array.isArray(value?.voiceKinds)
      ? VOICE_NOTICES.filter((kind) => value.voiceKinds.includes(kind))
      : [...CORE_VOICE_NOTICES];
    const voiceVoice = typeof value?.voiceVoice === 'string' && value.voiceVoice.length <= 240 ? value.voiceVoice : '';
    const silentUntil = Number.isFinite(value?.silentUntil) && value.silentUntil > 0 ? value.silentUntil : 0;
    return {
      hidden: value?.hidden === true,
      quiet: value?.quiet === true,
      voice: value?.voice === true,
      voiceKinds,
      voicePitch: clampNumber(value?.voicePitch, VOICE_LIMITS.pitch.min, VOICE_LIMITS.pitch.max, VOICE_TUNE.pitch),
      voiceRate: clampNumber(value?.voiceRate, VOICE_LIMITS.rate.min, VOICE_LIMITS.rate.max, VOICE_TUNE.rate),
      voiceVolume: clampNumber(value?.voiceVolume, VOICE_LIMITS.volume.min, VOICE_LIMITS.volume.max, VOICE_TUNE.volume),
      voiceVoice,
      muted,
      silentUntil,
      quietFrom: quietMinute(value?.quietFrom),
      quietTo: quietMinute(value?.quietTo),
      corner: value?.corner === 'top' ? 'top' : 'bottom',
    };
  } catch { /* Private mode, or a value someone edited by hand. */ }
  return { ...NONO_DEFAULTS, voiceKinds: [...NONO_DEFAULTS.voiceKinds], muted: [] };
}

const sameList = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined) =>
  Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((one, i) => one === b[i]);

/** Every field compared in one place: a new flag is saved without another condition. */
const samePrefs = (a: NonoPrefs, b: NonoPrefs) => (Object.keys(a) as (keyof NonoPrefs)[])
  .every((key) => {
    const left = a[key];
    const right = b[key];
    return Array.isArray(left) || Array.isArray(right)
      ? sameList(left as unknown[], right as unknown[])
      : left === right;
  });

let current = readNonoPrefs();
const listeners = new Set<() => void>();

export const nonoPrefsOf = (): NonoPrefs => current;

export function subscribeNonoPrefs(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Set one or more flags, and say nothing when the browser will not keep them. */
export function setNonoPrefs(patch: Partial<NonoPrefs>): void {
  const next = { ...current, ...patch };
  if (samePrefs(next, current)) return;
  current = next;
  try { localStorage.setItem(NONO_PREFS_KEY, JSON.stringify(current)); } catch { /* Private mode: it still applies to this window. */ }
  for (const fn of listeners) fn();
}

/** Whether the tip sentence is one the person put away for good. */
export function isTipMuted(prefs: Pick<NonoPrefs, 'muted'>, text: string): boolean {
  return prefs.muted.includes(text);
}

/** Whether the clock is inside the quiet window, midnight or not. */
export function inQuietHours(prefs: Pick<NonoPrefs, 'quietFrom' | 'quietTo'>, now = Date.now()): boolean {
  const from = prefs.quietFrom;
  const to = prefs.quietTo;
  if (from < 0 || to < 0 || from === to) return false;
  const date = new Date(now);
  const minute = date.getHours() * 60 + date.getMinutes();
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}

/** Whether Nono was asked to keep quiet until the given moment, or right now by the quiet window. */
export function isNonoSilent(prefs: Pick<NonoPrefs, 'silentUntil' | 'quietFrom' | 'quietTo'>, now = Date.now()): boolean {
  return prefs.silentUntil > now || inQuietHours(prefs, now);
}

/** The moment a quiet window opens or closes next, from a moment it does not. */
function nextQuietEdge(prefs: Pick<NonoPrefs, 'quietFrom' | 'quietTo'>, now: number): number | null {
  const from = prefs.quietFrom;
  const to = prefs.quietTo;
  if (from < 0 || to < 0 || from === to) return null;
  let best = Infinity;
  for (const minute of [from, to]) {
    const date = new Date(now);
    date.setHours(0, 0, 0, 0);
    let at = date.getTime() + minute * 60_000;
    if (at <= now) at += 24 * 60 * 60_000;
    best = Math.min(best, at);
  }
  return Number.isFinite(best) ? best : null;
}

/** The next moment silence starts or ends, so the face can wake at it. */
export function nextSilenceChange(prefs: Pick<NonoPrefs, 'silentUntil' | 'quietFrom' | 'quietTo'>, now = Date.now()): number | null {
  const quiet = nextQuietEdge(prefs, now);
  const until = prefs.silentUntil > now ? prefs.silentUntil : Infinity;
  const best = Math.min(until, quiet ?? Infinity);
  return Number.isFinite(best) ? best : null;
}

/** The server snapshot is the default: the page that is drawn before the browser reads its key is the one everybody else gets. */
export function useNonoPrefs(): NonoPrefs {
  return useSyncExternalStore(subscribeNonoPrefs, nonoPrefsOf, () => NONO_DEFAULTS);
}

/* The cue the hidden face is carrying, for the switch in the header: the dot is
   drawn by the stylesheet, and this is what its label says besides "Show". */
let cueNow: string | null = null;
const cueListeners = new Set<() => void>();

export function setNonoCue(id: string | null): void {
  if (id === cueNow) return;
  cueNow = id;
  for (const fn of cueListeners) fn();
}

export function useNonoCue(): string | null {
  return useSyncExternalStore(
    (fn) => { cueListeners.add(fn); return () => { cueListeners.delete(fn); }; },
    () => cueNow,
    () => null,
  );
}
