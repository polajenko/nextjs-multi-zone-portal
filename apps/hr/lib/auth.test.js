import { createHmac } from 'node:crypto';
import { expect, test } from 'vitest';
import { AUDIENCE, ISSUER, bearerToken, secretProblem, userFromRequest, verifyToken } from './auth.js';

const SECRET = 'a-test-secret-that-is-at-least-32-chars';
const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const nowS = NOW / 1000;
const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

function sign(claims, { header = { alg: 'HS256', typ: 'JWT' }, secret = SECRET } = {}) {
  const data = `${b64(header)}.${b64(claims)}`;
  return `${data}.${createHmac('sha256', secret).update(data).digest('base64url')}`;
}
const good = (extra = {}) => ({ sub: 'bob', name: 'Bob', roles: ['billing'], iss: ISSUER, aud: AUDIENCE, iat: nowS, exp: nowS + 3600, ...extra });
const verify = (token, opts = {}) => verifyToken(token, opts.secret ?? SECRET, { now: opts.now ?? NOW });

test('a valid token gives the user', () => {
  expect(verify(sign(good()))).toEqual({ sub: 'bob', name: 'Bob', roles: ['billing'] });
});

test('missing name falls back to the user id; missing roles means no roles', () => {
  expect(verify(sign(good({ name: undefined, roles: undefined })))).toEqual({ sub: 'bob', name: 'bob', roles: [] });
});

test('an audience list that includes this audience is accepted', () => {
  expect(verify(sign(good({ aud: ['other', AUDIENCE] })))?.sub).toBe('bob');
  expect(verify(sign(good({ aud: ['other'] })))).toBeNull();
});

test('a token signed with another secret is refused', () => {
  expect(verify(sign(good(), { secret: 'another-secret-that-is-also-32-chars-long' }))).toBeNull();
});

test('a changed payload with the old signature is refused', () => {
  const [h, , s] = sign(good()).split('.');
  expect(verify(`${h}.${b64(good({ roles: ['admin'] }))}.${s}`)).toBeNull();
});

test('alg "none" and any algorithm other than HS256 are refused', () => {
  expect(verify(`${b64({ alg: 'none' })}.${b64(good())}.`)).toBeNull();
  expect(verify(`${b64({ alg: 'none' })}.${b64(good())}.${b64('x')}`)).toBeNull();
  expect(verify(sign(good(), { header: { alg: 'HS512' } }))).toBeNull();
  expect(verify(sign(good(), { header: { alg: 'RS256' } }))).toBeNull();
  expect(verify(sign(good(), { header: {} }))).toBeNull();
});

test('expiry is required and checked, with one minute of clock skew', () => {
  expect(verify(sign(good({ exp: undefined })))).toBeNull();
  expect(verify(sign(good({ exp: 'soon' })))).toBeNull();
  expect(verify(sign(good({ exp: nowS - 60 })))?.sub).toBe('bob');
  expect(verify(sign(good({ exp: nowS - 61 })))).toBeNull();
});

test('a token issued or valid only in the future is refused, beyond the skew', () => {
  expect(verify(sign(good({ iat: nowS + 60 })))?.sub).toBe('bob');
  expect(verify(sign(good({ iat: nowS + 61 })))).toBeNull();
  expect(verify(sign(good({ iat: 'x' })))).toBeNull();
  expect(verify(sign(good({ nbf: nowS + 61 })))).toBeNull();
  expect(verify(sign(good({ nbf: nowS })))?.sub).toBe('bob');
  expect(verify(sign(good({ nbf: null })))).toBeNull();
});

test('only tokens made for this app are accepted', () => {
  expect(AUDIENCE).toBe('hr');
  expect(verify(sign(good({ aud: 'billing' })))).toBeNull();
  expect(verify(sign(good({ aud: 'portal-session' })))).toBeNull();
  expect(verify(sign(good({ aud: 'portal-apps' })))).toBeNull();
});

test('the wrong issuer or audience is refused', () => {
  expect(verify(sign(good({ iss: 'someone-else' })))).toBeNull();
  expect(verify(sign(good({ iss: undefined })))).toBeNull();
  expect(verify(sign(good({ aud: 'other-apps' })))).toBeNull();
});

test('a missing user id or bad roles are refused', () => {
  expect(verify(sign(good({ sub: '' })))).toBeNull();
  expect(verify(sign(good({ sub: 7 })))).toBeNull();
  expect(verify(sign(good({ roles: 'admin' })))).toBeNull();
  expect(verify(sign(good({ roles: ['ok', 1] })))).toBeNull();
});

test('malformed input is refused without throwing', () => {
  for (const bad of [undefined, null, 42, '', 'abc', 'a.b', 'a.b.c.d', 'a..c', 'a b.c.d', '!!.@@.##', 'x'.repeat(9000)]) {
    expect(verify(bad)).toBeNull();
  }
  // Parts that decode to something other than a JSON object.
  expect(verify(`${b64('not json')}.${b64(good())}.x`)).toBeNull();
  expect(verify(`${b64([1])}.${b64(good())}.x`)).toBeNull();
  const data = `${b64({ alg: 'HS256' })}.${b64('[1,2]')}`;
  expect(verify(`${data}.${createHmac('sha256', SECRET).update(data).digest('base64url')}`)).toBeNull();
});

test('a missing or short secret refuses every token (fails closed)', () => {
  expect(secretProblem(undefined)).toMatch(/missing or shorter than 32/);
  expect(secretProblem('x'.repeat(31))).toMatch(/shorter than 32/);
  expect(secretProblem('x'.repeat(32))).toBeNull();
  const short = 'short';
  expect(verifyToken(sign(good(), { secret: short }), short, { now: NOW })).toBeNull();
  expect(verifyToken(sign(good()), undefined, { now: NOW })).toBeNull();
});

test('bearerToken reads only a well-formed Bearer header', () => {
  expect(bearerToken(new Headers({ authorization: 'Bearer abc.def.ghi' }))).toBe('abc.def.ghi');
  expect(bearerToken(new Headers({ authorization: 'bearer abc' }))).toBe('abc');
  expect(bearerToken(new Headers({ authorization: 'Basic abc' }))).toBeNull();
  expect(bearerToken(new Headers({ authorization: 'Bearer a b' }))).toBeNull();
  expect(bearerToken(new Headers())).toBeNull();
});

test('userFromRequest checks the Bearer token with the secret from the environment', () => {
  const request = new Request('http://x/billing', { headers: { authorization: `Bearer ${sign(good())}` } });
  expect(userFromRequest(request, { env: { AUTH_TOKEN_SECRET: SECRET }, now: NOW })?.sub).toBe('bob');
  expect(userFromRequest(request, { env: {}, now: NOW })).toBeNull();
  expect(userFromRequest(new Request('http://x/billing'), { env: { AUTH_TOKEN_SECRET: SECRET }, now: NOW })).toBeNull();
});

test('userFromRequest uses the real clock and environment by default', () => {
  const t = Math.floor(Date.now() / 1000);
  const request = new Request('http://x/', { headers: { authorization: `Bearer ${sign(good({ iat: t, exp: t + 60 }))}` } });
  const before = process.env.AUTH_TOKEN_SECRET;
  process.env.AUTH_TOKEN_SECRET = SECRET;
  try {
    expect(userFromRequest(request)?.sub).toBe('bob');
  } finally {
    if (before === undefined) delete process.env.AUTH_TOKEN_SECRET;
    else process.env.AUTH_TOKEN_SECRET = before;
  }
});
