/**
 * Starting the host again on the profile just chosen, without closing the app.
 *
 * Every store in the host is built once, at import, from the active profile's folder (server/store.mjs): chats, spaces,
 * settings and models. A different profile is therefore a different process, and the host says so itself
 * (POST /api/app/restart). The shell that started it starts it again after exit code 75; a host nobody supervises leaves
 * a successor behind, waiting for the port.
 *
 * The page then waits for the host to go and come back and reloads: that reload is the app opening on the new profile,
 * with the gate asking for its password if it has one. Nothing here decides anything about the profiles; it only drives
 * the page through the restart.
 */

/**
 * How long the page waits for the host to answer again before it gives up and says so. Above both numbers in the host:
 * its own deadline to leave (45 seconds) and the wait its successor gives the port (60 seconds).
 */
const COME_BACK_LIMIT = 60_000;

/** Asks the host to start again; a host that cannot (an older shell, the app window) answers 409 and the panel says so. */
export async function restartHost(): Promise<void> {
    const answer = await fetch('/api/app/restart', { method: 'POST', headers: { 'x-nostroma-client': 'ui' } });
    if (answer.ok)
        return;
    const body = await answer.text().catch(() => '');
    let said = body;
    try {
        said = (JSON.parse(body) as { error?: string }).error ?? body;
    } catch { /* not JSON: the text is the message */ }
    throw new Error(said || 'The host did not start again.');
}

/**
 * Waits for the host to leave and answer again, then reloads the page. True when it reloaded, false when the host did
 * not come back: the page then stays as it is, with the note that the choice takes effect the next time it opens.
 */
export async function reloadWhenHostIsBack(): Promise<boolean> {
    const deadline = Date.now() + COME_BACK_LIMIT;
    let gone = false;
    while (Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 400));
        try {
            const answer = await fetch('/api/health', { cache: 'no-store' });
            /* The old host answers until it exits, so only a host that was gone and is back counts. */
            if (answer.ok && gone) {
                location.reload();
                return true;
            }
        } catch {
            gone = true;
        }
    }
    return false;
}
