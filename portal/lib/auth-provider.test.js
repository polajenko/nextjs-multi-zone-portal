import { expect, test, vi } from 'vitest';
import { PROVIDERS, authProvider, guestUser, warnIfOpen } from './auth-provider.js';

test('no AUTH_PROVIDER, or an empty one, means nobody can sign in', () => {
  expect(authProvider({})).toBe('none');
  expect(authProvider({ AUTH_PROVIDER: '' })).toBe('none');
});

test('each known provider is used as given', () => {
  for (const name of PROVIDERS) expect(authProvider({ AUTH_PROVIDER: name })).toBe(name);
  expect(PROVIDERS).toEqual(['none', 'dev', 'ldap', 'open']);
});

test('an unknown provider (a typo, or one not built yet) counts as none and says why', () => {
  for (const value of ['Dev', 'LDAP', 'Open', 'entra', 'yes']) {
    const log = vi.fn();
    expect(authProvider({ AUTH_PROVIDER: value }, log)).toBe('none');
    expect(log).toHaveBeenCalledWith(`AUTH_PROVIDER "${value}" is not one of none, dev, ldap, open, so nobody can sign in.`);
  }
});

test('reads process.env by default', () => {
  vi.stubEnv('AUTH_PROVIDER', 'dev');
  expect(authProvider()).toBe('dev');
  vi.unstubAllEnvs();
});

test('open must be chosen exactly: other spellings mean none', () => {
  for (const value of ['Open', 'OPEN', ' open', 'opened']) expect(authProvider({ AUTH_PROVIDER: value }, () => {})).toBe('none');
  expect(authProvider({ AUTH_PROVIDER: 'open' })).toBe('open');
});

test('the open-mode guest is admin by default, or has the OPEN_MODE_ROLES roles', () => {
  expect(guestUser({})).toEqual({ sub: 'guest', name: 'Guest', roles: ['admin'] });
  expect(guestUser({ OPEN_MODE_ROLES: ' billing, hr ,,' })).toEqual({ sub: 'guest', name: 'Guest', roles: ['billing', 'hr'] });
  expect(guestUser({ OPEN_MODE_ROLES: '' }).roles).toEqual([]);
  vi.stubEnv('OPEN_MODE_ROLES', 'x');
  expect(guestUser().roles).toEqual(['x']);
  vi.unstubAllEnvs();
});

test('the portal warns at start-up when open mode lets anyone in, and only then', async () => {
  const log = vi.fn();
  expect(warnIfOpen({ AUTH_PROVIDER: 'open' }, log)).toBe(true);
  expect(log).toHaveBeenCalledWith('WARNING: AUTH_PROVIDER=open (demo mode). Nobody signs in: anyone who can reach this portal gets in as "Guest" with roles: admin. Never use it with real data.');
  expect(warnIfOpen({ AUTH_PROVIDER: 'open', OPEN_MODE_ROLES: '' }, log)).toBe(true);
  expect(log.mock.calls[1][0]).toMatch(/with roles: none\./);
  for (const AUTH_PROVIDER of [undefined, 'none', 'dev', 'ldap', 'Open']) expect(warnIfOpen({ AUTH_PROVIDER }, log)).toBe(false);
  expect(log).toHaveBeenCalledTimes(2);
  const { register } = await import('../instrumentation.js');
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubEnv('AUTH_PROVIDER', 'open');
  register();
  expect(warn).toHaveBeenCalledTimes(1);
  vi.stubEnv('AUTH_PROVIDER', 'dev');
  register();
  expect(warn).toHaveBeenCalledTimes(1);
  warn.mockRestore();
  vi.unstubAllEnvs();
});
