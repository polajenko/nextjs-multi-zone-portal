import path from 'node:path';
import { expect, test, vi } from 'vitest';
import { TOKEN_TTL_S, demoUsersFile, issueToken, listDemoUsers } from './dev-idp.js';
import { sessionKey, verifyToken } from './jwt.js';

const SECRET = 'a-test-secret-that-is-at-least-32-chars';
const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const users = [
  { id: 'alice', name: 'Alice', roles: ['admin'] },
  { id: 'dave', name: 'Dave', roles: [] },
];
const fsWith = (text) => ({ readFileSync: () => text });

test('the demo users file is config/demo-users.json unless DEMO_USERS_FILE says otherwise', () => {
  expect(demoUsersFile({})).toBe(path.join(process.cwd(), 'config', 'demo-users.json'));
  expect(demoUsersFile({ DEMO_USERS_FILE: '/x.json' })).toBe('/x.json');
});

test('the real demo users file lists alice, bob, carol and dave', () => {
  expect(listDemoUsers().map((u) => u.id)).toEqual(['alice', 'bob', 'carol', 'dave']);
});

test('listDemoUsers reads valid users', () => {
  expect(listDemoUsers({ file: 'f', fsImpl: fsWith(JSON.stringify(users)) })).toEqual(users);
  expect(listDemoUsers({ file: 'f', fsImpl: fsWith('[]') })).toEqual([]);
});

test('listDemoUsers gives no users, and says why, for a missing or bad file', () => {
  const cases = [
    ['{', /cannot read f/],
    ['{}', /must be an array/],
    [JSON.stringify([{ id: 'Alice!', name: 'A', roles: [] }]), /must be an array/],
    [JSON.stringify([{ id: 'a', name: '', roles: [] }]), /must be an array/],
    [JSON.stringify([{ id: 'a', name: 'A', roles: [''] }]), /must be an array/],
    [JSON.stringify([{ id: 'a', name: 'A' }]), /must be an array/],
    [JSON.stringify([null]), /must be an array/],
    [JSON.stringify([users[0], users[0]]), /unique ids/],
  ];
  for (const [text, why] of cases) {
    const log = vi.fn();
    expect(listDemoUsers({ file: 'f', fsImpl: fsWith(text), log })).toEqual([]);
    expect(log.mock.calls[0][0]).toMatch(why);
  }
  const log = vi.fn();
  expect(listDemoUsers({ file: '/no/such/file.json', log })).toEqual([]);
  expect(log).toHaveBeenCalledTimes(1);
});

test('issueToken signs a one-hour token with the user\'s id, name and roles', () => {
  const result = issueToken('alice', { env: { AUTH_TOKEN_SECRET: SECRET }, now: NOW, users });
  expect(verifyToken(result.token, sessionKey(SECRET), { audience: 'portal-session', now: NOW })).toEqual({ sub: 'alice', name: 'Alice', roles: ['admin'] });
  const claims = JSON.parse(Buffer.from(result.token.split('.')[1], 'base64url').toString());
  expect(claims).toMatchObject({ iss: 'portal-dev-idp', aud: 'portal-session', iat: NOW / 1000, exp: NOW / 1000 + TOKEN_TTL_S });
  expect(TOKEN_TTL_S).toBe(3600);
  expect(verifyToken(result.token, sessionKey(SECRET), { audience: 'portal-session', now: NOW + (TOKEN_TTL_S + 61) * 1000 })).toBeNull();
});

test('issueToken refuses an unknown user', () => {
  for (const id of ['mallory', undefined, null, '']) {
    expect(issueToken(id, { env: { AUTH_TOKEN_SECRET: SECRET }, users })).toEqual({ status: 400, error: 'Unknown demo user.' });
  }
});

test('issueToken refuses to sign at all when the secret is missing or short (fails closed)', () => {
  for (const env of [{}, { AUTH_TOKEN_SECRET: '' }, { AUTH_TOKEN_SECRET: 'x'.repeat(31) }]) {
    const result = issueToken('alice', { env, users });
    expect(result.token).toBeUndefined();
    expect(result).toEqual({ status: 503, error: 'Sign-in is turned off: AUTH_TOKEN_SECRET is missing or shorter than 32 characters.' });
  }
});

test('issueToken uses the real users file, clock and environment by default', () => {
  vi.stubEnv('AUTH_TOKEN_SECRET', SECRET);
  try {
    expect(verifyToken(issueToken('bob').token, sessionKey(SECRET), { audience: 'portal-session' })?.roles).toEqual(['billing']);
  } finally {
    vi.unstubAllEnvs();
  }
});
