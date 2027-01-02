/**
 * Public security advisories for one npm package and version, from OSV
 * (https://osv.dev). Nono's anticipation feature asks this only when the person
 * turned its switch on. The query carries a package name and an exact version
 * and nothing else: no path, no file, no project name, no code.
 *
 * A failed or unavailable lookup answers an empty list: the feature says
 * nothing rather than turning a network problem into a bubble.
 */

export const OSV_QUERY_URL = 'https://api.osv.dev/v1/query';
export const OSV_ADVISORY_BASE = 'https://osv.dev/vulnerability/';
export const ADVISORY_TIMEOUT_MS = 5000;
export const ADVISORY_MAX_RESULTS = 3;

const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const PACKAGE_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const ADVISORY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,}$/;

/** The one request this feature sends: a public package name and exact version, or null. */
export function advisoryRequest({ name, version } = {}) {
  const cleanName = String(name ?? '').trim().toLowerCase();
  const cleanVersion = String(version ?? '').trim();
  if (!cleanName || cleanName.length > 214 || !PACKAGE_NAME.test(cleanName)) return null;
  if (!cleanVersion || cleanVersion.length > 64 || !PACKAGE_VERSION.test(cleanVersion)) return null;
  return { name: cleanName, version: cleanVersion };
}

/** The advisories OSV answered, as short entries with their public page. */
export function parseAdvisories(json) {
  const list = Array.isArray(json?.vulns) ? json.vulns : [];
  const out = [];
  for (const item of list) {
    if (out.length >= ADVISORY_MAX_RESULTS) break;
    const id = typeof item?.id === 'string' ? item.id.trim().slice(0, 80) : '';
    if (!ADVISORY_ID.test(id)) continue;
    const raw = typeof item?.summary === 'string' && item.summary.trim()
      ? item.summary
      : typeof item?.details === 'string' ? item.details : '';
    const summary = raw.replace(/\s+/g, ' ').trim().slice(0, 160) || id;
    const severity = typeof item?.database_specific?.severity === 'string'
      ? item.database_specific.severity.replace(/\s+/g, ' ').trim().slice(0, 24)
      : '';
    out.push({ id, summary, url: `${OSV_ADVISORY_BASE}${encodeURIComponent(id)}`, ...(severity ? { severity } : {}) });
  }
  return out;
}

/** Ask OSV for one package and version. `fetchImpl` is injectable for tests; nothing here throws. */
export async function queryAdvisory({ name, version, fetchImpl = fetch, timeoutMs = ADVISORY_TIMEOUT_MS } = {}) {
  const request = advisoryRequest({ name, version });
  if (!request) return { advisories: [] };
  try {
    const response = await fetchImpl(OSV_QUERY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ package: { name: request.name, ecosystem: 'npm' }, version: request.version }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response?.ok) return { advisories: [] };
    return { advisories: parseAdvisories(await response.json()) };
  } catch { /* offline, timed out or refused: no notice is better than a wrong one */ }
  return { advisories: [] };
}
