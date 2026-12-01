import { expect, test } from 'vitest';
import { CSP, contentSecurityPolicy } from './csp.js';

const directives = (policy) => Object.fromEntries(policy.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1).join(' ')]));

test('only the portal\'s own scripts run, nothing frames the portal, and forms post only to it', () => {
  const d = directives(CSP);
  expect(d['default-src']).toBe("'self'");
  expect(d['script-src']).toBe("'self' 'unsafe-inline'");
  expect(d['object-src']).toBe("'none'");
  expect(d['base-uri']).toBe("'self'");
  expect(d['frame-ancestors']).toBe("'none'");
  expect(d['form-action']).toBe("'self'");
  expect(d['connect-src']).toBe("'self'");
  expect(d['img-src']).toBe("'self' data:");
  expect(CSP).not.toMatch(/\*|https?:/);
});

test('a dev server also allows eval, which next dev needs; production never does', () => {
  expect(directives(contentSecurityPolicy({ dev: true }))['script-src']).toBe("'self' 'unsafe-inline' 'unsafe-eval'");
  expect(contentSecurityPolicy()).toBe(CSP);
});
