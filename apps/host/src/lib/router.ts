/** Hash router — no dependency, survives static hosting and file:// shells. */
import { useEffect, useState } from 'react';

export const ROUTES = [
  'setup',
  'chat',
  'monitor',
  'tasks',
  'settings',
] as const;

export type Route = (typeof ROUTES)[number];

export type ModelSettingsTab = 'computer' | 'api' | 'local';

export interface Location {
  route: Route;
  param: string | null;
  query: URLSearchParams;
  /** The Settings section a retired route opens, when that route opens Settings at all. */
  settingsSection?: string;
  /** The Models tab a retired route opens, when that section holds several. */
  settingsTab?: ModelSettingsTab;
}

/** Screens that are gone but old bookmarks and links still reach, and the screen that holds each one now. */
const RETIRED: Record<string, { route: Route; settingsSection?: string; settingsTab?: ModelSettingsTab }> = {
  // Serving moved into Settings → Server; the old bookmark used to land in Chat without saying so.
  serving: { route: 'chat', settingsSection: 'Server' },
  // Skills moved into Settings → Skills.
  skills: { route: 'chat', settingsSection: 'Skills' },
  // Models and tuning moved into Settings → Models; #/models/local still opens the local GGUF tab.
  models: { route: 'chat', settingsSection: 'Models', settingsTab: 'computer' },
  tuning: { route: 'chat', settingsSection: 'Models', settingsTab: 'computer' },
};

export function parseLocation(hash: string): Location {
  const raw = hash.replace(/^#\/?/, '');
  const [pathPart, queryPart] = raw.split('?');
  const segments = pathPart.split('/').filter(Boolean);
  const first = segments[0] as Route | undefined;
  const retired = first ? RETIRED[first] : undefined;
  // Chat is the landing screen; an unknown or retired route (a stale #/launch
  // bookmark) falls back to it rather than rendering nothing. A retired route
  // with a home opens it: Settings, on the section that holds what it named.
  const route: Route = retired ? retired.route : first && (ROUTES as readonly string[]).includes(first) ? first : 'chat';
  const query = new URLSearchParams(queryPart ?? '');
  if (route === 'settings' || retired) query.set('settings', '1');
  const settingsTab = retired?.settingsSection === 'Models'
    ? (segments[1] === 'local' ? 'local' : retired.settingsTab ?? 'computer')
    : retired?.settingsTab;
  return {
    route: route === 'settings' ? 'chat' : route,
    param: retired ? null : segments[1] ?? null,
    query,
    ...(retired?.settingsSection ? { settingsSection: retired.settingsSection } : {}),
    ...(settingsTab ? { settingsTab } : {}),
  };
}

export function useLocation(): Location {
    const [loc, setLoc] = useState<Location>(() => parseLocation(window.location.hash));
    useEffect(() => {
        const onHash = () => setLoc(parseLocation(window.location.hash));
        window.addEventListener('hashchange', onHash);
        return () => window.removeEventListener('hashchange', onHash);
    }, []);
    /* Rewrite the address after every consumer has read the hash: normalising
       inside hashchange (or the state initializer) changes the URL before the
       other useLocation hooks parse it, and they lose a retired route's section.
       The effect is deferred one task too: a hashchange is read in turn by every
       useLocation hook, and the first render's effect can otherwise rewrite the
       URL before the shell's own hook reads the hash. */
    useEffect(() => {
        const timer = window.setTimeout(() => normalise(loc), 0);
        return () => window.clearTimeout(timer);
    }, [loc]);
    return loc;
}

/**
 * Rewrite a retired or unknown hash to the screen actually being shown, so a
 * stale `#/launch` bookmark does not leave a dead URL in the address bar.
 */
function normalise(loc: Location): void {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const first = raw.split('?')[0].split('/').filter(Boolean)[0];
  if (first === 'settings' || (first && RETIRED[first])) {
    window.history.replaceState(null, '', locationHref(loc));
  } else if (first && !(ROUTES as readonly string[]).includes(first)) {
    window.history.replaceState(null, '', `#/${loc.route}`);
  }
}

/**
 * Navigate, morphing between screens when the browser can.
 *
 * A view transition needs the DOM update to happen inside its callback, and
 * React commits asynchronously — so we wait for the commit (never for a frame: see afterRouteUpdate). It is
 * skipped while a response is streaming (the transcript is being appended to on
 * every token, and snapshotting it mid-stream would fight the SSE updates) and
 * when the user has asked for reduced motion.
 */
export function navigate(route: Route, param?: string, query?: Record<string, string>) {
  const next = route === 'settings' ? settingsHref(window.location.hash) : locationHref({route, param: param ?? null, query: new URLSearchParams(query)});
  navigateHash(next, route !== 'settings');
}

export function closeSettings() {
  const location = parseLocation(window.location.hash);
  location.query.delete('settings');
  navigateHash(locationHref(location), false);
}

/**
 * WebKitGTK (the Linux app window; Safari does not exist on Linux) crashes its own UI process with a null pointer in
 * AcceleratedBackingStore::update when a page calls the View Transitions API (seen on Ubuntu 24.04 and 26.04, WebKitGTK
 * 2.52, under Xvfb and on a real NVIDIA/Wayland desktop alike; one startViewTransition call is enough). The route
 * cross-fade is only a nicety, so on that engine a route changes at once.
 */
export function isWebKitGtk(ua: string = navigator.userAgent): boolean {
  return /AppleWebKit/.test(ua) && /Linux|X11/.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Android/.test(ua);
}

/**
 * Resolve once the new route has been drawn into the page, or after a short deadline, whichever comes first.
 *
 * The update callback of a view transition must not wait for requestAnimationFrame: while the callback is pending the browser holds
 * rendering (Chromium and Firefox both do), so a frame callback never runs, and every click waits for the browser's own guard,
 * about 4 s in Chromium and the WebView2 window, about 5 s in Firefox (#3673). A DOM change after the hash flipped means React has
 * committed the new screen; the deadline covers a route that changes nothing visible.
 */
export function afterRouteUpdate(done: () => void, timeoutMs = 150): void {
  let settled = false;
  let observer: MutationObserver | undefined;
  const finish = () => {
    if (settled) return;
    settled = true;
    observer?.disconnect();
    done();
  };
  try {
    if (typeof MutationObserver === 'function' && typeof document !== 'undefined' && document.body) {
      observer = new MutationObserver(() => setTimeout(finish, 0));
      observer.observe(document.body, { childList: true, subtree: true });
    }
  } catch {
    /* the deadline alone is enough */
  }
  setTimeout(finish, timeoutMs);
}

function navigateHash(next: string, morph = true) {
  if (window.location.hash === next) return;

  const root = document.documentElement;
  const mayMorph =
    morph &&
    typeof document.startViewTransition === 'function' &&
    !isWebKitGtk() &&
    root.dataset.motion !== 'reduced' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches &&
    root.dataset.streaming !== 'true';

  if (!mayMorph) {
    window.location.hash = next;
    return;
  }

  const transition = document.startViewTransition(
    () =>
      new Promise<void>((resolve) => {
        window.location.hash = next;
        afterRouteUpdate(resolve);
      }),
  );
  // A transition is *expected* to be skipped when one is already running (rapid
  // ⌘1…⌘9) or the document is hidden. That is not an error, and the rejected
  // promises would otherwise surface as unhandled rejections in the console.
  transition.ready.catch(() => {});
  transition.updateCallbackDone.catch(() => {});
  transition.finished.catch(() => {});
}


export function href(route: Route, param?: string): string {
  return route === 'settings' ? settingsHref(window.location.hash) : `#/${route}${param ? `/${param}` : ''}`;
}

/** A chat, and optionally the one message to bring into view (the chat search cards link both). */
export function chatHref(chatId: string, messageId?: string | null): string {
  return `${href('chat', chatId)}${messageId ? `?message=${encodeURIComponent(messageId)}` : ''}`;
}

function locationHref(location: Location) {
  const query = location.query.toString();
  return `#/${location.route}${location.param ? `/${location.param}` : ''}${query ? `?${query}` : ''}`;
}

/** The window was reading the App guide: a reload brings it back, a new window does not. */
const GUIDE_READ_KEY = 'nostroma.settings-guide.read.v1';

/** Whether the App guide was the panel last shown in this window (not a new one). */
export function rememberGuide(showing: boolean): void {
  try {
    if (showing) sessionStorage.setItem(GUIDE_READ_KEY, '1');
    else sessionStorage.removeItem(GUIDE_READ_KEY);
  } catch { /* Private mode: the guide lasts this page. */ }
}

/**
 * A reload brings back the App guide, the one panel that is read rather than
 * toggled: closing it is a URL change, so this session stays closed, while a
 * reload (an update, a window restored) comes back to the page being read.
 *
 * A new window starts where it likes, because the window that was reading the
 * guide is the one that remembers it. The hash is replaced before React reads
 * it: no history row and no route event, so the page underneath does not
 * navigate.
 */
export function reopenGuide(): void {
  if (window.location.hash.includes('settings=1')) return;
  try {
    if (sessionStorage.getItem(GUIDE_READ_KEY) !== '1') return;
  } catch { return; }
  window.history.replaceState(null, '', settingsHref(window.location.hash));
}

/** Keep the working page mounted while Settings is open, including its draft. */
export function settingsHref(hash: string) {
  const location = parseLocation(hash);
  location.query.set('settings', '1');
  return locationHref(location);
}
