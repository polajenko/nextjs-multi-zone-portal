import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { appKey, sessionKey, signToken, verifyToken } from './lib/jwt.js';

vi.mock('./lib/registry.js', async (importOriginal) => ({ ...(await importOriginal()), loadApps: vi.fn() }));
vi.mock('./lib/forward.js', async (importOriginal) => ({ ...(await importOriginal()), forwardPage: vi.fn() }));
vi.mock('./lib/access.js', async (importOriginal) => ({ ...(await importOriginal()), accessFor: vi.fn() }));

const { loadApps } = await import('./lib/registry.js');
const { forwardPage } = await import('./lib/forward.js');
const { accessFor } = await import('./lib/access.js');
const { proxy, config, rewriteCacheControl } = await import('./proxy.js');
const { GET: navGET } = await import('./app/api/nav/route.js');
const { GET: barGET } = await import('./app/portal-bar.js/route.js');
const healthRoute = await import('./app/api/health/route.js');

const SECRET = 'a-test-secret-that-is-at-least-32-chars';
const billing = { id: 'billing', name: 'Billing', path: '/billing', origin: 'http://billing:3000', roles: ['billing'] };
const hr = { id: 'hr', name: 'People', path: '/hr', origin: 'http://hr:3000', roles: ['hr'] };

function tokenFor(sub, roles, { secret = sessionKey(SECRET), exp } = {}) {
  const t = Math.floor(Date.now() / 1000);
  return signToken({ sub, name: sub, roles, iss: 'portal-dev-idp', aud: 'portal-session', iat: t, exp: exp ?? t + 3600 }, secret);
}
const BOB = tokenFor('bob', ['billing']);

beforeEach(() => {
  vi.stubEnv('AUTH_TOKEN_SECRET', SECRET);
  vi.stubEnv('AUTH_PROVIDER', 'dev'); // signed-in tests need a sign-in provider
  loadApps.mockReturnValue([billing, hr]);
  accessFor.mockImplementation(async (user, apps) => ({ ok: true, apps: apps.filter((a) => a.roles.some((r) => user.roles.includes(r))) }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const req = (path, headers = {}, init = {}) => new NextRequest(`http://localhost:3000${path}`, { headers, ...init });
const page = { accept: 'text/html' };
const json = { accept: 'application/json' };
const signedIn = (token = BOB, extra = {}) => ({ cookie: `theme=dark; portal_session=${token}`, ...extra });
// The user in a Bearer header, if it is a valid token for that app.
const bearerUser = (header, app) => verifyToken(header?.replace(/^Bearer /, ''), appKey(SECRET, app), { audience: app });

test('a path that belongs to no app is left to the portal, signed in or not', async () => {
  expect((await proxy(req('/somewhere'))).headers.get('x-middleware-next')).toBe('1');
  expect((await proxy(req('/sign-in?next=%2Fbilling', page))).headers.get('x-middleware-next')).toBe('1');
  expect(forwardPage).not.toHaveBeenCalled();
  expect(accessFor).not.toHaveBeenCalled();
});

test('signed out: a page load goes to sign-in and keeps the deep link with its query', async () => {
  const res = await proxy(req('/billing?status=overdue&x=a%20b', page));
  expect(res.status).toBe(307);
  const location = new URL(res.headers.get('location'));
  expect(location.pathname).toBe('/sign-in');
  expect(location.searchParams.get('next')).toBe('/billing?status=overdue&x=a%20b');
  expect(accessFor).not.toHaveBeenCalled();
});

test('signed out: API calls and files get 401 JSON', async () => {
  for (const path of ['/billing/api/invoices', '/billing/_next/static/a.js']) {
    const res = await proxy(req(path, json));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Sign in to use this app.' });
  }
});

test('a forged, unsigned or expired session counts as signed out', async () => {
  const [h, p] = BOB.split('.');
  const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${p}.`;
  const forged = tokenFor('bob', ['admin'], { secret: 'another-secret-that-is-also-32-chars-long' });
  const expired = tokenFor('bob', ['billing'], { exp: Math.floor(Date.now() / 1000) - 3600 });
  for (const token of [none, forged, expired, `${h}.${p}.abc`, 'garbage']) {
    expect((await proxy(req('/billing/api/invoices', signedIn(token, json)))).status).toBe(401);
  }
  expect(accessFor).not.toHaveBeenCalled();
});

test('with no sign-in provider, a valid session cookie left from the demo counts as signed out', async () => {
  vi.stubEnv('AUTH_PROVIDER', '');
  expect((await proxy(req('/billing', signedIn(BOB, page)))).headers.get('location')).toBe('http://localhost:3000/sign-in?next=%2Fbilling');
  expect((await proxy(req('/billing/api/invoices', signedIn(BOB, json)))).status).toBe(401);
  expect((await (await navGET(req('/api/nav', signedIn(BOB)))).json()).user).toBeNull();
  expect(accessFor).not.toHaveBeenCalled();
});

test('a session is refused when the portal has no usable secret', async () => {
  vi.stubEnv('AUTH_TOKEN_SECRET', 'short');
  expect((await proxy(req('/billing/api/invoices', signedIn(BOB, json)))).status).toBe(401);
});

test('rewriteCacheControl keeps build files private for a year and everything else private and checked', () => {
  expect(rewriteCacheControl('/billing/_next/static/chunks/a1b2.js')).toBe('private, max-age=31536000, immutable');
  expect(rewriteCacheControl('/billing/api/invoices')).toBe('private, no-cache');
  expect(rewriteCacheControl('/billing')).toBe('private, no-cache');
  // Only the real build folder counts, not a page that merely mentions it.
  expect(rewriteCacheControl('/billing/docs/_next-static-notes')).toBe('private, no-cache');
});

test('allowed API calls are rewritten with a token for that app as Bearer and without the session cookie', async () => {
  const res = await proxy(req('/billing/api/invoices?x=1', signedIn(BOB, { ...json, authorization: 'Bearer forged' })));
  expect(res.headers.get('x-middleware-rewrite')).toBe('http://billing:3000/billing/api/invoices?x=1');
  // No shared cache may keep an answer that was only given after the access check.
  expect(res.headers.get('cache-control')).toBe('private, no-cache');
  const bearer = res.headers.get('x-middleware-request-authorization');
  expect(bearerUser(bearer, 'billing')).toEqual({ sub: 'bob', name: 'bob', roles: ['billing'] });
  // Not the session token, and useless as a session or for another app.
  expect(bearer).not.toContain(BOB);
  expect(bearerUser(bearer, 'hr')).toBeNull();
  expect((await proxy(req('/billing/api/invoices', { ...json, cookie: `portal_session=${bearer.slice(7)}` }))).status).toBe(401);
  expect(res.headers.get('x-middleware-request-cookie')).toBe('theme=dark');
  expect(accessFor.mock.calls[0][0]).toEqual({ sub: 'bob', name: 'bob', roles: ['billing'] });
  expect(accessFor.mock.calls[0][1]).toEqual([billing, hr]);
});

test('with only the session cookie, the app gets no cookie header at all', async () => {
  const res = await proxy(req('/billing/api/invoices', { ...json, cookie: `portal_session=${BOB}` }));
  expect(res.headers.get('x-middleware-override-headers').split(',')).not.toContain('cookie');
  expect(bearerUser(res.headers.get('x-middleware-request-authorization'), 'billing')?.sub).toBe('bob');
});

test('an allowed page load goes through forwardPage with the app headers', async () => {
  forwardPage.mockReturnValue('forwarded');
  expect(await proxy(req('/billing?status=paid', signedIn(BOB, page)))).toBe('forwarded');
  const [, target, { requestHeaders }] = forwardPage.mock.calls[0];
  expect(target.href).toBe('http://billing:3000/billing?status=paid');
  expect(bearerUser(requestHeaders.get('authorization'), 'billing')?.sub).toBe('bob');
  expect(requestHeaders.get('cookie')).toBe('theme=dark');
});

test('signed in but not allowed: 403, a portal page for page loads and JSON otherwise', async () => {
  const pageRes = await proxy(req('/hr', signedIn(BOB, page)));
  expect(pageRes.status).toBe(403);
  const html = await pageRes.text();
  expect(html).toContain('No access');
  expect(html).toContain('You don&#39;t have access to People.');
  expect(html).toContain('/portal-bar.js');
  expect(pageRes.headers.get('content-security-policy')).toMatch(/^default-src 'self'; script-src 'self' 'unsafe-inline'/);
  const apiRes = await proxy(req('/hr/api/employees', signedIn(BOB, json)));
  expect(apiRes.status).toBe(403);
  expect((await apiRes.json()).error).toMatch(/access to People/);
  expect(forwardPage).not.toHaveBeenCalled();
});

test('access check down: 503 "try again", never forwarded', async () => {
  accessFor.mockResolvedValue({ ok: false });
  const pageRes = await proxy(req('/billing', signedIn(BOB, page)));
  expect(pageRes.status).toBe(503);
  expect(await pageRes.text()).toContain('Try again in a moment.');
  const apiRes = await proxy(req('/billing/api/invoices', signedIn(BOB, json)));
  expect(apiRes.status).toBe(503);
  expect(await apiRes.json()).toEqual({ error: 'The access check is unavailable right now. Try again in a moment.' });
  expect(apiRes.headers.has('x-middleware-rewrite')).toBe(false);
  expect(forwardPage).not.toHaveBeenCalled();
});

test('an app removed from the registry stops being routed on the next request', async () => {
  loadApps.mockReturnValue([]);
  expect((await proxy(req('/billing', signedIn(BOB, page)))).headers.get('x-middleware-next')).toBe('1');
});

test('the empty shell (no apps): every path, signed in or not, is left to the portal with no access check', async () => {
  loadApps.mockReturnValue([]);
  for (const path of ['/', '/billing', '/billing/api/invoices', '/api/health', '/sign-in']) {
    for (const headers of [page, signedIn(BOB, page), json]) {
      expect((await proxy(req(path, headers))).headers.get('x-middleware-next')).toBe('1');
    }
  }
  expect(accessFor).not.toHaveBeenCalled();
  expect(forwardPage).not.toHaveBeenCalled();
});

test('GET /api/nav in the empty shell gives Home only', async () => {
  loadApps.mockReturnValue([]);
  const res = await navGET(req('/api/nav'));
  expect((await res.json()).links).toEqual([{ name: 'Home', href: '/' }]);
});

test('GET /api/health answers ok, uncached, without reading the session, registry or database', async () => {
  const res = healthRoute.GET();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(healthRoute.dynamic).toBe('force-dynamic');
  expect(loadApps).not.toHaveBeenCalled();
  expect(accessFor).not.toHaveBeenCalled();
});

test('the matcher (checked by Next itself) skips the portal\'s own files, menu script and nav API', () => {
  const matches = (url) => unstable_doesMiddlewareMatch({ config, url });
  expect(matches('/billing')).toBe(true);
  expect(matches('/billing/_next/static/a.js')).toBe(true);
  expect(matches('/hr/api/widget?x=1')).toBe(true);
  expect(matches('/_next/static/a.js')).toBe(false);
  expect(matches('/api/nav')).toBe(false);
  expect(matches('/portal-bar.js')).toBe(false);
  expect(matches('/portal-bar.js?v=abc123')).toBe(false);
  expect(matches('/favicon.ico')).toBe(false);
  expect(matches('/portal-theme.css')).toBe(false);
});

test('the no-access page uses the visitor\'s theme cookies', async () => {
  const res = await proxy(req('/hr', { accept: 'text/html', cookie: `portal_theme=signature; portal_mode=dark; portal_session=${BOB}` }));
  expect(await res.text()).toContain('data-theme="signature" data-mode="dark"');
});

test('the real matcher runs the proxy for every spelling of a path except the portal\'s own files', () => {
  const matches = (url) => unstable_doesMiddlewareMatch({ config, url });
  // Encoded, dotted, cased, doubled and suffixed spellings all reach the proxy,
  // which then routes them or leaves them to the portal.
  const checked = ['/billing/', '/%62illing', '/billing%2Fapi', '/Billing', '/billing/./api', '/billing/../hr', '/billing;x',
    '/_next/../billing', '/_next/%2e%2e/billing', '/_nextx/billing', '/api/nav/', '/api/nav%2F', '/api/nav/../../billing',
    '/api/navx', '/portal-bar.js/x', '/favicon.ico/x', '/api/sign-in', '/sign-in'];
  for (const url of checked) expect([url, matches(url)]).toEqual([url, true]);
  // Skipped by the matcher. None of these can reach a team app: only the proxy
  // forwards to apps, so a skipped path is always served by the portal itself.
  for (const url of ['//billing', '/_next/static/a.js', '/api/nav', '/portal-bar.js', '/favicon.ico']) {
    expect([url, matches(url)]).toEqual([url, false]);
  }
});

test('spellings that are not exactly an app path are left to the portal, never forwarded', async () => {
  for (const path of ['/%62illing', '/Billing', '/billingx', '/billing%2Fapi']) {
    const res = await proxy(req(path, signedIn(BOB, json)));
    expect([path, res.headers.get('x-middleware-next')]).toEqual([path, '1']);
  }
  expect(accessFor).not.toHaveBeenCalled();
});

test('GET /api/nav: signed out gets Home only and no user', async () => {
  const res = await navGET(req('/api/nav'));
  expect(await res.json()).toEqual({ user: null, links: [{ name: 'Home', href: '/' }] });
  expect(res.headers.get('cache-control')).toBe('private, no-store');
  expect(accessFor).not.toHaveBeenCalled();
});

test('GET /api/nav: signed in gets Home plus only the apps they may open', async () => {
  const res = await navGET(req('/api/nav', signedIn(BOB)));
  expect(res.headers.get('cache-control')).toBe('private, no-store');
  expect(await res.json()).toEqual({
    user: { name: 'bob' },
    links: [{ name: 'Home', href: '/' }, { name: 'Billing', href: '/billing' }],
  });
  const alice = tokenFor('alice', ['billing', 'hr']);
  expect((await (await navGET(req('/api/nav', signedIn(alice)))).json()).links.map((l) => l.href)).toEqual(['/', '/billing', '/hr']);
});

test('GET /api/nav: access check down gives 503 with Home only', async () => {
  accessFor.mockResolvedValue({ ok: false });
  const res = await navGET(req('/api/nav', signedIn(BOB)));
  expect(res.status).toBe(503);
  expect(res.headers.get('cache-control')).toBe('private, no-store');
  expect(await res.json()).toEqual({
    user: { name: 'bob' },
    links: [{ name: 'Home', href: '/' }],
    error: 'The access check is unavailable right now. Try again in a moment.',
  });
});

test('GET /portal-bar.js serves the header and footer script as JavaScript', async () => {
  const res = barGET(new Request('http://localhost:3000/portal-bar.js?v=dev'));
  expect(res.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
  const body = await res.text();
  expect(body).toContain('portal-bar');
  expect(body).toContain('portal-footer');
});

test('GET /portal-bar.js is not cached for good outside a real build', () => {
  // Tests have no build version, so even a matching ?v= must not be cached for a year.
  expect(barGET(new Request('http://localhost:3000/portal-bar.js?v=dev')).headers.get('cache-control')).toBe('no-cache');
  expect(barGET(new Request('http://localhost:3000/portal-bar.js')).headers.get('cache-control')).toBe('no-cache');
});

test('open mode: no cookie needed, the guest goes through the access hook and each app gets a guest token', async () => {
  vi.stubEnv('AUTH_PROVIDER', 'open');
  accessFor.mockImplementation(async (user, apps) => ({ ok: true, apps: user.roles.includes('admin') ? apps : [] }));
  const res = await proxy(req('/hr/api/people', json));
  expect(res.headers.get('x-middleware-rewrite')).toBe('http://hr:3000/hr/api/people');
  expect(accessFor.mock.calls[0][0]).toEqual({ sub: 'guest', name: 'Guest', roles: ['admin'] });
  expect(bearerUser(res.headers.get('x-middleware-request-authorization'), 'hr')).toEqual({ sub: 'guest', name: 'Guest', roles: ['admin'] });
  // A session cookie is ignored: still the guest, never bob.
  const withCookie = await proxy(req('/billing/api/invoices', signedIn(BOB, json)));
  expect(bearerUser(withCookie.headers.get('x-middleware-request-authorization'), 'billing')?.sub).toBe('guest');
  // The access hook still decides: a guest with no matching role is refused.
  vi.stubEnv('OPEN_MODE_ROLES', 'nothing');
  expect((await proxy(req('/billing', page))).status).toBe(403);
});

test('open mode without a usable secret lets nobody in', async () => {
  vi.stubEnv('AUTH_PROVIDER', 'open');
  vi.stubEnv('AUTH_TOKEN_SECRET', '');
  expect((await proxy(req('/billing/api/invoices', json))).status).toBe(401);
});

test('GET /api/nav in open mode: the guest, marked open, with the apps the hook allows', async () => {
  vi.stubEnv('AUTH_PROVIDER', 'open');
  vi.stubEnv('OPEN_MODE_ROLES', 'billing');
  expect(await (await navGET(req('/api/nav'))).json()).toEqual({
    user: { name: 'Guest', open: true },
    links: [{ name: 'Home', href: '/' }, { name: 'Billing', href: '/billing' }],
  });
});
