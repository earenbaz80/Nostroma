/**
 * The browser's copy of the app state: preferences, the chats left open as tabs
 * and the old chat storage. Read once when the store starts. No React, no host.
 */
import { DEFAULT_CONTENT_FS, DEFAULT_UI_SCALE, SIZE_DEFAULTS_VERSION, savedSizes } from './default-sizes';
import { detectLanguage } from './language-detect';
import { validLanguage } from './i18n';
import { validWhileBusy } from './while-busy';
import type { Session } from './types';
import { HOST_FLAG_KEY, PENDING_KEY, readBrowserSessions, type StorageLike } from './session-persist';
import { SHOWCASE_AGENTS } from './chat-showcase';
import { settleAgents } from './agents';
import type { Prefs } from './store';

/** The current preferences record. */
export const PREFS_KEY = 'nostroma.prefs.v2';
/** Kept one release so downgrading does not lose the theme and sidebar state. */
const PREFS_KEY_V1 = 'nostroma.prefs.v1';

export const CONTENT_FS_MIN = 10;
export const CONTENT_FS_MAX = 22;

/** The chats left open as tabs, kept apart from the chat files: closing a tab is not deleting a chat. */
const TABS_KEY = 'nostroma.tabs.v1';
export const TABS_MAX = 12;

export const PREFS_DEFAULTS: Prefs = {
  language: 'en',
  fontFamily: '',
  wallpaper: 'default',
  theme: 'system',
  contrast: 'standard',
  rail: false,
  focus: false,
  contentFontSize: DEFAULT_CONTENT_FS,
  density: 'comfortable',
  motion: 'system',
  transparency: 'translucent',
  crt: true,
  uiScale: DEFAULT_UI_SCALE,
  electricityPrice: 0,
  electricityCurrency: '',
  doneSound: false,
  retroSounds: false,
  approvalNotify: false,
  whileBusy: 'wait',
  devAutoStart: true,
  shareTelemetry: false,
};

export function readTabs(): string[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const saved = JSON.parse(localStorage.getItem(TABS_KEY) ?? 'null');
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string').slice(0, TABS_MAX) : [];
  } catch { return []; }
}

export function saveTabs(tabs: string[]) {
  try { localStorage.setItem(TABS_KEY, JSON.stringify(tabs)); } catch { /* Private mode: the tabs last the session. */ }
}

/** localStorage, looked up at each call (it may not exist when this file is loaded outside a browser). */
export const browserStorage: StorageLike = {
  getItem: key => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: key => localStorage.removeItem(key),
  key: index => localStorage.key(index),
  get length() { return localStorage.length; },
};

/** A chat as the page works with it: a reply that was streaming when the page went away is marked interrupted, not left running. */
function fixSession(session: Session): Session {
  return {
    ...session,
    ...(session.showcase && !session.showcaseAgentStates ? {agents:SHOWCASE_AGENTS,showcaseAgentStates:true}:{}),
    ...(!session.showcase && session.agents ? { agents: settleAgents(session.agents) } : {}),
    messages: (session.messages ?? []).map(message => message.streaming ? {
      ...message,
      streaming: false,
      error: message.error ?? 'Response interrupted. Ask again to retry; the partial answer is kept.',
    } : message),
  };
}

/** Settle a list of chats read from the host or the browser. */
export function fixSessions(sessions: Session[]): Session[] { return sessions.map(fixSession); }

/** The browser's old copy, or null when it cannot be read (already reported). */
export function loadBrowserCopy(): Session[] | null {
  try { return readBrowserSessions(browserStorage).sessions.map(fixSession); }
  catch (e) {
    console.warn('chats · cannot read the browser copy:', e instanceof Error ? e.message : e);
    return null;
  }
}

/** A completed save clears the last-moment copy: the host has it now. */
export function clearPending(): void {
  try { browserStorage.removeItem(PENDING_KEY); } catch { /* removed at the next start */ }
}

/**
 * The chats shown before the host has answered. Once the browser's chats were handed to the host (the flag) the host's files are the only
 * truth and the page starts empty until it has read them (the boot screen is up until then); before that, and when the host cannot be
 * asked, the browser's old copy is shown. It is only ever read.
 */
export function loadSessions(): Session[] {
  try {
    if (browserStorage.getItem(HOST_FLAG_KEY) === '1') return [];
    return loadBrowserCopy() ?? [];
  } catch (e) {
    console.warn('chats · cannot read the browser copy:', e instanceof Error ? e.message : e);
    return [];
  }
}

/**
 * v2 adds focus, reading size, density and the motion override. A v1 blob (only
 * theme and rail) is read as-is and upgraded on the next write, so the first run
 * after this change keeps the user's theme instead of resetting it.
 */
export function loadPrefs(): Prefs {
  for (const key of [PREFS_KEY, PREFS_KEY_V1]) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Partial<Prefs>;
      return {
        ...PREFS_DEFAULTS,
        ...parsed,
        language: validLanguage(parsed.language) ? parsed.language : 'en',
        fontFamily: typeof parsed.fontFamily === 'string' ? parsed.fontFamily.slice(0,128).replace(/[\x00-\x1f]/g,'') : '',
        wallpaper: parsed.wallpaper === 'default' || (typeof parsed.wallpaper === 'string' && /^[^\\/:*?"<>|\x00-\x1f]{1,120}$/.test(parsed.wallpaper)) ? parsed.wallpaper : 'default',
        ...savedSizes(parsed, CONTENT_FS_MIN, CONTENT_FS_MAX),
        sizeDefaults: SIZE_DEFAULTS_VERSION,
        electricityPrice: Number.isFinite(Number(parsed.electricityPrice)) && Number(parsed.electricityPrice) > 0 && Number(parsed.electricityPrice) < 1000 ? Number(parsed.electricityPrice) : 0,
        electricityCurrency: typeof parsed.electricityCurrency === 'string' && /^[A-Za-z]{3}$/.test(parsed.electricityCurrency) ? parsed.electricityCurrency.toUpperCase() : '',
        doneSound: parsed.doneSound === true,
        retroSounds: parsed.retroSounds === true,
        approvalNotify: parsed.approvalNotify === true,
        /* On by default, and on for a blob written before this setting existed: only an explicit false turns it off. */
        crt: parsed.crt !== false,
        whileBusy: validWhileBusy(parsed.whileBusy) ? parsed.whileBusy : 'wait',
        /* On by default, like the CRT texture: only an explicit false turns it off. */
        devAutoStart: parsed.devAutoStart !== false,
      };
    } catch (e) {
      console.warn(`prefs · cannot read ${key}:`, e instanceof Error ? e.message : e);
      /* fall through to the next key */
    }
  }
  // Nothing saved: a first start. It opens in the language of the computer; a choice made on the first screen is saved like any other.
  const tags = typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];
  return { ...PREFS_DEFAULTS, language: detectLanguage(tags) ?? 'en' };
}
