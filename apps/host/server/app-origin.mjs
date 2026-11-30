/**
 * Which origins may call the app's own API.
 *
 * The app answers on one origin: its host and its port. The preview used to share
 * that origin (it lived under `/api/preview`), and the guard only looked at the
 * hostname, so any page on loopback — a preview served from another port
 * included — could call host controls. Now the preview has an origin of its own
 * and the guard compares host **and** port: the app's own origin passes, another
 * port does not.
 *
 * The dev server is the one exception, and it is listed rather than assumed: Vite
 * serves the UI on :5199 and proxies `/api` to the host, so its requests carry the
 * Vite origin. `NOSTROMA_ALLOWED_ORIGINS` names it, which is also how a person can
 * name a larger origin (a tunnel front) without the guard guessing.
 */

/** The `host:port` of an address, or null when it is not one. */
export function originHost(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

/** The `host:port` of a request's Host header, or null. */
export function requestHost(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    return new URL(`http://${value}`).host.toLowerCase();
  } catch {
    return null;
  }
}

/** Whether `origin` is the app's own origin, or one of the listed exceptions. */
export function isAppOrigin(origin, hostHeader, extra = []) {
  const seen = originHost(origin);
  if (!seen) return false;
  const own = requestHost(hostHeader);
  if (own && seen === own) return true;
  return extra.some((entry) => originHost(entry) === seen);
}

/** The comma-separated list in NOSTROMA_ALLOWED_ORIGINS, as addresses. */
export function allowedOrigins(value) {
  return String(value ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);
}
