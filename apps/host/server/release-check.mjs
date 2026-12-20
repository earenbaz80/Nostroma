/**
 * Checks the latest published GitHub release of Nostroma for Settings > About.
 *
 * The Android app has the same check (UpdateChecker.kt): GitHub's latest release
 * tag is compared numerically with the installed version, a "-beta" suffix does
 * not make a release newer, and a newer release offers the installer for this
 * system, or the release page when the release carries no installer.
 */
export const LATEST_RELEASE = 'https://api.github.com/repos/earenbaz80/Nostroma/releases/latest';
export const RELEASES_PAGE = 'https://github.com/earenbaz80/Nostroma/releases/latest';

const INSTALLER_ASSETS = {
  win32: /windows.*setup\.exe$/i,
  linux: /\.AppImage$/i,
  darwin: /\.dmg$/i,
};

function versionNumbers(version) {
  const core = String(version ?? '').trim().replace(/^[vV]/, '').split('-')[0].split('+')[0];
  return core.split('.').map(part => Number.parseInt(part, 10)).filter(Number.isFinite);
}

/** Numeric compare: "0.2.18" is newer than "0.2.17"; a "v" prefix or "-beta" suffix does not change the numbers. */
export function isNewerVersion(latest, current) {
  const left = versionNumbers(latest);
  const right = versionNumbers(current);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const a = left[i] ?? 0;
    const b = right[i] ?? 0;
    if (a !== b) return a > b;
  }
  return false;
}

/** The installer asset for this system when the release carries one. */
export function installerUrl(release, platform = process.platform) {
  const pattern = INSTALLER_ASSETS[platform];
  if (!pattern) return null;
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  for (const asset of assets) {
    if (!pattern.test(String(asset?.name ?? ''))) continue;
    const url = String(asset?.browser_download_url ?? '').trim();
    if (url) return url;
  }
  return null;
}

/** The link the Download button opens: this system's installer when present, else the release page. */
export function downloadUrl(release, platform = process.platform) {
  return installerUrl(release, platform) ?? (String(release?.html_url ?? '').trim() || RELEASES_PAGE);
}

/** The app section of the Settings update check, with the same fields as SoftwareUpdate. */
export async function checkLatestRelease({ currentVersion = null, platform = process.platform, fetcher = fetch } = {}) {
  const checkedAt = new Date().toISOString();
  const installedVersion = currentVersion ?? null;
  const row = fields => ({ installedVersion, canInstall: false, ...fields });
  let response;
  try {
    response = await fetcher(LATEST_RELEASE, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Nostroma-Desktop' },
      signal: AbortSignal.timeout(6000),
    });
  } catch (error) {
    return { checkedAt, update: row({ status: 'error', message: 'Could not check the latest version.', details: String(error?.message ?? error ?? '') || undefined }) };
  }
  if (response.status === 404) return { checkedAt, update: row({ status: 'no-releases', message: 'No version is published on GitHub yet.' }) };
  if (!response.ok) return { checkedAt, update: row({ status: 'error', message: 'Could not check the latest version.', details: `GitHub answered ${response.status}.` }) };
  let release;
  try {
    release = await response.json();
  } catch (error) {
    return { checkedAt, update: row({ status: 'error', message: 'Could not check the latest version.', details: String(error?.message ?? error ?? '') || undefined }) };
  }
  const latest = String(release?.tag_name ?? '').trim().replace(/^[vV]/, '');
  if (!latest) return { checkedAt, update: row({ status: 'error', message: 'Could not check the latest version.', details: 'The latest release has no version tag.' }) };
  if (!isNewerVersion(latest, currentVersion)) return { checkedAt, update: row({ status: 'current', latestVersion: latest, message: 'You have the latest version.' }) };
  return { checkedAt, update: row({ status: 'available', latestVersion: latest, releaseUrl: downloadUrl(release, platform), message: `A new version is available (${latest}).` }) };
}
