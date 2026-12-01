import { afterEach, expect, test, vi } from 'vitest';

// Keep the real seeding helper; only the connection is faked.
vi.mock('../../lib/db.js', async (importOriginal) => ({ ...(await importOriginal()), getDb: vi.fn() }));

const { getDb } = await import('../../lib/db.js');
const invoicesRoute = await import('./invoices/route.js');
const widgetRoute = await import('./widget/route.js');

const rows = [
  { number: 'INV-1', customer: 'A', amount: 100, status: 'unpaid' },
  { number: 'INV-2', customer: 'B', amount: 50, status: 'paid' },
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

test('GET /billing/api/invoices returns the invoices from Mongo', async () => {
  getDb.mockResolvedValue(fakeDb(rows));
  const res = await invoicesRoute.GET();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual(rows);
});

test('GET /billing/api/widget returns the widget built from Mongo data', async () => {
  getDb.mockResolvedValue(fakeDb(rows));
  const body = await (await widgetRoute.GET()).json();
  expect(body.kind).toBe('metric-list');
  expect(body.items[0]).toEqual({ label: 'Unpaid invoices', value: 1, href: '/billing?status=unpaid' });
});

test.each([
  ['invoices', invoicesRoute],
  ['widget', widgetRoute],
])('GET /billing/api/%s answers 503 when Mongo is down', async (_name, route) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  getDb.mockRejectedValue(new Error('connection refused'));
  const res = await route.GET();
  expect(res.status).toBe(503);
  expect((await res.json()).error).toMatch(/Could not reach the database/);
});

test('both routes are marked dynamic so they are never cached at build time', () => {
  expect(invoicesRoute.dynamic).toBe('force-dynamic');
  expect(widgetRoute.dynamic).toBe('force-dynamic');
});
