import { expect, test, vi } from 'vitest';
import { CONDITIONAL_REQUEST_HEADERS, forwardPage, injectBarStream, portalPage, wantsFullPage, withoutHopByHop } from './forward.js';
import { BAR_TAG } from './portal-bar.js';
import { CSP } from './csp.js';

const h = (obj) => new Headers(obj);

test('wantsFullPage is true only for a browser page load', () => {
  expect(wantsFullPage('GET', h({ accept: 'text/html,application/xhtml+xml' }))).toBe(true);
  expect(wantsFullPage('POST', h({ accept: 'text/html' }))).toBe(false);
  expect(wantsFullPage('GET', h({ accept: 'application/json' }))).toBe(false);
  expect(wantsFullPage('GET', h({}))).toBe(false);
  // Next.js client-side navigation asks for data, not a page.
  expect(wantsFullPage('GET', h({ accept: 'text/html', rsc: '1' }))).toBe(false);
});

test('withoutHopByHop drops connection-level headers, including ones named in Connection', () => {
  const out = withoutHopByHop(
    h({ connection: 'keep-alive, X-Secret-Hop', 'keep-alive': 'timeout=5', 'x-secret-hop': '1', upgrade: 'h2c', te: 'trailers', cookie: 'a=1' }),
  );
  expect([...out.keys()]).toEqual(['cookie']);
});

test('withoutHopByHop keeps everything when there is no Connection header', () => {
  expect([...withoutHopByHop(h({ accept: 'x' })).keys()]).toEqual(['accept']);
});

// Runs text chunks through the injector and returns what comes out.
async function inject(chunks, limit) {
  const out = new ReadableStream({
    start(c) {
      chunks.forEach((chunk) => c.enqueue(chunk));
      c.close();
    },
  }).pipeThrough(injectBarStream(limit));
  let text = '';
  for await (const part of out) text += part;
  return text;
}

test('injectBarStream adds the tag just before </head>', async () => {
  expect(await inject(['<html><head><title>x</title></head><body>hi</body></html>'])).toBe(
    `<html><head><title>x</title>${BAR_TAG}</head><body>hi</body></html>`,
  );
});

test('injectBarStream finds </head> split across two chunks', async () => {
  expect(await inject(['<head><title>x</title></he', 'ad><body>hi</body>'])).toBe(
    `<head><title>x</title>${BAR_TAG}</head><body>hi</body>`,
  );
});

test('injectBarStream adds the tag only once and passes later chunks straight on', async () => {
  expect(await inject(['<head></head>', '<p></head></p>'])).toBe(`<head>${BAR_TAG}</head><p></head></p>`);
});

test('injectBarStream finds </HEAD> in any letter case', async () => {
  expect(await inject(['<HTML><HEAD></HEAD>'])).toBe(`<HTML><HEAD>${BAR_TAG}</HEAD>`);
});

test('injectBarStream puts the tag in the right place after characters that change length when lowercased', async () => {
  expect(await inject(['<title>İ</title></head>'])).toBe(`<title>İ</title>${BAR_TAG}</head>`);
});

test('injectBarStream accepts whitespace before the closing > of </head>', async () => {
  expect(await inject(['<head></head >'])).toBe(`<head>${BAR_TAG}</head >`);
  expect(await inject(['<head></head\n>'])).toBe(`<head>${BAR_TAG}</head\n>`);
  expect(await inject(['<head><header-thing></headx>'])).toBe('<head><header-thing></headx>');
});

test('injectBarStream finds </HEAD> split across chunks in any letter case', async () => {
  expect(await inject(['<head></HE', 'AD>'])).toBe(`<head>${BAR_TAG}</HEAD>`);
});

test('injectBarStream leaves a page without a head unchanged, including short pages', async () => {
  expect(await inject(['just ', 'text'])).toBe('just text');
  expect(await inject(['ab'])).toBe('ab');
  expect(await inject([])).toBe('');
});

test('injectBarStream stops looking after the limit and streams the rest unchanged', async () => {
  expect(await inject(['0123456789', 'abcdefghij', '</head>'], 15)).toBe('0123456789abcdefghij</head>');
});

function request(headers = {}) {
  return new Request('http://localhost:3000/billing?status=paid', {
    headers: { host: 'localhost:3000', accept: 'text/html', 'accept-encoding': 'gzip', cookie: 'a=1', ...headers },
  });
}

const target = new URL('http://billing:3000/billing?status=paid');

test('forwardPage fetches the page from the app and adds the portal bar', async () => {
  const upstreamHeaders = new Headers({ 'content-type': 'text/html; charset=utf-8', 'content-length': '40', connection: 'keep-alive' });
  upstreamHeaders.append('set-cookie', 's=2');
  upstreamHeaders.append('set-cookie', 't=3');
  const fetchImpl = vi.fn(async () => new Response('<html><head></head><body>hi</body></html>', { status: 200, headers: upstreamHeaders }));
  const res = await forwardPage(request({ 'keep-alive': 'timeout=5' }), target, { fetchImpl });
  const [url, init] = fetchImpl.mock.calls[0];
  expect(url).toBe(target);
  expect(init.redirect).toBe('manual');
  expect(init.headers.get('cookie')).toBe('a=1');
  expect(init.headers.get('x-forwarded-host')).toBe('localhost:3000');
  expect(init.headers.has('host')).toBe(false);
  expect(init.headers.has('accept-encoding')).toBe(false);
  expect(init.headers.has('keep-alive')).toBe(false);
  expect(res.status).toBe(200);
  expect(res.headers.getSetCookie()).toEqual(['s=2', 't=3']);
  expect(res.headers.has('content-length')).toBe(false);
  expect(res.headers.has('connection')).toBe(false);
  expect(await res.text()).toBe(`<html><head>${BAR_TAG}</head><body>hi</body></html>`);
});

test('forwardPage always asks the app for the full page, never "not modified"', async () => {
  const fetchImpl = vi.fn(async () => new Response('<head></head>', { headers: { 'content-type': 'text/html' } }));
  await forwardPage(
    request({
      'if-none-match': '"abc"',
      'if-modified-since': 'Tue, 01 Dec 2026 00:00:00 GMT',
      'if-match': '"abc"',
      'if-unmodified-since': 'Tue, 01 Dec 2026 00:00:00 GMT',
      'if-range': '"abc"',
      range: 'bytes=0-99',
    }),
    target,
    { fetchImpl },
  );
  const sent = fetchImpl.mock.calls[0][1].headers;
  for (const name of CONDITIONAL_REQUEST_HEADERS) expect(sent.has(name), name).toBe(false);
});

test('forwardPage stops shared caches keeping a page and drops the app validators', async () => {
  // A prerendered Next.js page: cacheable for a year by shared caches, with an ETag for its own HTML.
  const fetchImpl = async () =>
    new Response('<head></head>', {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 's-maxage=31536000',
        etag: '"77xbbe7x5v4j2"',
        'last-modified': 'Tue, 01 Dec 2026 00:00:00 GMT',
      },
    });
  const res = await forwardPage(request(), target, { fetchImpl });
  expect(res.headers.get('cache-control')).toBe('private, no-cache');
  expect(res.headers.has('etag')).toBe(false);
  expect(res.headers.has('last-modified')).toBe(false);
  expect(await res.text()).toBe(`<head>${BAR_TAG}</head>`);
});

test('forwardPage passes a non-HTML answer through untouched', async () => {
  const fetchImpl = async () =>
    new Response('{"a":1}', { status: 404, headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' } });
  const res = await forwardPage(request(), target, { fetchImpl });
  expect(res.status).toBe(404);
  expect(res.headers.has('content-encoding')).toBe(false);
  expect(await res.text()).toBe('{"a":1}');
});

test('forwardPage edits UTF-8 pages and leaves pages in other charsets alone', async () => {
  const page = (type) => async () => new Response('<head></head>', { headers: { 'content-type': type } });
  const body = async (type) => (await forwardPage(request(), target, { fetchImpl: page(type) })).text();
  expect(await body('text/html; charset=UTF-8')).toContain(BAR_TAG);
  expect(await body('text/html; charset="utf-8"')).toContain(BAR_TAG);
  expect(await body('text/html')).toContain(BAR_TAG);
  expect(await body('text/html; charset=utf8')).toContain(BAR_TAG);
  expect(await body('text/html; charset=iso-8859-1')).toBe('<head></head>');
  expect(await body('text/html; charset=utf-8x')).toBe('<head></head>');
});

test('forwardPage treats an answer with no content type as not HTML', async () => {
  const res = await forwardPage(request(), target, { fetchImpl: async () => new Response('</head>') });
  expect(await res.text()).toBe('</head>');
});

test('forwardPage handles an HTML answer with no body', async () => {
  const fetchImpl = async () => new Response(null, { status: 204, headers: { 'content-type': 'text/html' } });
  const res = await forwardPage(request(), target, { fetchImpl });
  expect(res.status).toBe(204);
  expect(await res.text()).toBe('');
});

test('forwardPage points a redirect to the app\'s internal address back through the portal', async () => {
  const redirect = (location) => async () => new Response(null, { status: 307, headers: { location } });
  const locationAfter = async (location) =>
    (await forwardPage(request(), target, { fetchImpl: redirect(location) })).headers.get('location');
  expect(await locationAfter('http://billing:3000/billing/login?next=%2F#top')).toBe('/billing/login?next=%2F#top');
  expect(await locationAfter('http://billing:3000')).toBe('/');
  expect(await locationAfter('/billing/relative')).toBe('/billing/relative');
  // Only the exact internal origin is rewritten, not one that merely starts the same.
  expect(await locationAfter('http://billing:30001/x')).toBe('http://billing:30001/x');
  expect(await locationAfter('https://login.example.com/x')).toBe('https://login.example.com/x');
  // A malformed location is passed on as it is, never thrown.
  expect(await locationAfter('http://[')).toBe('http://[');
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
  expect(html).toContain('This app isn&#39;t available right now');
  expect(html).toContain('It could not be reached.');
  expect(html).toContain(BAR_TAG);
  expect(log).toHaveBeenCalledWith('Portal: http://billing:3000 could not be reached:', 'fetch failed');
});

test('forwardPage gives up on an app that does not start answering and shows a 504 page', async () => {
  const log = vi.fn();
  // Never answers; only the abort signal ends the wait.
  const fetchImpl = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const res = await forwardPage(request(), target, { fetchImpl, log, timeoutMs: 30 });
  expect(res.status).toBe(504);
  expect(await res.text()).toContain('It took too long to answer.');
  expect(log.mock.calls[0][0]).toBe('Portal: http://billing:3000 took too long to answer:');
});

test('forwardPage does not cut off a slow download once the app has started answering', async () => {
  let signal;
  const fetchImpl = async (url, init) => {
    signal = init.signal;
    const body = new ReadableStream({
      async start(c) {
        c.enqueue(new TextEncoder().encode('part one, '));
        await new Promise((r) => setTimeout(r, 80)); // longer than the time limit
        c.enqueue(new TextEncoder().encode('part two'));
        c.close();
      },
    });
    return new Response(body, { headers: { 'content-type': 'text/csv' } });
  };
  const res = await forwardPage(request(), target, { fetchImpl, timeoutMs: 20 });
  expect(await res.text()).toBe('part one, part two');
  expect(signal.aborted).toBe(false);
});

test('forwardPage lets a page that breaks halfway end that page only, without throwing', async () => {
  const fetchImpl = async () => {
    const body = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('<html><head></head><body>start'));
        c.error(new TypeError('terminated'));
      },
    });
    return new Response(body, { headers: { 'content-type': 'text/html' } });
  };
  const res = await forwardPage(request(), target, { fetchImpl, log: () => {} });
  expect(res.status).toBe(200);
  await expect(res.text()).rejects.toThrow('terminated');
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

test('forwardPage sends the headers it is given instead of the browser\'s own', async () => {
  const fetchImpl = vi.fn(async () => new Response('ok'));
  const requestHeaders = new Headers({ authorization: 'Bearer t', cookie: 'a=1', host: 'localhost:3000', connection: 'close' });
  await forwardPage(request({ cookie: 'a=1; portal_session=secret' }), target, { fetchImpl, requestHeaders });
  const sent = fetchImpl.mock.calls[0][1].headers;
  expect(sent.get('authorization')).toBe('Bearer t');
  expect(sent.get('cookie')).toBe('a=1');
  expect(sent.has('host')).toBe(false);
  expect(sent.has('connection')).toBe(false);
  expect(sent.get('x-forwarded-host')).toBe('localhost:3000');
});

test('forwardPage drops a cookie from the app that would replace the portal session, and keeps the others', async () => {
  const upstream = new Headers({ 'content-type': 'text/plain' });
  upstream.append('set-cookie', 'portal_session=evil; Path=/');
  upstream.append('set-cookie', 'theme=dark; Path=/billing');
  upstream.append('set-cookie', ' portal_session =evil2');
  upstream.append('set-cookie', 'portal_session_x=1');
  const res = await forwardPage(request(), target, { fetchImpl: async () => new Response('x', { headers: upstream }) });
  expect(res.headers.getSetCookie()).toEqual(['theme=dark; Path=/billing', 'portal_session_x=1']);
});

test('portalPage escapes its text and carries the portal bar', () => {
  const html = portalPage('A & B', '<h>', `"x" 'y'`);
  expect(html).toContain('<title>A &#38; B</title>');
  expect(html).toContain('<h1>&#60;h&#62;</h1>');
  expect(html).toContain('<p>&#34;x&#34; &#39;y&#39;</p>');
  expect(html).toContain(BAR_TAG);
});

test('forwardPage adds the portal\'s Content-Security-Policy next to any the app sets', async () => {
  const fetchImpl = async () =>
    new Response('<head></head>', { headers: { 'content-type': 'text/html', 'content-security-policy': "img-src 'none'" } });
  const res = await forwardPage(request(), target, { fetchImpl });
  expect(res.headers.get('content-security-policy')).toBe(`img-src 'none', ${CSP}`);
  const down = await forwardPage(request(), target, { fetchImpl: async () => { throw new Error('x'); }, log: () => {} });
  expect(down.headers.get('content-security-policy')).toBe(CSP);
});
