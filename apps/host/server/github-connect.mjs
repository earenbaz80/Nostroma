/**
 * The guided GitHub sign-in: GitHub's OAuth device flow with Nostroma's own
 * OAuth App.
 *
 * The browser opens GitHub's device page, not Git Credential Manager, and the
 * person enters the short code the app shows. The OAuth App needs Device Flow
 * enabled. Its client ID is public; the client secret is never used, never
 * asked for and never stored.
 *
 * The device code is the secret half of the flow: the route keeps it in memory
 * and uses it to poll GitHub. Only the short user code and the verification
 * address reach the page.
 */

const DEVICE_CODE_URL = 'https://github.com/login/device/code';
const ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
const DEVICE_SCOPE = 'repo';
const REQUEST_TIMEOUT = 20_000;
const DEFAULT_INTERVAL = 5;
const DEFAULT_EXPIRES_IN = 900;

export class GithubOAuthError extends Error {
  constructor(message, code = 'oauth-error', extra = {}) {
    super(message);
    this.name = 'GithubOAuthError';
    this.code = code;
    Object.assign(this, extra);
  }
}

const fail = (code, message, extra) => new GithubOAuthError(message, code, extra);

/** A client ID is public, but it is still one token: spaces and punctuation mean a bad paste. */
export function normalizeClientId(value) {
  const id = String(value ?? '').trim();
  if (!id) return '';
  if (id.length > 200 || !/^[A-Za-z0-9._-]+$/.test(id)) {
    throw fail('bad-client-id', 'That is not a GitHub OAuth App client ID. Check it and try again.');
  }
  return id;
}

/** GitHub must send its own device page: never open an address from a changed answer. */
export function githubVerificationUri(value) {
  let url;
  try { url = new URL(String(value ?? '')); }
  catch { throw fail('bad-answer', 'GitHub did not send a sign-in address. Try again.'); }
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.pathname !== '/login/device') {
    throw fail('bad-answer', 'GitHub did not send a sign-in address. Try again.');
  }
  return url.toString();
}

async function postForm(url, fields, { fetchImpl = fetch, timeout = REQUEST_TIMEOUT } = {}) {
  let answer;
  try {
    answer = await fetchImpl(url, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(fields).toString(),
      signal: AbortSignal.timeout(timeout),
    });
  } catch (e) {
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') {
      throw fail('timeout', 'GitHub did not answer in time. Try again.');
    }
    throw fail('unreachable', 'Nostroma could not reach github.com. Check your connection and try again.');
  }

  const text = await answer.text().catch(() => '');
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* a non-JSON error page is named below */ }
  if (!answer.ok) {
    if (data?.error === 'device_flow_disabled') {
      throw fail('device-flow-disabled', 'Device Flow is not enabled for this OAuth App. Enable it in the OAuth App settings and try again.');
    }
    if (data?.error === 'incorrect_client_credentials' || answer.status === 404) {
      throw fail('bad-client-id', 'GitHub did not accept that OAuth App client ID. Check it and try again.');
    }
    throw fail('github-error', typeof data?.error_description === 'string' ? data.error_description : `GitHub answered ${answer.status}.`);
  }
  if (!data || typeof data !== 'object') {
    throw fail('bad-answer', 'GitHub did not answer the sign-in request. Try again.');
  }
  return data;
}

/**
 * Step 1: ask GitHub for a short code for the person and a device code for the
 * app. Nothing is saved here.
 */
export async function requestDeviceCode({ clientId, fetchImpl = fetch } = {}) {
  const id = normalizeClientId(clientId);
  if (!id) throw fail('no-client-id', 'Add the client ID of your GitHub OAuth App in Settings first.');
  const data = await postForm(DEVICE_CODE_URL, { client_id: id, scope: DEVICE_SCOPE }, { fetchImpl });

  const deviceCode = typeof data.device_code === 'string' ? data.device_code.trim() : '';
  const userCode = typeof data.user_code === 'string' ? data.user_code.trim() : '';
  if (!deviceCode || !userCode) throw fail('bad-answer', 'GitHub did not send a sign-in code. Try again.');
  const verificationUri = githubVerificationUri(data.verification_uri);
  const expiresIn = Math.max(60, Math.min(1800, Number(data.expires_in) || DEFAULT_EXPIRES_IN));
  const interval = Math.max(5, Math.min(60, Number(data.interval) || DEFAULT_INTERVAL));
  return { deviceCode, userCode, verificationUri, expiresIn, interval };
}

/**
 * Step 2: one poll. GitHub says whether the person has approved the code yet.
 * `slow_down` adds five seconds to the wait between polls.
 */
export async function pollAccessToken({ clientId, deviceCode, fetchImpl = fetch } = {}) {
  const id = normalizeClientId(clientId);
  if (!id || !deviceCode) throw fail('bad-request', 'The GitHub sign-in was not started. Connect again.');
  const data = await postForm(ACCESS_TOKEN_URL, {
    client_id: id,
    device_code: String(deviceCode),
    grant_type: DEVICE_GRANT,
  }, { fetchImpl });

  if (typeof data.access_token === 'string' && data.access_token) {
    return { token: data.access_token, scope: String(data.scope ?? '') };
  }
  if (data.error === 'authorization_pending') return { pending: true };
  if (data.error === 'slow_down') return { pending: true, slowDown: true, interval: Number(data.interval) || undefined };
  if (data.error === 'access_denied') throw fail('denied', 'GitHub cancelled the sign-in.');
  if (data.error === 'expired_token' || data.error === 'incorrect_device_code') {
    throw fail('expired', 'The GitHub sign-in code expired. Connect again.');
  }
  if (data.error === 'device_flow_disabled') {
    throw fail('device-flow-disabled', 'Device Flow is not enabled for this OAuth App. Enable it in the OAuth App settings and try again.');
  }
  if (data.error === 'incorrect_client_credentials') {
    throw fail('bad-client-id', 'GitHub did not accept that OAuth App client ID. Check it and try again.');
  }
  const said = typeof data.error_description === 'string' ? data.error_description.trim().slice(0, 300) : '';
  throw fail('oauth-failed', said || 'GitHub did not finish the sign-in. Try again.');
}
