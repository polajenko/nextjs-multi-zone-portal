import { createHmac } from 'node:crypto';
import { expect, test } from 'vitest';
import { ISSUER, SESSION_AUDIENCE as AUDIENCE, appKey, deriveKey, secretProblem, sessionKey, signToken, verifyToken } from './jwt.js';

const SECRET = 'a-test-secret-that-is-at-least-32-chars';
const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const nowS = NOW / 1000;
const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

function sign(claims, { header = { alg: 'HS256', typ: 'JWT' }, secret = SECRET } = {}) {
  const data = `${b64(header)}.${b64(claims)}`;
  return `${data}.${createHmac('sha256', secret).update(data).digest('base64url')}`;
}
const good = (extra = {}) => ({ sub: 'bob', name: 'Bob', roles: ['billing'], iss: ISSUER, aud: AUDIENCE, iat: nowS, exp: nowS + 3600, ...extra });
const verify = (token, opts = {}) => verifyToken(token, opts.secret ?? SECRET, { audience: AUDIENCE, now: opts.now ?? NOW });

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

test('a token is accepted only for the audience the caller asks for, and never without one', () => {
  const forBilling = sign(good({ aud: 'billing' }));
  expect(verifyToken(forBilling, SECRET, { audience: 'billing', now: NOW })?.sub).toBe('bob');
  expect(verifyToken(forBilling, SECRET, { audience: 'hr', now: NOW })).toBeNull();
  expect(verify(forBilling)).toBeNull(); // an app token is not a session
  expect(verifyToken(sign(good()), SECRET, { now: NOW })).toBeNull();
  expect(verifyToken(sign(good({ aud: '' })), SECRET, { audience: '', now: NOW })).toBeNull();
});

test('signToken makes a token that verifyToken accepts, and the apps\' copy would too', () => {
  const token = signToken(good(), SECRET);
  expect(token).toBe(sign(good()));
  expect(verify(token)).toEqual({ sub: 'bob', name: 'Bob', roles: ['billing'] });
});

test('signToken refuses to sign with a missing, empty or short secret', () => {
  for (const secret of [undefined, '', 'x'.repeat(31)]) {
    expect(() => signToken(good(), secret)).toThrow(/AUTH_TOKEN_SECRET is missing or shorter than 32/);
  }
});

test('verifyToken uses the real clock by default', () => {
  const t = Math.floor(Date.now() / 1000);
  expect(verifyToken(sign(good({ iat: t, exp: t + 60 })), SECRET, { audience: AUDIENCE })?.sub).toBe('bob');
  expect(verifyToken(sign(good({ iat: t - 7200, exp: t - 3600 })), SECRET, { audience: AUDIENCE })).toBeNull();
});

test('derived keys are 64 hex characters, differ by purpose and app, and need a usable master secret', () => {
  expect(sessionKey(SECRET)).toMatch(/^[0-9a-f]{64}$/);
  expect(appKey(SECRET, 'billing')).toMatch(/^[0-9a-f]{64}$/);
  const keys = new Set([sessionKey(SECRET), appKey(SECRET, 'billing'), appKey(SECRET, 'hr'), appKey('another-secret-that-is-also-32-chars-long', 'billing'), SECRET]);
  expect(keys.size).toBe(5);
  expect(appKey(SECRET, 'billing')).toBe(deriveKey(SECRET, 'app-token:billing'));
  for (const id of [undefined, '', 'Billing', 'a:b']) expect(appKey(SECRET, id)).toBeNull();
  for (const bad of [undefined, '', 'x'.repeat(31)]) {
    expect(sessionKey(bad)).toBeNull();
    expect(appKey(bad, 'billing')).toBeNull();
    expect(() => signToken(good(), sessionKey(bad))).toThrow();
    expect(verifyToken(sign(good()), sessionKey(bad), { audience: AUDIENCE, now: NOW })).toBeNull();
  }
});
