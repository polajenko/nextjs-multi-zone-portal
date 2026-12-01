import { afterEach, expect, test, vi } from 'vitest';
import { VERSIONED_FILES, portalBarVersion } from './next.config.mjs';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const files = (script, lock) => (file) => (file.endsWith('portal-bar.js') ? script : lock);

test('the script version is 12 hex characters taken from the real files', () => {
  expect(portalBarVersion()).toMatch(/^[0-9a-f]{12}$/);
});

test('the version changes when the script source changes', () => {
  expect(portalBarVersion(files('a', 'lock'))).not.toBe(portalBarVersion(files('b', 'lock')));
});

test('the version changes when package-lock.json changes, e.g. a Next.js upgrade', () => {
  expect(portalBarVersion(files('a', 'next 16.4'))).not.toBe(portalBarVersion(files('a', 'next 16.5')));
});

test('the version is the same for the same files', () => {
  expect(portalBarVersion(files('a', 'lock'))).toBe(portalBarVersion(files('a', 'lock')));
});

test('a production build gets a real version; anything else gets "dev"', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  const prod = (await import('./next.config.mjs')).default;
  expect(prod.env.PORTAL_BAR_VERSION).toBe(portalBarVersion());
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'development');
  const dev = (await import('./next.config.mjs')).default;
  expect(dev.env.PORTAL_BAR_VERSION).toBe('dev');
});

test('the script route caches only the built version for good', async () => {
  vi.stubEnv('PORTAL_BAR_VERSION', 'abc123def456');
  const { GET } = await import('./app/portal-bar.js/route.js');
  const cache = (query) => GET(new Request(`http://localhost:3000/portal-bar.js${query}`)).headers.get('cache-control');
  expect(cache('?v=abc123def456')).toBe('public, max-age=31536000, immutable');
  expect(cache('?v=000000000000')).toBe('no-cache');
  expect(cache('')).toBe('no-cache');
});

test('every portal page gets the Content-Security-Policy; only a dev server may also use eval', async () => {
  const { CSP } = await import('./lib/csp.js');
  vi.stubEnv('NODE_ENV', 'production');
  const prod = (await import('./next.config.mjs')).default;
  const [rule] = await prod.headers();
  expect(rule.source).toBe('/:path*');
  expect(rule.headers).toEqual([{ key: 'Content-Security-Policy', value: CSP }]);
  expect(CSP).not.toContain('unsafe-eval');
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'development');
  const [devRule] = await (await import('./next.config.mjs')).default.headers();
  expect(devRule.headers[0].value).toContain("script-src 'self' 'unsafe-inline' 'unsafe-eval'");
});

test('the script version changes when the theme list or the theme cookie rules change', () => {
  const read = (overrides) => (file) => overrides[file] ?? `contents of ${file}`;
  const base = portalBarVersion(read({}));
  expect(portalBarVersion(read({ './themes/index.js': 'a fourth theme' }))).not.toBe(base);
  expect(portalBarVersion(read({ './lib/theme.js': 'new cookie rules' }))).not.toBe(base);
  expect(VERSIONED_FILES).toEqual(['./lib/portal-bar.js', './lib/theme.js', './themes/index.js', './package-lock.json']);
});
