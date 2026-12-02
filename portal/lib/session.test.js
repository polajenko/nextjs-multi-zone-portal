import { expect, test, vi } from 'vitest';
import { appKey, sessionKey, signToken, verifyToken } from './jwt.js';
import { APP_TOKEN_TTL_S, SESSION_COOKIE, SESSION_TTL_S, appToken, signSession, crossSite, headersForApp, isHttps, readSession, safeNext, sessionCookie, withoutSessionCookie } from './session.js';

const SECRET = 'a-test-secret-that-is-at-least-32-chars';
const t = Math.floor(Date.now() / 1000);
const token = signToken({ sub: 'bob', name: 'Bob', roles: ['billing'], iss: 'portal-dev-idp', aud: 'portal-session', iat: t, exp: t + 3600 }, sessionKey(SECRET));

test('readSession gives the user and token for a valid cookie, and null otherwise', () => {
  const env = { AUTH_TOKEN_SECRET: SECRET, AUTH_PROVIDER: 'dev' };
  expect(readSession(token, { env })).toEqual({ user: { sub: 'bob', name: 'Bob', roles: ['billing'] }, token });
  expect(readSession(undefined, { env })).toBeNull();
  expect(readSession('junk', { env })).toBeNull();
  expect(readSession(token, { env: {} })).toBeNull();
  expect(readSession(token, { env, now: (t + 7200) * 1000 })).toBeNull();
});

test('with no sign-in provider (the shell), even a valid session counts as signed out', () => {
  for (const AUTH_PROVIDER of [undefined, '', 'none', 'entra']) {
    expect(readSession(token, { env: { AUTH_TOKEN_SECRET: SECRET, AUTH_PROVIDER } })).toBeNull();
  }
});

test('readSession refuses a token made for an app, so an app cannot replay it as the session', () => {
  const env = { AUTH_TOKEN_SECRET: SECRET, AUTH_PROVIDER: 'dev' };
  const forBilling = appToken({ sub: 'bob', name: 'Bob', roles: ['billing'] }, 'billing', { env });
  expect(readSession(forBilling, { env })).toBeNull();
});

test('appToken makes a 5-minute token for one app only, with the user\'s id, name and roles', () => {
  const env = { AUTH_TOKEN_SECRET: SECRET, AUTH_PROVIDER: 'dev' };
  const now = t * 1000;
  const token = appToken({ sub: 'bob', name: 'Bob', roles: ['billing'] }, 'billing', { env, now });
  expect(verifyToken(token, appKey(SECRET, 'billing'), { audience: 'billing', now })).toEqual({ sub: 'bob', name: 'Bob', roles: ['billing'] });
  expect(verifyToken(token, appKey(SECRET, 'hr'), { audience: 'billing', now })).toBeNull();
  expect(verifyToken(token, appKey(SECRET, 'billing'), { audience: 'billing', now: now + (APP_TOKEN_TTL_S + 61) * 1000 })).toBeNull();
  expect(APP_TOKEN_TTL_S).toBe(300);
  vi.stubEnv('AUTH_TOKEN_SECRET', SECRET);
  try {
    expect(verifyToken(appToken({ sub: 'a', name: 'A', roles: [] }, 'hr'), appKey(SECRET, 'hr'), { audience: 'hr' })?.sub).toBe('a');
  } finally {
    vi.unstubAllEnvs();
  }
});

test('readSession reads the secret from the environment by default', () => {
  vi.stubEnv('AUTH_TOKEN_SECRET', SECRET);
  vi.stubEnv('AUTH_PROVIDER', 'dev');
  try {
    expect(readSession(token)?.user.sub).toBe('bob');
  } finally {
    vi.unstubAllEnvs();
  }
});

test('the session cookie is HttpOnly, SameSite=Lax, for the whole site, and Secure over https', () => {
  expect(sessionCookie('abc', { secure: false, maxAge: 3600 })).toBe(`${SESSION_COOKIE}=abc; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600`);
  expect(sessionCookie('', { secure: true, maxAge: 0 })).toBe(`${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure`);
});

test('isHttps sees https directly or behind a proxy', () => {
  expect(isHttps(new Request('https://portal.example/x'))).toBe(true);
  expect(isHttps(new Request('http://portal/x', { headers: { 'x-forwarded-proto': 'https' } }))).toBe(true);
  expect(isHttps(new Request('http://portal/x'))).toBe(false);
});

test('crossSite is true only for a request another site started', () => {
  const r = (headers) => crossSite(new Request('http://p/', { headers: { host: 'localhost:3000', ...headers } }));
  expect(r({ 'sec-fetch-site': 'cross-site' })).toBe(true);
  expect(r({ 'sec-fetch-site': 'same-site', origin: 'http://x.localhost:3000' })).toBe(true);
  expect(r({ 'sec-fetch-site': 'same-origin', origin: 'http://localhost:3000' })).toBe(false);
  expect(r({ 'sec-fetch-site': 'none' })).toBe(false);
  // Neither header: we can't tell where it came from, so it is refused.
  expect(r({})).toBe(true);
  // Older browsers send no Sec-Fetch-Site, only an Origin.
  expect(r({ origin: 'https://evil.com' })).toBe(true);
  expect(r({ origin: 'http://localhost:3001' })).toBe(true);
  expect(r({ origin: 'null' })).toBe(true);
  expect(r({ origin: 'http://localhost:3000' })).toBe(false);
});

test('safeNext keeps a deep link on the portal exactly, with its query and #fragment', () => {
  for (const next of ['/', '/billing', '/billing?status=overdue', '/support#T-101', '/billing?status=overdue&x=1#top', '/%2F%2Fevil.com']) {
    expect(safeNext(next)).toBe(next);
  }
});

test('safeNext sends anything that could leave the portal to "/"', () => {
  const offSite = [
    '//evil.com', 'https://evil.com', 'http://evil.com/billing', '/\\evil.com', '\\\\evil.com', '/\\/evil.com',
    'javascript:alert(1)', 'evil.com', '', ' /billing', '/\tevil', '/\nevil', '%2F%2Fevil.com', '/billing#\\x', undefined, null, 42,
  ];
  for (const next of offSite) expect(safeNext(next)).toBe('/');
});

test('withoutSessionCookie removes every copy of the session cookie and keeps the rest', () => {
  expect(withoutSessionCookie(`a=1; ${SESSION_COOKIE}=x; b=2; ${SESSION_COOKIE}=y`)).toBe('a=1; b=2');
  expect(withoutSessionCookie(`${SESSION_COOKIE}=x`)).toBe('');
  expect(withoutSessionCookie(`${SESSION_COOKIE}_other=1;;  c=3`)).toBe(`${SESSION_COOKIE}_other=1; c=3`);
  expect(withoutSessionCookie(null)).toBe('');
});

test('headersForApp sends the token as Bearer, replacing the browser\'s, and drops the session cookie', () => {
  const out = headersForApp(new Headers({ cookie: `a=1; ${SESSION_COOKIE}=${token}`, authorization: 'Bearer forged', accept: 'x' }), token);
  expect(out.get('authorization')).toBe(`Bearer ${token}`);
  expect(out.get('cookie')).toBe('a=1');
  expect(out.get('accept')).toBe('x');
  const only = headersForApp(new Headers({ cookie: `${SESSION_COOKIE}=${token}` }), token);
  expect(only.has('cookie')).toBe(false);
});

test('an app\'s key cannot make a token the portal accepts as a session', () => {
  const env = { AUTH_TOKEN_SECRET: SECRET, AUTH_PROVIDER: 'dev' };
  const claims = { sub: 'mallory', name: 'M', roles: ['admin'], iss: 'portal-dev-idp', aud: 'portal-session', iat: t, exp: t + 3600 };
  expect(readSession(signToken(claims, appKey(SECRET, 'billing')), { env })).toBeNull();
  expect(readSession(signToken(claims, sessionKey(SECRET)), { env })?.user.sub).toBe('mallory');
});

test('one app\'s key cannot make a token that another app accepts', () => {
  const claims = { sub: 'mallory', name: 'M', roles: ['admin'], iss: 'portal-dev-idp', aud: 'hr', iat: t, exp: t + 300 };
  expect(verifyToken(signToken(claims, appKey(SECRET, 'billing')), appKey(SECRET, 'hr'), { audience: 'hr' })).toBeNull();
  expect(verifyToken(signToken(claims, appKey(SECRET, 'hr')), appKey(SECRET, 'hr'), { audience: 'hr' })?.sub).toBe('mallory');
});

test('open mode: everyone is the guest, any cookie is ignored, and no secret means nobody', () => {
  const env = { AUTH_TOKEN_SECRET: SECRET, AUTH_PROVIDER: 'open' };
  const guest = { user: { sub: 'guest', name: 'Guest', roles: ['admin'] }, token: null };
  for (const cookie of [undefined, '', 'junk', token]) expect(readSession(cookie, { env })).toEqual(guest);
  expect(readSession(undefined, { env: { ...env, OPEN_MODE_ROLES: 'hr' } }).user.roles).toEqual(['hr']);
  for (const AUTH_TOKEN_SECRET of [undefined, 'short']) expect(readSession(undefined, { env: { ...env, AUTH_TOKEN_SECRET } })).toBeNull();
  // The guest's app token is signed as for any user, so apps with their own check accept it.
  const forHr = appToken(guest.user, 'hr', { env });
  expect(verifyToken(forHr, appKey(SECRET, 'hr'), { audience: 'hr' })).toEqual({ sub: 'guest', name: 'Guest', roles: ['admin'] });
});

test('signSession signs a one-hour session token, and refuses with a bad secret', () => {
  const now = t * 1000;
  const { token: signed } = signSession({ sub: 'x', name: 'X', roles: ['r'] }, { env: { AUTH_TOKEN_SECRET: SECRET }, now });
  expect(verifyToken(signed, sessionKey(SECRET), { audience: 'portal-session', now })).toEqual({ sub: 'x', name: 'X', roles: ['r'] });
  expect(verifyToken(signed, sessionKey(SECRET), { audience: 'portal-session', now: now + (SESSION_TTL_S + 61) * 1000 })).toBeNull();
  expect(SESSION_TTL_S).toBe(3600);
  expect(signSession({ sub: 'x' }, { env: {} })).toEqual({ status: 503, error: 'Sign-in is turned off: AUTH_TOKEN_SECRET is missing or shorter than 32 characters.' });
});
