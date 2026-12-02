// @vitest-environment jsdom
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { POST as signIn } from './api/sign-in/route.js';
import { POST as signOut } from './api/sign-out/route.js';
import SignIn, { dynamic, metadata } from './sign-in/page.jsx';
import { sessionKey, verifyToken } from '../lib/jwt.js';
import { CARRY_HASH_SCRIPT, carryHash } from '../lib/sign-in-script.js';

const SECRET = 'a-test-secret-that-is-at-least-32-chars';
// The demo users, as the demo add-on's DEMO_USERS_FILE lists them.
const USERS_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'demo-users-')), 'demo-users.json');
fs.writeFileSync(USERS_FILE, JSON.stringify([
  { id: 'alice', name: 'Alice', roles: ['admin'] },
  { id: 'bob', name: 'Bob', roles: ['billing'] },
  { id: 'carol', name: 'Carol', roles: ['hr'] },
  { id: 'dave', name: 'Dave', roles: [] },
]));
// Most tests use the dev stand-in; the "none" tests below turn it off.
beforeEach(() => {
  vi.stubEnv('AUTH_TOKEN_SECRET', SECRET);
  vi.stubEnv('AUTH_PROVIDER', 'dev');
  vi.stubEnv('DEMO_USERS_FILE', USERS_FILE);
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  document.body.innerHTML = '';
});

// As a browser sends it from the portal's own sign-in page.
const post = (fields, headers = {}, url = 'http://localhost:3000/api/sign-in') =>
  new Request(url, { method: 'POST', body: new URLSearchParams(fields), headers: { 'sec-fetch-site': 'same-origin', ...headers } });
const tokenIn = (res) => /^portal_session=([^;]*)/.exec(res.headers.get('set-cookie'))[1];

test('signing in sets the session cookie and goes to the deep link, query and #fragment kept', async () => {
  for (const next of ['/billing?status=overdue', '/support#T-101', '/billing?status=overdue#top', '/']) {
    const res = await signIn(post({ user: 'bob', next }));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(next);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const cookie = res.headers.get('set-cookie');
    expect(cookie).toMatch(/; Path=\/; HttpOnly; SameSite=Lax; Max-Age=3600$/);
    expect(verifyToken(tokenIn(res), sessionKey(SECRET), { audience: 'portal-session' })).toEqual({ sub: 'bob', name: 'Bob', roles: ['billing'] });
  }
});

test('the cookie is Secure when the portal is reached over https', async () => {
  const res = await signIn(post({ user: 'bob', next: '/' }, { 'x-forwarded-proto': 'https' }));
  expect(res.headers.get('set-cookie')).toMatch(/; Secure$/);
});

test('a next that could leave the portal goes to "/" instead', async () => {
  for (const next of ['//evil.com', 'https://evil.com', '/\\evil.com', '\\/evil.com', '/%5C', 'javascript:alert(1)', '']) {
    const res = await signIn(post({ user: 'bob', next }));
    expect(res.headers.get('location')).toBe(next === '/%5C' ? '/%5C' : '/');
  }
  expect((await signIn(post({ user: 'bob' }))).headers.get('location')).toBe('/');
});

test('an unknown user is refused with 400 and no cookie', async () => {
  const res = await signIn(post({ user: 'mallory', next: '/' }));
  expect(res.status).toBe(400);
  expect(res.headers.has('set-cookie')).toBe(false);
  expect(await res.text()).toContain('Unknown demo user.');
});

test('sign-in refuses with a clear 503 when the secret is missing or short', async () => {
  for (const secret of ['', 'x'.repeat(31)]) {
    vi.stubEnv('AUTH_TOKEN_SECRET', secret);
    const res = await signIn(post({ user: 'alice', next: '/' }));
    expect(res.status).toBe(503);
    expect(res.headers.has('set-cookie')).toBe(false);
    expect(await res.text()).toContain('Sign-in is turned off: AUTH_TOKEN_SECRET is missing or shorter than 32 characters.');
  }
});

test('a sign-in form posted from another site is refused, also from browsers without Sec-Fetch-Site', async () => {
  const cases = [
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': 'same-site' },
    { 'sec-fetch-site': undefined, origin: 'https://evil.com', host: 'localhost:3000' },
    { 'sec-fetch-site': undefined, origin: 'null', host: 'localhost:3000' },
    { 'sec-fetch-site': undefined },
  ];
  for (const headers of cases) {
    if (headers['sec-fetch-site'] === undefined) delete headers['sec-fetch-site'];
    const res = await signIn(new Request('http://localhost:3000/api/sign-in', { method: 'POST', body: new URLSearchParams({ user: 'alice', next: '/' }), headers }));
    expect(res.status).toBe(403);
    expect(res.headers.has('set-cookie')).toBe(false);
  }
  const old = new Request('http://localhost:3000/api/sign-in', { method: 'POST', body: new URLSearchParams({ user: 'alice', next: '/' }), headers: { origin: 'http://localhost:3000', host: 'localhost:3000' } });
  expect((await signIn(old)).status).toBe(303);
});

test('a sign-in that is not a form is refused with 400', async () => {
  const res = await signIn(new Request('http://localhost:3000/api/sign-in', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' } }));
  expect(res.status).toBe(400);
});

test('signing out clears the cookie and goes home; another site cannot sign you out', async () => {
  const res = signOut(new Request('http://localhost:3000/api/sign-out', { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' } }));
  expect(res.status).toBe(303);
  expect(res.headers.get('location')).toBe('/');
  expect(res.headers.get('set-cookie')).toBe('portal_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  const refused = signOut(new Request('http://localhost:3000/api/sign-out', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } }));
  expect(refused.status).toBe(403);
  expect(refused.headers.has('set-cookie')).toBe(false);
});

test('the sign-in page lists every demo user, says it is a stand-in, and posts the safe next', async () => {
  render(await SignIn({ searchParams: Promise.resolve({ next: '/billing?status=overdue' }) }));
  expect(screen.getByText(/Development stand-in/)).toBeTruthy();
  const buttons = screen.getAllByRole('button').map((b) => b.textContent);
  expect(buttons).toEqual(['Sign in as Alice', 'Sign in as Bob', 'Sign in as Carol', 'Sign in as Dave']);
  expect(screen.getByText('no roles')).toBeTruthy();
  expect(screen.getByText('roles: admin')).toBeTruthy();
  const forms = document.querySelectorAll('form');
  expect([...forms].every((f) => f.getAttribute('method') === 'post' && f.getAttribute('action') === '/api/sign-in')).toBe(true);
  expect([...document.querySelectorAll('input[name="next"]')].map((i) => i.value)).toEqual(Array(4).fill('/billing?status=overdue'));
  expect(dynamic).toBe('force-dynamic');
  expect(metadata.title).toMatch(/Sign in/);
});

test('the sign-in page replaces an off-site or missing next with "/"', async () => {
  for (const params of [{ next: '//evil.com' }, { next: ['/a', '/b'] }, {}, undefined]) {
    cleanup();
    render(await SignIn({ searchParams: Promise.resolve(params) }));
    expect(document.querySelector('input[name="next"]').value).toBe('/');
  }
});

test('the sign-in page shows why sign-in is off instead of buttons when the secret is bad', async () => {
  vi.stubEnv('AUTH_TOKEN_SECRET', 'short');
  render(await SignIn({ searchParams: Promise.resolve({}) }));
  expect(screen.getByText(/Sign-in is turned off: AUTH_TOKEN_SECRET is missing/)).toBeTruthy();
  expect(screen.queryAllByRole('button')).toEqual([]);
});

test('the sign-in page says so when there are no demo users', async () => {
  vi.stubEnv('DEMO_USERS_FILE', '/no/such/file.json');
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  render(await SignIn({ searchParams: Promise.resolve({}) }));
  expect(screen.getByText(/No demo users are set up/)).toBeTruthy();
  errors.mockRestore();
});

// Sends a form the way a browser does: a submit event, then reads its fields.
function submit(form) {
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  return new FormData(form).get('next');
}

test('carryHash adds the #fragment to the next field when the form is sent, once', () => {
  document.body.innerHTML = '<form id="a"><input name="next" value="/support"></form><form id="b"><input name="next" value="/x#keep"></form><form id="c"><input name="other"></form>';
  const location = { hash: '#T-101' };
  carryHash(document, location);
  // Hydration can reset the value after load; the hash is added at send time anyway.
  document.querySelector('#a input').value = '/support';
  expect(submit(document.querySelector('#a'))).toBe('/support#T-101');
  expect(submit(document.querySelector('#a'))).toBe('/support#T-101');
  expect(submit(document.querySelector('#b'))).toBe('/x#keep');
  expect(() => submit(document.querySelector('#c'))).not.toThrow();
  for (const hash of ['', '#']) {
    location.hash = hash;
    document.querySelector('#a input').value = '/support';
    expect(submit(document.querySelector('#a'))).toBe('/support');
  }
});

test('the served script runs on its own and carries the current location.hash', () => {
  document.body.innerHTML = '<form><input name="next" value="/billing?status=overdue"></form>';
  window.location.hash = '#top';
  try {
    new Function(CARRY_HASH_SCRIPT)();
    expect(submit(document.querySelector('form'))).toBe('/billing?status=overdue#top');
  } finally {
    window.location.hash = '';
  }
});

test('a crafted fragment still cannot lead away: the server checks the whole next value', async () => {
  // e.g. /sign-in?next=/#\evil.com would give next "/#\evil.com" after carryHash.
  const res = await signIn(post({ user: 'bob', next: '/#\\evil.com' }));
  expect(res.headers.get('location')).toBe('/');
});

test('with no sign-in provider (the shell), the page says sign-in is not set up and lists nobody', async () => {
  for (const value of ['', 'none', 'entra']) {
    cleanup();
    vi.stubEnv('AUTH_PROVIDER', value);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(await SignIn({ searchParams: Promise.resolve({ next: '/billing' }) }));
    errors.mockRestore();
    expect(screen.getByText('Sign-in is not set up on this portal yet.')).toBeTruthy();
    expect(screen.queryByText(/Development stand-in/)).toBeNull();
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(document.querySelector('form')).toBeNull();
  }
});

test('with no sign-in provider, POST /api/sign-in refuses a valid demo user from the portal itself', async () => {
  for (const value of ['', 'none', 'entra']) {
    vi.stubEnv('AUTH_PROVIDER', value);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await signIn(post({ user: 'alice', next: '/' }));
    errors.mockRestore();
    expect(res.status).toBe(403);
    expect(res.headers.has('set-cookie')).toBe(false);
    expect(await res.text()).toContain('Sign-in is not set up on this portal yet.');
  }
});

test('open mode: the sign-in page says no sign-in is needed and links on to the safe next', async () => {
  vi.stubEnv('AUTH_PROVIDER', 'open');
  render(await SignIn({ searchParams: Promise.resolve({ next: '/billing?x=1' }) }));
  expect(screen.getByText(/demo mode: there is no sign-in/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Continue' }).getAttribute('href')).toBe('/billing?x=1');
  expect(document.querySelector('form')).toBeNull();
  cleanup();
  vi.stubEnv('AUTH_TOKEN_SECRET', '');
  render(await SignIn({ searchParams: Promise.resolve({ next: '//evil.com' }) }));
  expect(screen.getByText(/The demo is turned off: AUTH_TOKEN_SECRET is missing/)).toBeTruthy();
  // No Continue: it would only lead back here.
  expect(screen.queryByRole('link', { name: 'Continue' })).toBeNull();
});

test('open mode: POST /api/sign-in sets no cookie and goes to the safe next', async () => {
  vi.stubEnv('AUTH_PROVIDER', 'open');
  for (const [next, location] of [['/hr?a=1', '/hr?a=1'], ['https://evil.com', '/']]) {
    const res = await signIn(post({ user: 'alice', next }));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(location);
    expect(res.headers.has('set-cookie')).toBe(false);
  }
  expect((await signIn(post({ next: '/' }, { 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
});
