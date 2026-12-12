import test from 'node:test';
import assert from 'node:assert/strict';
import { GithubOAuthError, normalizeClientId, pollAccessToken, requestDeviceCode } from '../server/github-connect.mjs';
import { handleGithub, matchGithub } from '../server/github-route.mjs';

const answer = (message, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => typeof message === 'string' ? message : JSON.stringify(message),
});

const requestBody = body => ({
  async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); },
});

const storeFor = (github = null, githubOAuthClientId = null) => {
  const state = { github, githubOAuthClientId };
  return {
    HOME: '/home/ada',
    PROFILES: { describe: () => ({ id: 'next-profile', running: 'profile-a' }) },
    get: () => state,
    update: patch => Object.assign(state, patch),
    state,
  };
};

const response = () => ({
  status: 0,
  body: null,
  writeHead(status) { this.status = status; },
  end(text) { this.body = JSON.parse(text); },
});

test('the OAuth client ID route is one of the GitHub paths', () => {
  assert.equal(matchGithub('/api/github/oauth'), true);
  assert.equal(matchGithub('/api/github/connect'), true);
  assert.equal(matchGithub('/api/github/oauth/extra'), false);
});

test('the client ID is one public token, not a secret or a sentence', () => {
  assert.equal(normalizeClientId('  Ov23liAbCdEf  '), 'Ov23liAbCdEf');
  assert.equal(normalizeClientId(''), '');
  assert.throws(() => normalizeClientId('not a client id'), error => error.code === 'bad-client-id');
});

test('starting the device flow asks GitHub for a code and a device page, and never sends the client secret', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return answer({
      device_code: 'device-secret',
      user_code: 'WDJB-MJHT',
      verification_uri: 'https://github.com/login/device',
      expires_in: 900,
      interval: 5,
    });
  };
  const got = await requestDeviceCode({ clientId: 'client-id', fetchImpl });
  assert.deepEqual(got, {
    deviceCode: 'device-secret',
    userCode: 'WDJB-MJHT',
    verificationUri: 'https://github.com/login/device',
    expiresIn: 900,
    interval: 5,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://github.com/login/device/code');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.accept, 'application/json');
  assert.equal(calls[0].options.headers['content-type'], 'application/x-www-form-urlencoded');
  const body = new URLSearchParams(calls[0].options.body);
  assert.equal(body.get('client_id'), 'client-id');
  assert.equal(body.get('scope'), 'repo');
  assert.equal(body.has('client_secret'), false);
});

test('a device page that is not GitHub is refused before the browser opens it', async () => {
  const fetchImpl = async () => answer({
    device_code: 'device-secret',
    user_code: 'WDJB-MJHT',
    verification_uri: 'https://evil.example/login/device',
  });
  await assert.rejects(() => requestDeviceCode({ clientId: 'client-id', fetchImpl }), error => error.code === 'bad-answer');
});

test('polling says pending, slows down when GitHub asks, and returns the token when approved', async () => {
  const replies = [
    { error: 'authorization_pending' },
    { error: 'slow_down', interval: 10 },
    { access_token: 'secret-token', scope: 'repo' },
  ];
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return answer(replies.shift());
  };
  assert.deepEqual(await pollAccessToken({ clientId: 'client-id', deviceCode: 'device', fetchImpl }), { pending: true });
  assert.deepEqual(await pollAccessToken({ clientId: 'client-id', deviceCode: 'device', fetchImpl }), { pending: true, slowDown: true, interval: 10 });
  assert.deepEqual(await pollAccessToken({ clientId: 'client-id', deviceCode: 'device', fetchImpl }), { token: 'secret-token', scope: 'repo' });
  assert.equal(calls.length, 3);
  assert.equal(calls[0].url, 'https://github.com/login/oauth/access_token');
  const body = new URLSearchParams(calls[0].options.body);
  assert.equal(body.get('client_id'), 'client-id');
  assert.equal(body.get('device_code'), 'device');
  assert.equal(body.get('grant_type'), 'urn:ietf:params:oauth:grant-type:device_code');
  assert.equal(body.has('client_secret'), false);
});

test('a cancelled code, an expired code and a disabled device flow have their own answers', async () => {
  const code = async (error, wanted) => {
    const fetchImpl = async () => answer({ error });
    await assert.rejects(
      () => pollAccessToken({ clientId: 'client-id', deviceCode: 'device', fetchImpl }),
      e => e instanceof GithubOAuthError && e.code === wanted,
    );
  };
  await code('access_denied', 'denied');
  await code('expired_token', 'expired');
  await code('device_flow_disabled', 'device-flow-disabled');
  await code('incorrect_client_credentials', 'bad-client-id');
});

test('the route starts a pending sign-in and keeps the device code out of the page', async () => {
  const store = storeFor(null, 'client-id');
  const res = response();
  const calls = [];
  let clock = 1_000_000;
  const startOauth = async options => {
    calls.push(options);
    return { deviceCode: 'device-secret', userCode: 'WDJB-MJHT', verificationUri: 'https://github.com/login/device', expiresIn: 900, interval: 5 };
  };
  await handleGithub({
    req: {}, res, method: 'POST', path: '/api/github/connect', store, env: {},
    startOauth, pollOauth: async () => { throw new Error('must not poll yet'); }, now: () => clock,
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, {
    status: 'pending',
    userCode: 'WDJB-MJHT',
    verificationUri: 'https://github.com/login/device',
    expiresIn: 900,
    retryAfter: 5,
  });
  assert.deepEqual(calls, [{ clientId: 'client-id' }]);
  assert.equal(store.state.github, null);
  assert.equal(JSON.stringify(res.body).includes('device-secret'), false);

  const soon = response();
  await handleGithub({
    req: {}, res: soon, method: 'GET', path: '/api/github/connect', store, env: {}, now: () => clock + 1000,
    pollOauth: async () => { throw new Error('must wait for the interval'); },
  });
  assert.equal(soon.body.status, 'pending');
  assert.equal(soon.body.retryAfter, 4);
});

test('the poll saves the verified account once, and the next poll is idle', async () => {
  const store = storeFor(null, 'client-id');
  const res = response();
  let clock = 1_000_000;
  const startOauth = async () => ({ deviceCode: 'device-secret', userCode: 'WDJB-MJHT', verificationUri: 'https://github.com/login/device', expiresIn: 900, interval: 5 });
  const polls = [];
  const pollOauth = async options => {
    polls.push(options);
    return polls.length === 1 ? { pending: true } : { token: 'secret-token' };
  };
  const accounts = [];
  const account = async token => { accounts.push(token); return { login: 'ada', name: 'Ada', email: 'ada@example.com' }; };

  await handleGithub({ req: {}, res, method: 'POST', path: '/api/github/connect', store, env: {}, startOauth, pollOauth, account, now: () => clock });
  const firstPoll = response();
  clock += 5000;
  await handleGithub({ req: {}, res: firstPoll, method: 'GET', path: '/api/github/connect', store, env: {}, pollOauth, account, now: () => clock });
  assert.equal(firstPoll.body.status, 'pending');
  assert.equal(polls.length, 1);
  assert.equal(accounts.length, 0);

  const secondPoll = response();
  clock += 5000;
  await handleGithub({ req: {}, res: secondPoll, method: 'GET', path: '/api/github/connect', store, env: {}, pollOauth, account, now: () => clock });
  assert.deepEqual(secondPoll.body, { status: 'connected', connected: true, login: 'ada' });
  assert.equal(polls[1].clientId, 'client-id');
  assert.equal(polls[1].deviceCode, 'device-secret');
  assert.deepEqual(accounts, ['secret-token']);
  assert.deepEqual(store.state.github, {
    token: 'secret-token', login: 'ada', name: 'Ada', email: 'ada@example.com', method: 'oauth',
  });

  const after = response();
  await handleGithub({ req: {}, res: after, method: 'GET', path: '/api/github/connect', store, env: {}, now: () => clock });
  assert.deepEqual(after.body, { status: 'idle' });
});

test('the route refuses to start without a client ID and says where to put it', async () => {
  const store = storeFor();
  const res = response();
  await handleGithub({
    req: {}, res, method: 'POST', path: '/api/github/connect', store, env: {},
    startOauth: async () => { throw new Error('must not start'); },
  });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /client ID/);
  assert.equal(store.state.github, null);
});

test('the client ID is saved for this profile and the environment is the fallback', async () => {
  const store = storeFor();
  const saved = response();
  await handleGithub({
    req: requestBody({ clientId: '  Ov23liAbCdEf  ' }), res: saved, method: 'POST', path: '/api/github/oauth', store, env: {},
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body, { clientId: 'Ov23liAbCdEf', configured: true });
  assert.equal(store.state.githubOAuthClientId, 'Ov23liAbCdEf');

  const fromEnv = response();
  await handleGithub({
    req: {}, res: fromEnv, method: 'GET', path: '/api/github/oauth', store: storeFor(), env: { NOSTROMA_GITHUB_CLIENT_ID: 'env-id' },
  });
  assert.deepEqual(fromEnv.body, { clientId: 'env-id', configured: true });

  const bad = response();
  await handleGithub({
    req: requestBody({ clientId: 'not a client id' }), res: bad, method: 'POST', path: '/api/github/oauth', store, env: {},
  });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /client ID/);
});

test('a cancellation or an expired code ends the pending sign-in', async () => {
  for (const [code, status] of [['denied', 'denied'], ['expired', 'expired']]) {
    const store = storeFor(null, 'client-id');
    let clock = 1_000_000;
    const startOauth = async () => ({ deviceCode: 'device-secret', userCode: 'WDJB-MJHT', verificationUri: 'https://github.com/login/device', expiresIn: 900, interval: 5 });
    await handleGithub({
      req: {}, res: response(), method: 'POST', path: '/api/github/connect', store, env: {}, startOauth, now: () => clock,
    });
    const polled = response();
    clock += 5000;
    await handleGithub({
      req: {}, res: polled, method: 'GET', path: '/api/github/connect', store, env: {}, now: () => clock,
      pollOauth: async () => { throw Object.assign(new Error(code), { code }); },
    });
    assert.equal(polled.status, 200);
    assert.deepEqual(polled.body, { status });

    const after = response();
    await handleGithub({ req: {}, res: after, method: 'GET', path: '/api/github/connect', store, env: {}, now: () => clock });
    assert.deepEqual(after.body, { status: 'idle' });
  }
});

test('disconnecting clears the pending sign-in for this profile', async () => {
  const store = storeFor({ token: 'old', login: 'ada' }, 'client-id');
  let clock = 1_000_000;
  await handleGithub({
    req: {}, res: response(), method: 'POST', path: '/api/github/connect', store, env: {}, now: () => clock,
    startOauth: async () => ({ deviceCode: 'device-secret', userCode: 'WDJB-MJHT', verificationUri: 'https://github.com/login/device', expiresIn: 900, interval: 5 }),
  });
  const cleared = response();
  await handleGithub({ req: {}, res: cleared, method: 'DELETE', path: '/api/github', store, env: {} });
  assert.deepEqual(cleared.body, { connected: false, login: '' });
  assert.equal(store.state.github, null);
  const after = response();
  await handleGithub({ req: {}, res: after, method: 'GET', path: '/api/github/connect', store, env: {}, now: () => clock });
  assert.deepEqual(after.body, { status: 'idle' });
});
