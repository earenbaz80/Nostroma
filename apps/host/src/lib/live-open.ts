/**
 * When the dock opens itself on the Live tab.
 *
 * A page appearing in the project is worth one look: the person asked for a
 * page, and the dock is where it runs. Opening it on a timer would fight with
 * whoever is reading, so the rules are narrow:
 *   - the first look only records what is there. A page that was already in the
 *     project when the app started did not appear; it must not push the dock
 *     open by itself.
 *   - one page opens the dock once. A rewrite keeps the address, and an editor
 *     that saves by renaming takes the file away for a moment, so neither is a
 *     new page.
 *   - a different page is news again. Closing the dock is the answer for the page
 *     that was showing, and the record above keeps that one shut.
 */

export const LIVE_KEY = 'nostroma.workbench.live.v1';

/** What has been seen so far: whether the project was looked at, and which pages are already accounted for. */
export type PageWatch = { looked: boolean; seen: readonly string[] };

export const firstLook: PageWatch = { looked: false, seen: [] };

/** The follow switch the Live pane saved. A project is followed unless it was turned off. */
export function followsProject(): boolean {
  try {
    const saved = JSON.parse(localStorage.getItem(LIVE_KEY) ?? '{}') as { follow?: boolean };
    return saved.follow !== false;
  } catch {
    return true;
  }
}

/**
 * One look at the project's page, and whether this look is the one that opens the
 * dock. Returns the record to keep for the next look.
 */
export function watchPage(watch: PageWatch, page: string | null): { watch: PageWatch; open: boolean } {
  if (!page) return { watch: { looked: true, seen: watch.seen }, open: false };
  /* The first look only records: a page that was here before is already accounted
     for, so the look after it — a rewrite, a new stamp — has nothing to open. */
  if (!watch.looked) return { watch: { looked: true, seen: [...watch.seen, page] }, open: false };
  if (watch.seen.includes(page)) return { watch, open: false };
  return { watch: { looked: true, seen: [...watch.seen, page] }, open: true };
}
