import { expect, test, vi } from 'vitest';
import { fetchList } from './api.js';

const answer = (status, body) => vi.fn(async () => (typeof body === 'string' ? new Response(body, { status }) : Response.json(body, { status })));

test('fetchList returns the list the API sent', async () => {
  const fetchImpl = answer(200, [{ a: 1 }]);
  expect(await fetchList('/x/api/items', fetchImpl)).toEqual([{ a: 1 }]);
  expect(fetchImpl).toHaveBeenCalledWith('/x/api/items');
});

test('fetchList passes on the server error message', async () => {
  await expect(fetchList('/x', answer(503, { error: 'Database is down.' }))).rejects.toThrow('Database is down.');
});

test('fetchList explains an error answer that has no message or is not JSON', async () => {
  await expect(fetchList('/x', answer(500, {}))).rejects.toThrow('The server answered with an error (HTTP 500).');
  await expect(fetchList('/x', answer(502, '<html>Bad gateway</html>'))).rejects.toThrow('(HTTP 502)');
});

test('fetchList refuses a successful answer that is not a list', async () => {
  await expect(fetchList('/x', answer(200, { a: 1 }))).rejects.toThrow('does not understand');
  await expect(fetchList('/x', answer(200, 'not json'))).rejects.toThrow('does not understand');
});

test('fetchList explains a network failure in plain words', async () => {
  const fetchImpl = vi.fn(async () => {
    throw new TypeError('Failed to fetch');
  });
  await expect(fetchList('/x', fetchImpl)).rejects.toThrow('Could not reach the server. Check your connection and try again.');
});

test('fetchList ignores an error field that is not text', async () => {
  await expect(fetchList('/x', answer(500, { error: { code: 1 } }))).rejects.toThrow('(HTTP 500)');
});

test('fetchList uses the global fetch by default', async () => {
  vi.stubGlobal('fetch', answer(200, []));
  try {
    expect(await fetchList('/x')).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});
