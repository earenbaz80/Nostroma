/**
 * Preloaded into a host process (`node --import`) to test the GitHub release check without the network.
 *
 * Every fetch to an address that is not this computer is written to NOSTROMA_NET_LOG. The GitHub
 * latest-release URL answers with the JSON file in NOSTROMA_TEST_GITHUB_RELEASE_FILE; every other
 * outside address fails the way an unplugged machine does. Loopback calls pass through, so the host's
 * own traffic and the test's requests still work.
 */
import { appendFileSync, readFileSync } from 'node:fs';

const real = globalThis.fetch;
const log = process.env.NOSTROMA_NET_LOG;
const releaseFile = process.env.NOSTROMA_TEST_GITHUB_RELEASE_FILE;
const latestRelease = 'https://api.github.com/repos/earenbaz80/Nostroma/releases/latest';
const loopback = host => host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';

globalThis.fetch = function githubReleaseFetch(input, init) {
  let url;
  try { url = new URL(typeof input === 'string' ? input : input?.url ?? String(input)); } catch { return real(input, init); }
  if (loopback(url.hostname)) return real(input, init);
  if (log) appendFileSync(log, `${url.href}\n`);
  if (url.href === latestRelease && releaseFile) {
    return Promise.resolve(new Response(readFileSync(releaseFile, 'utf8'), { status: 200, headers: { 'content-type': 'application/json' } }));
  }
  const error = new TypeError('fetch failed');
  error.cause = Object.assign(new Error(`getaddrinfo ENOTFOUND ${url.hostname}`), { code: 'ENOTFOUND' });
  return Promise.reject(error);
};
