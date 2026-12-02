import { expect, test, vi } from 'vitest';
import { PROVIDERS, authProvider } from './auth-provider.js';

test('no AUTH_PROVIDER, or an empty one, means nobody can sign in', () => {
  expect(authProvider({})).toBe('none');
  expect(authProvider({ AUTH_PROVIDER: '' })).toBe('none');
});

test('each known provider is used as given', () => {
  for (const name of PROVIDERS) expect(authProvider({ AUTH_PROVIDER: name })).toBe(name);
  expect(PROVIDERS).toEqual(['none', 'dev', 'ldap']);
});

test('an unknown provider (a typo, or one not built yet) counts as none and says why', () => {
  for (const value of ['Dev', 'LDAP', 'entra', 'yes']) {
    const log = vi.fn();
    expect(authProvider({ AUTH_PROVIDER: value }, log)).toBe('none');
    expect(log).toHaveBeenCalledWith(`AUTH_PROVIDER "${value}" is not one of none, dev, ldap, so nobody can sign in.`);
  }
});

test('reads process.env by default', () => {
  vi.stubEnv('AUTH_PROVIDER', 'dev');
  expect(authProvider()).toBe('dev');
  vi.unstubAllEnvs();
});
