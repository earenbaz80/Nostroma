/**
 * The first-run tour, kept apart from the screen that draws it.
 *
 * The tour is seen once per installation, not once per chat: it is advice about
 * the app, so the same person opening a new window does not need it again. The
 * flag lives in this browser beside the other interface preferences, and the
 * Settings panel can replay it at any time without clearing the flag.
 */
export const APP_TOUR_KEY = 'nostroma.app-tour.v1';

/** The event a replay button sends; the app shell owns the open state. */
export const APP_TOUR_EVENT = 'nostroma:app-tour';

/** Whether the tour was finished or skipped on this installation. */
export function tourDone(): boolean {
  try { return localStorage.getItem(APP_TOUR_KEY) === 'done'; } catch { return false; }
}

/** Remember that the person finished or skipped it. */
export function markTourDone(): void {
  try { localStorage.setItem(APP_TOUR_KEY, 'done'); } catch { /* Private mode: it stays closed for this visit. */ }
}

/** Ask the app shell to show the tour again, from Settings or the palette. */
export function replayTour(): void {
  window.dispatchEvent(new Event(APP_TOUR_EVENT));
}
