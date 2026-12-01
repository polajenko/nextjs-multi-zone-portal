import { expect, test, vi } from 'vitest';
import { forwardPage, injectBar, wantsFullPage } from './forward.js';
import { BAR_TAG } from './portal-bar.js';

const h = (obj) => new Headers(obj);

test('wantsFullPage is true only for a browser page load', () => {
  expect(wantsFullPage('GET', h({ accept: 'text/html,application/xhtml+xml' }))).toBe(true);
  expect(wantsFullPage('POST', h({ accept: 'text/html' }))).toBe(false);
  expect(wantsFullPage('GET', h({ accept: 'application/json' }))).toBe(false);
  expect(wantsFullPage('GET', h({}))).toBe(false);
  // Next.js client-side navigation asks for data, not a page.
  expect(wantsFullPage('GET', h({ accept: 'text/html', rsc: '1' }))).toBe(false);
});

test('injectBar adds the script tag just before </head>', () => {
  expect(injectBar('<html><head><title>x</title></head><body></body></html>')).toBe(
    `<html><head><title>x</title>${BAR_TAG}</head><body></body></html>`,
  );
});

test('injectBar leaves a page without a head alone', () => {
  expect(injectBar('just text')).toBe('just text');
});

function request(headers = {}) {
  return new Request('http://localhost:3000/billing?status=paid', {
    headers: { host: 'localhost:3000', accept: 'text/html', 'accept-encoding': 'gzip', cookie: 'a=1', ...headers },
  });
}

const target = new URL('http://billing:3000/billing?status=paid');

test('forwardPage fetches the page from the app and adds the portal bar', async () => {
  const fetchImpl = vi.fn(
    async () =>
      new Response('<html><head></head><body>hi</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8', 'content-length': '40', 'set-cookie': 's=2' },
      }),
  );
  const res = await forwardPage(request(), target, { fetchImpl });
  const [url, init] = fetchImpl.mock.calls[0];
  expect(url).toBe(target);
  expect(init.redirect).toBe('manual');
  expect(init.headers.get('cookie')).toBe('a=1');
  expect(init.headers.get('x-forwarded-host')).toBe('localhost:3000');
  expect(init.headers.has('host')).toBe(false);
  expect(init.headers.has('accept-encoding')).toBe(false);
  expect(res.status).toBe(200);
  expect(res.headers.get('set-cookie')).toBe('s=2');
  expect(res.headers.has('content-length')).toBe(false);
  expect(await res.text()).toContain(`${BAR_TAG}</head>`);
});

test('forwardPage passes a non-HTML answer through untouched', async () => {
  const fetchImpl = async () =>
    new Response('{"a":1}', { status: 404, headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' } });
  const res = await forwardPage(request(), target, { fetchImpl });
  expect(res.status).toBe(404);
  expect(res.headers.has('content-encoding')).toBe(false);
  expect(await res.text()).toBe('{"a":1}');
});

test('forwardPage treats an answer with no content type as not HTML', async () => {
  const res = await forwardPage(request(), target, { fetchImpl: async () => new Response('</head>') });
  expect(await res.text()).toBe('</head>');
});

test('forwardPage points a redirect to the app\'s internal address back through the portal', async () => {
  const redirect = (location) => async () => new Response(null, { status: 307, headers: { location } });
  let res = await forwardPage(request(), target, { fetchImpl: redirect('http://billing:3000/billing/login') });
  expect(res.status).toBe(307);
  expect(res.headers.get('location')).toBe('/billing/login');
  res = await forwardPage(request(), target, { fetchImpl: redirect('http://billing:3000') });
  expect(res.headers.get('location')).toBe('/');
  res = await forwardPage(request(), target, { fetchImpl: redirect('https://login.example.com/x') });
  expect(res.headers.get('location')).toBe('https://login.example.com/x');
});

test('forwardPage sends an empty forwarded host when the request has none', async () => {
  const fetchImpl = vi.fn(async () => new Response('ok'));
  const bare = new Request('http://localhost/billing', { headers: { accept: 'text/html' } });
  bare.headers.delete('host');
  await forwardPage(bare, target, { fetchImpl });
  expect(fetchImpl.mock.calls[0][1].headers.get('x-forwarded-host')).toBe('');
});

test('forwardPage shows a plain 502 page with the portal bar when the app is down', async () => {
  const log = vi.fn();
  const fetchImpl = async () => {
    throw new TypeError('fetch failed');
  };
  const res = await forwardPage(request(), target, { fetchImpl, log });
  expect(res.status).toBe(502);
  expect(res.headers.get('content-type')).toMatch(/text\/html/);
  const html = await res.text();
  expect(html).toContain("This app isn't available right now");
  expect(html).toContain(BAR_TAG);
  expect(log).toHaveBeenCalledWith('Portal: http://billing:3000 could not be reached:', 'fetch failed');
});

test('forwardPage gives up on an app that hangs and shows a 504 page', async () => {
  const log = vi.fn();
  // Never answers; only the abort signal ends the wait.
  const fetchImpl = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const res = await forwardPage(request(), target, { fetchImpl, log, timeoutMs: 30 });
  expect(res.status).toBe(504);
  expect(await res.text()).toContain('It took too long to answer.');
  expect(log.mock.calls[0][0]).toBe('Portal: http://billing:3000 took too long to answer:');
});

test('forwardPage shows the unavailable page when the app breaks halfway through its answer', async () => {
  const log = vi.fn();
  const fetchImpl = async () => ({
    headers: new Headers({ 'content-type': 'text/html' }),
    status: 200,
    text: async () => {
      throw new TypeError('terminated');
    },
  });
  const res = await forwardPage(request(), target, { fetchImpl, log });
  expect(res.status).toBe(502);
  expect(await res.text()).toContain('It could not be reached.');
});

test('forwardPage survives a failure that is not an Error object', async () => {
  const fetchImpl = async () => {
    throw undefined;
  };
  const res = await forwardPage(request(), target, { fetchImpl, log: () => {} });
  expect(res.status).toBe(502);
});

test('forwardPage uses the global fetch and console by default', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    // Port 1 refuses connections at once.
    const res = await forwardPage(request(), new URL('http://127.0.0.1:1/billing'));
    expect(res.status).toBe(502);
    expect(errors).toHaveBeenCalledTimes(1);
  } finally {
    errors.mockRestore();
  }
});
