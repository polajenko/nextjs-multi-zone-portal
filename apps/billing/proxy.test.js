import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { authorize } from './access.js';
import { AUDIENCE, ISSUER } from './lib/auth.js';
import { BASE_PATH } from './lib/base.js';

vi.mock('./access.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, authorize: vi.fn(real.authorize) };
});
const { proxy } = await import('./proxy.js');
const real = await vi.importActual('./access.js');

const SECRET = 'a-test-secret-that-is-at-least-32-chars';
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function tokenFor(sub, roles) {
  const t = Math.floor(Date.now() / 1000);
  const data = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, name: sub, roles, iss: ISSUER, aud: AUDIENCE, iat: t, exp: t + 3600 })}`;
  return `${data}.${createHmac('sha256', SECRET).update(data).digest('base64url')}`;
}

// Built the way Next builds them at run time: basePath known, so pathname excludes it.
const req = (path, headers = {}) =>
  new NextRequest(`http://localhost:3001${BASE_PATH}${path}`, { headers, nextConfig: { basePath: BASE_PATH } });
const page = { accept: 'text/html,application/xhtml+xml' };
const json = { accept: 'application/json' };
const as = (sub, roles) => ({ authorization: `Bearer ${tokenFor(sub, roles)}` });

beforeEach(() => vi.stubEnv('AUTH_TOKEN_SECRET', SECRET));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  authorize.mockImplementation(real.authorize);
});

test('a page load without a token gets a 401 page that says to sign in through the portal', async () => {
  const res = await proxy(req('', page));
  expect(res.status).toBe(401);
  expect(res.headers.get('content-type')).toMatch(/text\/html/);
  expect(await res.text()).toContain('Sign in through the portal');
  expect(authorize).not.toHaveBeenCalled();
});

test('an API call without a token, or with a forged one, gets 401 JSON', async () => {
  for (const headers of [json, { ...json, authorization: 'Bearer abc.def.ghi' }, { ...json, authorization: `Bearer ${tokenFor('bob', ['billing'])}x` }]) {
    const res = await proxy(req('/api/invoices', headers));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Sign in through the portal to use this app.' });
  }
});

test('a token is refused when the app has no usable secret', async () => {
  vi.stubEnv('AUTH_TOKEN_SECRET', '');
  expect((await proxy(req('/api/widget', { ...json, ...as('bob', ['billing']) }))).status).toBe(401);
});

test('an allowed user passes through to the app, for pages, API calls and the widget', async () => {
  for (const [path, headers] of [['', page], ['/api/invoices', json], ['/api/widget', {}]]) {
    const res = await proxy(req(path, { ...headers, ...as('bob', ['billing']) }));
    expect(res.headers.get('x-middleware-next')).toBe('1');
  }
  expect(authorize.mock.calls[0][0]).toEqual({ sub: 'bob', name: 'bob', roles: ['billing'] });
});

test('a user the hook refuses gets 403 with its reason, as a page or as JSON', async () => {
  const pageRes = await proxy(req('', { ...page, ...as('carol', ['hr']) }));
  expect(pageRes.status).toBe(403);
  expect(await pageRes.text()).toContain('Billing is for people with the billing or admin role.');
  const apiRes = await proxy(req('/api/invoices', { ...json, ...as('carol', ['hr']) }));
  expect(apiRes.status).toBe(403);
  expect(await apiRes.json()).toEqual({ error: 'Billing is for people with the billing or admin role.' });
});

test('a refusal without a reason, or an answer that is not a clear yes, is a 403', async () => {
  for (const answer of [{ allow: false }, { allow: 'yes' }, undefined, null, { allow: false, reason: 7 }]) {
    authorize.mockResolvedValueOnce(answer);
    const res = await proxy(req('/api/invoices', { ...json, ...as('bob', ['billing']) }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'You do not have access to this.' });
  }
});

test('a reason is shown as text, never as HTML', async () => {
  authorize.mockReturnValueOnce({ allow: false, reason: '<script>x</script>' });
  const res = await proxy(req('', { ...page, ...as('bob', ['billing']) }));
  expect(await res.text()).toContain('&#60;script&#62;x&#60;/script&#62;');
});

test('a hook that throws fails closed with 503', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  authorize.mockRejectedValueOnce(new Error('db down'));
  const res = await proxy(req('/api/invoices', { ...json, ...as('bob', ['billing']) }));
  expect(res.status).toBe(503);
  expect((await res.json()).error).toMatch(/unavailable/);
  authorize.mockImplementationOnce(() => {
    throw new Error('sync failure');
  });
  const pageRes = await proxy(req('', { ...page, ...as('bob', ['billing']) }));
  expect(pageRes.status).toBe(503);
  expect(await pageRes.text()).toContain('No access');
  expect(errors).toHaveBeenCalledTimes(2);
  errors.mockRestore();
});

test('built static files stay public; everything else needs a token', async () => {
  expect((await proxy(req('/_next/static/chunks/a.js'))).headers.get('x-middleware-next')).toBe('1');
  expect((await proxy(req('/_next/image'))).status).toBe(401);
  expect((await proxy(req('/api/widget'))).status).toBe(401);
});

test('a POST with an HTML accept header is not treated as a page load', async () => {
  const res = await proxy(new NextRequest(`http://localhost:3001${BASE_PATH}`, { method: 'POST', headers: page, nextConfig: { basePath: BASE_PATH } }));
  expect(res.headers.get('content-type')).toMatch(/json/);
});

test('client-side navigation (rsc header) gets JSON errors, not a page', async () => {
  const res = await proxy(req('', { ...page, rsc: '1' }));
  expect(res.status).toBe(401);
  expect(res.headers.get('content-type')).toMatch(/json/);
});
