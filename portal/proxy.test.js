import { NextRequest } from 'next/server';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('./lib/registry.js', async (importOriginal) => ({ ...(await importOriginal()), loadApps: vi.fn() }));
vi.mock('./lib/forward.js', async (importOriginal) => ({ ...(await importOriginal()), forwardPage: vi.fn() }));

const { loadApps } = await import('./lib/registry.js');
const { forwardPage } = await import('./lib/forward.js');
const { proxy, config } = await import('./proxy.js');
const { GET: navGET } = await import('./app/api/nav/route.js');
const { GET: barGET } = await import('./app/portal-bar.js/route.js');

const billing = { id: 'billing', name: 'Billing', path: '/billing', origin: 'http://billing:3000' };

afterEach(() => vi.clearAllMocks());

const req = (path, headers = {}) => new NextRequest(`http://localhost:3000${path}`, { headers });

test('a path that belongs to no app is left to the portal', () => {
  loadApps.mockReturnValue([billing]);
  const res = proxy(req('/somewhere'));
  expect(res.headers.get('x-middleware-next')).toBe('1');
  expect(forwardPage).not.toHaveBeenCalled();
});

test('API calls and files under an app path are rewritten to that app, query string kept', () => {
  loadApps.mockReturnValue([billing]);
  const res = proxy(req('/billing/api/invoices?x=1', { accept: 'application/json' }));
  expect(res.headers.get('x-middleware-rewrite')).toBe('http://billing:3000/billing/api/invoices?x=1');
  expect(forwardPage).not.toHaveBeenCalled();
});

test('a full page load of an app goes through forwardPage to add the portal menu', () => {
  loadApps.mockReturnValue([billing]);
  forwardPage.mockReturnValue('forwarded');
  const request = req('/billing?status=paid', { accept: 'text/html' });
  expect(proxy(request)).toBe('forwarded');
  expect(forwardPage.mock.calls[0][1].href).toBe('http://billing:3000/billing?status=paid');
});

test('an app removed from the registry stops being routed on the next request', () => {
  loadApps.mockReturnValue([]);
  expect(proxy(req('/billing')).headers.get('x-middleware-next')).toBe('1');
});

test('the matcher skips the portal\'s own files, menu script and nav API', () => {
  const pattern = new RegExp(`^${config.matcher[0]}$`);
  expect(pattern.test('/billing')).toBe(true);
  expect(pattern.test('/billing/_next/static/a.js')).toBe(true);
  expect(pattern.test('/_next/static/a.js')).toBe(false);
  expect(pattern.test('/api/nav')).toBe(false);
  expect(pattern.test('/portal-bar.js')).toBe(false);
  expect(pattern.test('/favicon.ico')).toBe(false);
});

test('GET /api/nav returns Home plus every registered app', async () => {
  loadApps.mockReturnValue([billing]);
  expect(await navGET().json()).toEqual([
    { name: 'Home', href: '/' },
    { name: 'Billing', href: '/billing' },
  ]);
});

test('GET /portal-bar.js serves the menu script as JavaScript', async () => {
  const res = barGET();
  expect(res.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
  expect(await res.text()).toContain('portal-bar');
});
