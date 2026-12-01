import assert from 'node:assert/strict';
import { expect, test, vi } from 'vitest';
import { fetchWidget, validateWidget } from './widgets.js';

const good = { version: 1, title: 'Billing', kind: 'metric-list', link: '/billing', items: [{ label: 'Unpaid', value: 2 }] };

test('validateWidget accepts a well-formed widget of each kind', () => {
  assert.equal(validateWidget(good), null);
  assert.equal(validateWidget({ ...good, kind: 'list', items: [] }), null);
  assert.equal(
    validateWidget({ ...good, empty: 'None', items: [{ label: 'a', value: 'x', href: '/a' }, { label: 'b' }] }),
    null,
  );
});

test('validateWidget names the problem with a bad widget', () => {
  const cases = [
    [null, /not a widget/],
    ['text', /not a widget/],
    [[1, 2], /not a widget/],
    [{ ...good, version: 2 }, /version 2/],
    [{ ...good, version: '3' }, /version "3"/],
    [{ ...good, version: { toString: 1 } }, /version unknown/],
    [{ ...good, kind: 'map' }, /kind "map"/],
    [{ ...good, kind: { toString: {} } }, /kind unknown/],
    [{ ...good, title: '' }, /no title/],
    [{ ...good, title: 5 }, /no title/],
    [{ ...good, items: 'x' }, /no items/],
    [{ ...good, items: [null] }, /no label/],
    [{ ...good, items: [{ value: 1 }] }, /no label/],
    [{ ...good, items: ['text'] }, /no label/],
    [{ ...good, link: 5 }, /link must be a path on the portal/],
    [{ ...good, link: 'https://evil.example' }, /link must be a path on the portal/],
    [{ ...good, link: '//evil.example' }, /link must be a path on the portal/],
    [{ ...good, empty: {} }, /empty message is not text/],
    [{ ...good, items: Array.from({ length: 51 }, () => ({ label: 'x' })) }, /more than 50/],
    [{ ...good, items: [{ label: 'x', href: 7 }] }, /item link must be a path/],
    [{ ...good, items: [{ label: 'x', href: 'javascript:alert(1)' }] }, /item link must be a path/],
    [{ ...good, items: [{ label: 'x', href: '/\\evil.example' }] }, /item link must be a path/],
    [{ ...good, items: [{ label: 'x', href: '/\t/evil.example' }] }, /item link must be a path/],
    [{ ...good, items: [{ label: 'x', href: '/\n/evil.example' }] }, /item link must be a path/],
    [{ ...good, items: [{ label: 'x', href: '/ok\u0000' }] }, /item link must be a path/],
    [{ ...good, link: '/a b' }, /link must be a path/],
    [{ ...good, link: '//portal.invalid/x' }, /link must be a path/],
    [{ ...good, link: '//[' }, /link must be a path/],
    [{ ...good, items: [{ label: 'x', href: '//%' }] }, /item link must be a path/],
    [{ ...good, items: [{ label: 'x', value: { nested: true } }] }, /value is not text or a number/],
    [{ ...good, items: [{ label: 'x', value: Number.NaN }] }, /value is not text or a number/],
  ];
  for (const [input, pattern] of cases) assert.match(validateWidget(input), pattern, JSON.stringify(input));
});

function respond(status, body) {
  return async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => (typeof body === 'function' ? body() : body),
  });
}

test('fetchWidget returns the widget when the app answers correctly', async () => {
  let seenOptions;
  const fetchImpl = async (url, options) => ((seenOptions = options), respond(200, good)());
  assert.deepEqual(await fetchWidget('http://x/api/widget', { fetchImpl }), { ok: true, widget: good });
  assert.equal(seenOptions.cache, 'no-store');
  assert.ok(seenOptions.signal instanceof AbortSignal);
});

test('fetchWidget reports an HTTP error from the app', async () => {
  const result = await fetchWidget('http://x', { fetchImpl: respond(503, {}) });
  assert.deepEqual(result, { ok: false, error: 'The app answered with an error (HTTP 503).' });
});

test('fetchWidget reports a reply that is not JSON', async () => {
  const fetchImpl = respond(200, () => {
    throw new SyntaxError('Unexpected token <');
  });
  assert.deepEqual(await fetchWidget('http://x', { fetchImpl }), { ok: false, error: 'The app sent something that is not JSON.' });
});

test('fetchWidget reports a reply that breaks the widget contract', async () => {
  const result = await fetchWidget('http://x', { fetchImpl: respond(200, { ...good, version: 9 }) });
  assert.equal(result.ok, false);
  assert.match(result.error, /version 9/);
});

test('fetchWidget reports an app that cannot be reached', async () => {
  const fetchImpl = async () => {
    throw new TypeError('fetch failed');
  };
  assert.deepEqual(await fetchWidget('http://x', { fetchImpl }), { ok: false, error: 'The app could not be reached.' });
});

test('fetchWidget gives up on a slow app after the timeout', async () => {
  // Never answers; only the abort signal can end the wait.
  const fetchImpl = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const started = Date.now();
  const result = await fetchWidget('http://x', { timeoutMs: 50, fetchImpl });
  assert.deepEqual(result, { ok: false, error: 'The app took too long to answer.' });
  assert.ok(Date.now() - started < 1000);
});

test('fetchWidget treats a thrown non-error value as unreachable', async () => {
  const fetchImpl = async () => {
    throw undefined;
  };
  assert.deepEqual(await fetchWidget('http://x', { fetchImpl }), { ok: false, error: 'The app could not be reached.' });
});

test('fetchWidget uses the global fetch by default', async () => {
  // Port 1 refuses connections at once.
  const result = await fetchWidget('http://127.0.0.1:1/api/widget');
  assert.deepEqual(result, { ok: false, error: 'The app could not be reached.' });
});

test('fetchWidget never throws, even if checking the widget itself fails', async () => {
  // A getter that throws stands in for any data the checks might trip over.
  const nasty = { ...good };
  Object.defineProperty(nasty, 'items', { get() { throw new Error('boom'); }, enumerable: true });
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => nasty });
  assert.deepEqual(await fetchWidget('http://x', { fetchImpl }), { ok: false, error: 'The app sent a widget the portal could not check.' });
});

test('fetchWidget turns JSON with a broken toString into a tile error, not a crash', async () => {
  const fetchImpl = async () => new Response('{"version":{"toString":1}}', { headers: { 'content-type': 'application/json' } });
  const result = await fetchWidget('http://x', { fetchImpl });
  assert.equal(result.ok, false);
  assert.match(result.error, /version unknown/);
});

test('fetchWidget sends the headers it is given (the user token) and sends none by default', async () => {
  const fetchImpl = vi.fn(async () => Response.json({ version: 1, title: 'T', kind: 'list', items: [] }));
  await fetchWidget('http://billing:3000/billing/api/widget', { fetchImpl, headers: { authorization: 'Bearer t' } });
  expect(fetchImpl.mock.calls[0][1].headers).toEqual({ authorization: 'Bearer t' });
  await fetchWidget('http://billing:3000/billing/api/widget', { fetchImpl });
  expect(fetchImpl.mock.calls[1][1].headers).toEqual({});
});

test('fetchWidget reports an app that refuses the user as an error for that tile only', async () => {
  const result = await fetchWidget('http://x/api/widget', { fetchImpl: async () => Response.json({ error: 'no' }, { status: 403 }) });
  expect(result).toEqual({ ok: false, error: 'The app answered with an error (HTTP 403).' });
});

test('fetchWidget refuses to follow a redirect from the widget endpoint', async () => {
  const fetchImpl = vi.fn(async () => Response.json({}));
  await fetchWidget('http://x/api/widget', { fetchImpl });
  expect(fetchImpl.mock.calls[0][1].redirect).toBe('error');
});

test('a real redirect from a widget endpoint becomes an error for that tile, and the target is never fetched', async () => {
  const { createServer } = await import('node:http');
  let targetHit = false;
  const server = createServer((req, res) => {
    if (req.url === '/target') {
      targetHit = true;
      res.end('{}');
    } else {
      res.writeHead(302, { location: '/target' }).end();
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const result = await fetchWidget(`http://127.0.0.1:${server.address().port}/api/widget`);
    expect(result).toEqual({ ok: false, error: 'The app could not be reached.' });
    expect(targetHit).toBe(false);
  } finally {
    server.close();
  }
});
