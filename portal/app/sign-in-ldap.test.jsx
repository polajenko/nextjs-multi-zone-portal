// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { sessionKey, verifyToken } from '../lib/jwt.js';
import { createLimiter, signInLimits } from '../lib/rate-limit.js';

// The directory is replaced by a stand-in; lib/ldap-idp.test.js tests the real flow.
const ldap = vi.hoisted(() => ({ signIn: vi.fn() }));
vi.mock('../lib/ldap-idp.js', async (importOriginal) => ({ ...(await importOriginal()), ldapSignIn: ldap.signIn }));
const { POST: signIn } = await import('./api/sign-in/route.js');
const { default: SignIn } = await import('./sign-in/page.jsx');
const { UNAVAILABLE, WRONG } = await import('../lib/ldap-idp.js');

const SECRET = 'a-test-secret-that-is-at-least-32-chars';
const LDAP_ENV = {
  AUTH_PROVIDER: 'ldap',
  AUTH_TOKEN_SECRET: SECRET,
  LDAP_URL: 'ldaps://ldap.example.org',
  LDAP_BIND_DN: 'cn=reader,dc=example,dc=org',
  LDAP_BIND_PASSWORD: 'service-secret',
  LDAP_USER_BASE: 'ou=people,dc=example,dc=org',
  LDAP_ROLE_MAP: '{}',
};
beforeEach(() => {
  for (const [name, value] of Object.entries(LDAP_ENV)) vi.stubEnv(name, value);
  signInLimits.username = createLimiter({ max: 5 });
  signInLimits.address = createLimiter({ max: 30 });
  ldap.signIn.mockReset();
  ldap.signIn.mockImplementation(async (username, password) =>
    username === 'alice' && password === 'alice-pw' ? { user: { sub: 'alice', name: 'Alice', roles: ['admin'] } } : { status: 401, error: WRONG });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const post = (fields, headers = {}) =>
  new Request('http://localhost:3000/api/sign-in', { method: 'POST', body: new URLSearchParams(fields), headers: { 'sec-fetch-site': 'same-origin', ...headers } });

test('a good username and password set the session cookie and go to the safe next', async () => {
  const res = await signIn(post({ username: 'alice', password: 'alice-pw', next: '/billing?x=1#top' }));
  expect(res.status).toBe(303);
  expect(res.headers.get('location')).toBe('/billing?x=1#top');
  expect(res.headers.get('cache-control')).toBe('no-store');
  const token = /^portal_session=([^;]*); Path=\/; HttpOnly; SameSite=Lax; Max-Age=3600$/.exec(res.headers.get('set-cookie'))[1];
  expect(verifyToken(token, sessionKey(SECRET), { audience: 'portal-session' })).toEqual({ sub: 'alice', name: 'Alice', roles: ['admin'] });
  expect(ldap.signIn).toHaveBeenCalledWith('alice', 'alice-pw');
  expect((await signIn(post({ username: 'alice', password: 'alice-pw', next: '//evil.com' }))).headers.get('location')).toBe('/');
});

test('a refused sign-in shows the plain message and never echoes the username or password', async () => {
  const res = await signIn(post({ username: 'mallory<b>', password: 'Secret-Pw-123', next: '/' }));
  expect(res.status).toBe(401);
  expect(res.headers.has('set-cookie')).toBe(false);
  expect(res.headers.has('location')).toBe(false);
  const body = await res.text();
  expect(body).toContain(`${WRONG} Go back to try again.`);
  expect(body).not.toContain('mallory');
  expect(body).not.toContain('Secret-Pw-123');
});

test('a directory that is down gives 503 with its message', async () => {
  ldap.signIn.mockResolvedValueOnce({ status: 503, error: UNAVAILABLE });
  const res = await signIn(post({ username: 'alice', password: 'alice-pw' }));
  expect(res.status).toBe(503);
  expect(await res.text()).toContain(UNAVAILABLE);
});

test('a session secret that is missing or short refuses even after the directory said yes', async () => {
  vi.stubEnv('AUTH_TOKEN_SECRET', 'short');
  const res = await signIn(post({ username: 'alice', password: 'alice-pw' }));
  expect(res.status).toBe(503);
  expect(res.headers.has('set-cookie')).toBe(false);
  expect(await res.text()).toContain('Sign-in is turned off: AUTH_TOKEN_SECRET is missing');
  // The directory said yes, so these attempts don't use up the limit.
  for (let i = 0; i < 7; i += 1) expect((await signIn(post({ username: 'alice', password: 'alice-pw' }))).status).toBe(503);
});

test('a post from another site, or one that is not a form, is refused before the directory is asked', async () => {
  expect((await signIn(post({ username: 'alice', password: 'alice-pw' }, { 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
  const json = new Request('http://localhost:3000/api/sign-in', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' } });
  expect((await signIn(json)).status).toBe(400);
  expect(ldap.signIn).not.toHaveBeenCalled();
});

test('after 5 failures for one username (any case, spacing or full-width letters) it is refused for a while, without asking the directory', async () => {
  for (const username of ['bob', 'Bob', ' BOB ', 'ｂｏｂ', 'Ｂob']) expect((await signIn(post({ username, password: 'x' }))).status).toBe(401);
  const res = await signIn(post({ username: 'bob', password: 'right-or-not' }));
  expect(res.status).toBe(429);
  expect(await res.text()).toContain('Too many sign-in attempts. Try again in a few minutes.');
  expect(ldap.signIn).toHaveBeenCalledTimes(5);
  // Another username from the same place still works.
  expect((await signIn(post({ username: 'alice', password: 'alice-pw' }))).status).toBe(303);
});

test('after 30 failures from one address it is refused, whatever the username', async () => {
  const from = { 'x-forwarded-for': '203.0.113.9' };
  for (let i = 0; i < 30; i += 1) expect((await signIn(post({ username: `user${i}`, password: 'x' }, from))).status).toBe(401);
  // Refused by the address limit 5 times: that doesn't count against alice herself.
  for (let i = 0; i < 6; i += 1) expect((await signIn(post({ username: 'alice', password: 'alice-pw' }, from))).status).toBe(429);
  expect((await signIn(post({ username: 'alice', password: 'alice-pw' }, { 'x-forwarded-for': '198.51.100.1' }))).status).toBe(303);
});

test('with LDAP_ADDRESS_LIMIT=false there is no per-address limit, only the per-username one', async () => {
  vi.stubEnv('LDAP_ADDRESS_LIMIT', 'false');
  for (let i = 0; i < 35; i += 1) expect((await signIn(post({ username: `user${i}`, password: 'x' }))).status).toBe(401);
  expect((await signIn(post({ username: 'alice', password: 'alice-pw' }))).status).toBe(303);
});

test('a refused address adds no username to the table, and odd usernames share one short key', async () => {
  signInLimits.address = createLimiter({ max: 1 });
  const from = { 'x-forwarded-for': '203.0.113.7' };
  await signIn(post({ username: 'first', password: 'x' }, from));
  const before = signInLimits.username.size();
  for (let i = 0; i < 5; i += 1) expect((await signIn(post({ username: `new${i}`, password: 'x' }, from))).status).toBe(429);
  expect(signInLimits.username.size()).toBe(before);
  signInLimits.address = createLimiter({ max: 30 });
  for (const username of ['x'.repeat(5000), 'a\u0000b', '']) await signIn(post({ username, password: 'x' }));
  expect(signInLimits.username.size()).toBe(before + 1);
});

test('a refused username gives its address slot back', async () => {
  signInLimits.address = createLimiter({ max: 6 });
  for (let i = 0; i < 5; i += 1) await signIn(post({ username: 'bob', password: 'x' }));
  for (let i = 0; i < 3; i += 1) expect((await signIn(post({ username: 'bob', password: 'x' }))).status).toBe(429);
  expect((await signIn(post({ username: 'alice', password: 'alice-pw' }))).status).toBe(303);
});

test('a directory that is down does not use up anyone\'s attempts', async () => {
  ldap.signIn.mockResolvedValue({ status: 503, error: UNAVAILABLE });
  for (let i = 0; i < 8; i += 1) expect((await signIn(post({ username: 'alice', password: 'alice-pw' }))).status).toBe(503);
});

test('successful sign-ins do not use up the limit', async () => {
  for (let i = 0; i < 8; i += 1) expect((await signIn(post({ username: 'alice', password: 'alice-pw' }))).status).toBe(303);
});

test('the dev stand-in fields do nothing in ldap mode', async () => {
  const res = await signIn(post({ user: 'alice', next: '/' }));
  expect(res.status).toBe(401);
  expect(ldap.signIn).toHaveBeenCalledWith(null, null);
});

test('the sign-in page shows a username and password form that keeps the safe next', async () => {
  render(await SignIn({ searchParams: Promise.resolve({ next: '/hr?tab=1' }) }));
  const form = document.querySelector('form');
  expect(form.getAttribute('method')).toBe('post');
  expect(form.getAttribute('action')).toBe('/api/sign-in');
  expect(screen.getByLabelText('Username').getAttribute('autocomplete')).toBe('username');
  const password = screen.getByLabelText('Password');
  expect(password.getAttribute('type')).toBe('password');
  expect(password.getAttribute('autocomplete')).toBe('current-password');
  expect(document.querySelector('input[name="next"]').value).toBe('/hr?tab=1');
  expect(screen.getByRole('button').textContent).toBe('Sign in');
  expect(screen.queryByText(/Development stand-in/)).toBeNull();
  cleanup();
  render(await SignIn({ searchParams: Promise.resolve({ next: 'https://evil.com' }) }));
  expect(document.querySelector('input[name="next"]').value).toBe('/');
});

test('the sign-in page says why sign-in is off, and shows no form, when a setting is missing or the secret is bad', async () => {
  vi.stubEnv('LDAP_URL', '');
  render(await SignIn({ searchParams: Promise.resolve({}) }));
  expect(screen.getByText('Sign-in is turned off: LDAP_URL is not set.')).toBeTruthy();
  expect(document.querySelector('form')).toBeNull();
  cleanup();
  vi.stubEnv('LDAP_URL', LDAP_ENV.LDAP_URL);
  vi.stubEnv('AUTH_TOKEN_SECRET', '');
  render(await SignIn({ searchParams: Promise.resolve({}) }));
  expect(screen.getByText(/Sign-in is turned off: AUTH_TOKEN_SECRET is missing/)).toBeTruthy();
  expect(document.querySelector('form')).toBeNull();
});
