import { afterEach, expect, test, vi } from 'vitest';

// Keep the real seeding helper; only the connection is faked.
vi.mock('../../lib/db.js', async (importOriginal) => ({ ...(await importOriginal()), getDb: vi.fn() }));

const { getDb } = await import('../../lib/db.js');
const ticketsRoute = await import('./tickets/route.js');
const widgetRoute = await import('./widget/route.js');

const rows = [
  { id: 'T-1', title: 'Down', priority: 'urgent', status: 'open' },
  { id: 'T-2', title: 'Slow', priority: 'normal', status: 'open' },
];

function fakeDb(found) {
  return {
    collection: () => ({
      countDocuments: async () => found.length,
      find: () => ({ sort: () => ({ toArray: async () => found }) }),
    }),
  };
}

afterEach(() => vi.restoreAllMocks());

test('GET /support/api/tickets returns the tickets from Mongo', async () => {
  getDb.mockResolvedValue(fakeDb(rows));
  const res = await ticketsRoute.GET();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual(rows);
});

test('GET /support/api/widget returns the widget built from Mongo data', async () => {
  getDb.mockResolvedValue(fakeDb(rows));
  const body = await (await widgetRoute.GET()).json();
  expect(body.kind).toBe('list');
  expect(body.items).toEqual([{ label: 'T-1: Down', href: '/support#T-1' }]);
});

test.each([
  ['tickets', ticketsRoute],
  ['widget', widgetRoute],
])('GET /support/api/%s answers 503 when Mongo is down', async (_name, route) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  getDb.mockRejectedValue(new Error('connection refused'));
  const res = await route.GET();
  expect(res.status).toBe(503);
  expect((await res.json()).error).toMatch(/Could not reach the database/);
});

test('both routes are marked dynamic so they are never cached at build time', () => {
  expect(ticketsRoute.dynamic).toBe('force-dynamic');
  expect(widgetRoute.dynamic).toBe('force-dynamic');
});
