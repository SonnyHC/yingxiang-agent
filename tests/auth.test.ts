import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { env } from 'cloudflare:workers';
import {
  createLoginLimiter, isSameOrigin, issueSession, loginConfig,
  SESSION_COOKIE, SESSION_SECONDS, sessionCookie, sessionFromCookie,
  verifyCredentials, verifySession, type LoginConfig,
} from '../lib/auth-core';
import { requireApiSession, requestSession } from '../lib/auth-server';
import { POST as loginPost } from '../app/api/auth/login/route';
import { POST as logoutPost } from '../app/api/auth/logout/route';
import { GET as sessionGet } from '../app/api/auth/session/route';
import { GET as statusGet } from '../app/api/status/route';
import { POST as analyzePost } from '../app/api/analyze/route';
import { POST as chatPost } from '../app/api/chat/route';
import {
  syntheticAuthBindings as environment, syntheticPassword as password,
  syntheticPasswordHash as passwordHash, syntheticSalt as salt, syntheticUsername as username,
} from './auth-fixture.mjs';

// All credentials and bindings in this file are synthetic. No HTTP requests,
// real environment files, model calls, or patient data are used.
const config = loginConfig(environment)!;
const fakeBindings = env as Record<string, unknown>;
const epoch = 1_800_000_000_000;
let requestSequence = 0;
let externalCalls = 0;
globalThis.fetch = async () => {
  externalCalls++;
  throw new Error('External network disabled for authentication tests');
};

beforeEach(() => {
  for (const key of Object.keys(fakeBindings)) delete fakeBindings[key];
  Object.assign(fakeBindings, environment);
  externalCalls = 0;
});

function request(path: string, init: RequestInit = {}) {
  return new Request(`https://auth-test.invalid${path}`, init);
}

function loginRequest(body: unknown = { username, password }, extraHeaders: Record<string, string> = {}, rawBody?: string) {
  return request('/api/auth/login', {
    method: 'POST',
    headers: {
      origin: 'https://auth-test.invalid',
      'content-type': 'application/json',
      'sec-fetch-site': 'same-origin',
      'cf-connecting-ip': `synthetic-client-${requestSequence++}`,
      ...extraHeaders,
    },
    body: rawBody ?? JSON.stringify(body),
  });
}

function expectNoStore(response: Response) {
  const policy = response.headers.get('cache-control') || '';
  assert.match(policy, /(?:^|,)\s*private(?:,|$)/);
  assert.match(policy, /(?:^|,)\s*no-store(?:,|$)/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
}

function signedPayload(payload: unknown, signingConfig = config) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${createHmac('sha256', JSON.stringify(signingConfig)).update(body).digest('base64url')}`;
}

function validPayload() {
  return { v: 1, iat: epoch, exp: epoch + SESSION_SECONDS * 1000, nonce: 'A'.repeat(22) };
}

test('configuration fails closed for absent, partial, or malformed bindings', () => {
  assert.deepEqual(config, { username, passwordHash, sessionSecret: environment.APP_SESSION_SECRET });
  assert.equal(loginConfig({}), null);
  for (const key of Object.keys(environment)) {
    assert.equal(loginConfig({ ...environment, [key]: undefined }), null);
    assert.equal(loginConfig({ ...environment, [key]: '' }), null);
    assert.equal(loginConfig({ ...environment, [key]: 123 }), null);
  }
  for (const hash of [
    password, passwordHash.replace('100000', '1'), passwordHash.replace('100000', '999999'),
    passwordHash.replace(salt, 'aa'), `${passwordHash}extra`,
  ]) assert.equal(loginConfig({ ...environment, APP_LOGIN_PASSWORD_HASH: hash }), null);
  for (const secret of ['a'.repeat(63), 'a'.repeat(65), 'z'.repeat(64)]) {
    assert.equal(loginConfig({ ...environment, APP_SESSION_SECRET: secret }), null);
  }
  assert.equal(loginConfig({ ...environment, APP_LOGIN_USERNAME: 'a'.repeat(129) }), null);
});

test('credentials require both exact username and exact password', async () => {
  assert.equal(await verifyCredentials(config, username, password), true);
  assert.equal(await verifyCredentials(config, 'wrong-account', password), false);
  assert.equal(await verifyCredentials(config, username, 'wrong-password'), false);
  assert.equal(await verifyCredentials(config, username.toUpperCase(), password), false);
  assert.equal(await verifyCredentials(config, username, `${password} `), false);
  assert.equal(await verifyCredentials(config, '', ''), false);
});

test('session uses an unpredictable nonce, expires at eight hours, and exposes no credentials', async () => {
  const token = await issueSession(config, epoch);
  assert.notEqual(token, await issueSession(config, epoch));
  const payload = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());
  assert.deepEqual(Object.keys(payload).sort(), ['exp', 'iat', 'nonce', 'v']);
  assert.equal(payload.exp - payload.iat, 8 * 60 * 60 * 1000);
  assert.equal(payload.nonce.length, 22);
  assert.equal(JSON.stringify(payload).includes(username), false);
  assert.equal(JSON.stringify(payload).includes(password), false);
  assert.deepEqual(await verifySession(config, token, epoch), { expiresAt: epoch + SESSION_SECONDS * 1000 });
  assert.ok(await verifySession(config, token, epoch + SESSION_SECONDS * 1000 - 1));
  assert.equal(await verifySession(config, token, epoch + SESSION_SECONDS * 1000), null);
  assert.equal(await verifySession(config, token, epoch - 1), null, 'future-issued sessions are rejected');
});

test('session rejects payload/signature tampering, malformed encoding, and oversized input', async () => {
  const token = await issueSession(config, epoch);
  const [body, signature] = token.split('.');
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
  payload.exp += 60_000;
  const changedBody = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const changedSignature = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
  for (const value of [
    undefined, '', 'not-a-session', `${changedBody}.${signature}`, `${body}.${changedSignature}`,
    `${token}.extra`, `${body}.`, `.${signature}`, `${body}.${signature}=`, `${body}.!!!!`,
    `${body}.${Buffer.alloc(31).toString('base64url')}`, 'a'.repeat(1025),
  ]) assert.equal(await verifySession(config, value, epoch), null);
});

test('even correctly signed payloads require expected version, lifetime, timestamps, and nonce', async () => {
  const candidate = validPayload();
  for (const payload of [
    null, {}, { ...candidate, v: 2 }, { ...candidate, iat: String(epoch) },
    { ...candidate, iat: epoch + 0.5 }, { ...candidate, iat: epoch + 1, exp: candidate.exp + 1 },
    { ...candidate, exp: epoch }, { ...candidate, exp: candidate.exp + 1 },
    { ...candidate, exp: Number.MAX_SAFE_INTEGER + 1 }, { ...candidate, nonce: '' },
    { ...candidate, nonce: 'x'.repeat(23) }, { ...candidate, nonce: '/'.repeat(22) },
  ]) assert.equal(await verifySession(config, signedPayload(payload), epoch), null);
});

test('rotating the secret, username, or password hash invalidates existing sessions', async () => {
  const token = await issueSession(config, epoch);
  const rotated: LoginConfig[] = [
    { ...config, sessionSecret: '33'.repeat(32) },
    { ...config, username: 'other-synthetic-reviewer' },
    { ...config, passwordHash: passwordHash.slice(0, -64) + '44'.repeat(32) },
  ];
  for (const next of rotated) {
    assert.equal(await verifySession(next, token, epoch), null);
    assert.ok(await verifySession(next, await issueSession(next, epoch), epoch));
  }
});

test('cookie parser rejects duplicates, ambiguous names, and missing session values', () => {
  assert.equal(sessionFromCookie(null), undefined);
  assert.equal(sessionFromCookie('other=value'), undefined);
  assert.equal(sessionFromCookie(`${SESSION_COOKIE}=token`), 'token');
  assert.equal(sessionFromCookie(` other=value ; ${SESSION_COOKIE}=token ; another=value `), 'token');
  assert.equal(sessionFromCookie(`${SESSION_COOKIE}=first; ${SESSION_COOKIE}=second`), undefined);
  assert.equal(sessionFromCookie(`${SESSION_COOKIE}=token; ${SESSION_COOKIE}=token`), undefined);
  assert.equal(sessionFromCookie(`${SESSION_COOKIE}_extra=token`), undefined);
  assert.equal(sessionFromCookie(`${SESSION_COOKIE.toUpperCase()}=token`), undefined);
  assert.equal(sessionFromCookie(`${SESSION_COOKIE} =token`), undefined);
});

test('session cookies are host-only HttpOnly, scoped to root, with correct local/HTTPS security', () => {
  for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://[::1]:5173']) {
    const cookie = sessionCookie(new Request(`${origin}/api/auth/login`), 'synthetic-token');
    assert.match(cookie, /; Path=\//);
    assert.match(cookie, /; HttpOnly/);
    assert.match(cookie, /; SameSite=Lax/);
    assert.match(cookie, new RegExp(`; Max-Age=${SESSION_SECONDS}(?:;|$)`));
    assert.doesNotMatch(cookie, /; Secure|Domain=/i);
  }
  for (const origin of ['https://auth-test.invalid', 'https://localhost:5173', 'http://auth-test.invalid', 'http://localhost.attacker.invalid']) {
    assert.match(sessionCookie(new Request(`${origin}/api/auth/login`), 'synthetic-token'), /; Secure$/);
  }
  const cleared = sessionCookie(request('/api/auth/logout'), '', true);
  assert.match(cleared, new RegExp(`^${SESSION_COOKIE}=;`));
  assert.match(cleared, /; Max-Age=0;/);
  assert.match(cleared, /; Path=\/; HttpOnly; SameSite=Lax;/);
});

test('state-changing auth requests require an exact Origin and reject cross-site or same-site fetches', () => {
  const headers = { origin: 'https://auth-test.invalid', 'sec-fetch-site': 'same-origin' };
  assert.equal(isSameOrigin(request('/api/auth/login', { headers })), true);
  assert.equal(isSameOrigin(request('/api/auth/login', { headers: { origin: headers.origin } })), true);
  const rejectedHeaders: Record<string, string>[] = [
    {}, { origin: 'null' }, { origin: 'http://auth-test.invalid' },
    { origin: 'https://auth-test.invalid:8443' }, { origin: 'https://evil.invalid' },
    { origin: 'https://auth-test.invalid.evil.invalid' },
    { ...headers, 'sec-fetch-site': 'cross-site' }, { ...headers, 'sec-fetch-site': 'same-site' },
  ];
  for (const changed of rejectedHeaders) assert.equal(isSameOrigin(request('/api/auth/login', { headers: changed })), false);
});

test('login limiter admits at most five concurrent attempts and resets only after expiry or clear', async () => {
  const limiter = createLoginLimiter();
  const admitted = await Promise.all(Array.from({ length: 25 }, () => Promise.resolve().then(() => limiter.take('shared', epoch))));
  assert.equal(admitted.filter(value => value === 0).length, 5);
  assert.equal(admitted.filter(value => value === 900).length, 20);
  assert.equal(limiter.take('shared', epoch + 899_001), 1);
  assert.equal(limiter.take('shared', epoch + 900_000), 0);
  limiter.clear('shared');
  assert.equal(limiter.take('shared', epoch + 900_001), 0);
});

test('login limiter bounds its capacity without evicting active buckets to admit new addresses', () => {
  const limiter = createLoginLimiter(2);
  assert.equal(limiter.take('client-a', epoch), 0);
  assert.equal(limiter.take('client-b', epoch), 0);
  for (let i = 0; i < 5000; i++) assert.equal(limiter.take(`new-${i}`, epoch), 60);
  for (let i = 0; i < 4; i++) assert.equal(limiter.take('client-a', epoch), 0);
  assert.equal(limiter.take('client-a', epoch), 900);
  assert.equal(limiter.take('new-after-expiry', epoch + 900_000), 0);
  assert.equal(limiter.take('another-after-expiry', epoch + 900_000), 0);
  assert.equal(limiter.take('overflow-after-expiry', epoch + 900_000), 60);
});

test('missing configuration denies login, session endpoint, server session lookup, and all business APIs', async () => {
  delete fakeBindings.APP_SESSION_SECRET;
  const login = await loginPost(loginRequest());
  const session = await sessionGet(request('/api/auth/session'));
  assert.equal(login.status, 503);
  assert.equal(session.status, 503);
  assert.equal(await requestSession(new Headers()), null);
  for (const [path, handler] of [
    ['/api/status', statusGet], ['/api/analyze', analyzePost], ['/api/chat', chatPost],
  ] as const) {
    const denied = await handler(request(path));
    assert.equal(denied.status, 503);
    expectNoStore(denied);
  }
  assert.equal(externalCalls, 0);
});

test('business API guards reject before consuming a body or calling providers', async () => {
  for (const [path, handler] of [
    ['/api/analyze', analyzePost], ['/api/chat', chatPost],
  ] as const) {
    const candidate = request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"malformed":' });
    const response = await handler(candidate);
    assert.equal(response.status, 401);
    assert.equal(candidate.bodyUsed, false);
    assert.deepEqual(await response.json(), { error: '请先登录。', code: 'AUTH_REQUIRED' });
    expectNoStore(response);
  }
  assert.equal((await statusGet(request('/api/status'))).status, 401);
  assert.equal(externalCalls, 0);
});

test('wrong account and wrong password return the same safe error without setting cookies', async () => {
  const wrongUser = await loginPost(loginRequest({ username: 'wrong-account', password }));
  const wrongPassword = await loginPost(loginRequest({ username, password: 'wrong-password' }));
  assert.equal(wrongUser.status, 401);
  assert.equal(wrongPassword.status, 401);
  assert.deepEqual(await wrongUser.json(), await wrongPassword.json());
  assert.equal(wrongUser.headers.has('set-cookie'), false);
  assert.equal(wrongPassword.headers.has('set-cookie'), false);
  expectNoStore(wrongUser);
  expectNoStore(wrongPassword);
});

test('login rejects oversized, malformed, or wrong-content-type inputs before credential checks', async () => {
  const candidates = [
    loginRequest({}, {}, '{'),
    loginRequest(null),
    loginRequest({ username }),
    loginRequest({ username: '', password }),
    loginRequest({ username, password: 'a'.repeat(1025) }),
    loginRequest({ username: 'a'.repeat(129), password }),
    loginRequest({}, { 'content-type': 'text/plain' }),
    loginRequest({}, { 'content-length': '4097' }),
    loginRequest({}, {}, 'a'.repeat(4097)),
  ];
  for (const candidate of candidates) {
    const response = await loginPost(candidate);
    assert.equal(response.status, 400);
    assert.equal(response.headers.has('set-cookie'), false);
    expectNoStore(response);
  }
});

test('login and logout reject cross-origin requests and never set a cookie', async () => {
  const deniedLogin = await loginPost(loginRequest(undefined, { origin: 'https://evil.invalid' }));
  const deniedLogout = await logoutPost(request('/api/auth/logout', { method: 'POST', headers: { origin: 'https://evil.invalid' } }));
  const missingOrigin = await logoutPost(request('/api/auth/logout', { method: 'POST' }));
  for (const response of [deniedLogin, deniedLogout, missingOrigin]) {
    assert.equal(response.status, 403);
    assert.equal(response.headers.has('set-cookie'), false);
    expectNoStore(response);
  }
});

test('concurrent login requests reserve the throttle before expensive password verification', async () => {
  const ip = `concurrent-${requestSequence++}`;
  const responses = await Promise.all(Array.from({ length: 20 }, () => loginPost(
    loginRequest({ username, password: 'wrong-password' }, { 'cf-connecting-ip': ip }),
  )));
  assert.equal(responses.filter(response => response.status === 401).length, 5);
  assert.equal(responses.filter(response => response.status === 429).length, 15);
  for (const response of responses.filter(response => response.status === 429)) {
    const retry = Number(response.headers.get('retry-after'));
    assert.ok(retry > 0 && retry <= 900);
    assert.equal(response.headers.has('set-cookie'), false);
    expectNoStore(response);
  }
});

test('successful login authenticates server session lookup and APIs; logout expires the browser cookie', async () => {
  const login = await loginPost(loginRequest());
  assert.equal(login.status, 200);
  assert.deepEqual(await login.json(), { ok: true });
  expectNoStore(login);
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  assert.ok(cookie.startsWith(`${SESSION_COOKIE}=`));
  const session = await sessionGet(request('/api/auth/session', { headers: { cookie } }));
  assert.equal(session.status, 200);
  const sessionData = await session.json() as { authenticated: boolean; expiresAt: number };
  assert.equal(sessionData.authenticated, true);
  assert.ok(sessionData.expiresAt > Date.now());
  assert.deepEqual(Object.keys(sessionData).sort(), ['authenticated', 'expiresAt']);
  expectNoStore(session);
  assert.equal(await requireApiSession(request('/api/status', { headers: { cookie } })), null);
  assert.equal((await statusGet(request('/api/status', { headers: { cookie } }))).status, 200);
  assert.deepEqual(await requestSession(new Headers({ cookie })), { expiresAt: sessionData.expiresAt });
  const duplicate = await sessionGet(request('/api/auth/session', { headers: { cookie: `${cookie}; ${cookie}` } }));
  assert.equal(duplicate.status, 401);
  const logout = await logoutPost(request('/api/auth/logout', {
    method: 'POST', headers: { origin: 'https://auth-test.invalid', 'sec-fetch-site': 'same-origin', cookie },
  }));
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie')!, /Max-Age=0/);
  expectNoStore(logout);
  const emptyCookie = logout.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await sessionGet(request('/api/auth/session', { headers: { cookie: emptyCookie } }))).status, 401);
  assert.equal(externalCalls, 0);
});

test('valid cookie still fails closed after credential rotation or configuration removal', async () => {
  const cookie = `${SESSION_COOKIE}=${await issueSession(config)}`;
  fakeBindings.APP_LOGIN_USERNAME = 'rotated-synthetic-reviewer';
  assert.equal((await sessionGet(request('/api/auth/session', { headers: { cookie } }))).status, 401);
  assert.equal((await requireApiSession(request('/api/status', { headers: { cookie } })))?.status, 401);
  delete fakeBindings.APP_LOGIN_PASSWORD_HASH;
  assert.equal((await sessionGet(request('/api/auth/session', { headers: { cookie } }))).status, 503);
  assert.equal((await requireApiSession(request('/api/status', { headers: { cookie } })))?.status, 503);
});
