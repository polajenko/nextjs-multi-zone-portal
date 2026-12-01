import { afterEach, expect, test, vi } from 'vitest';

// Keep the real seeding helper; only the connection is faked.
vi.mock('../../lib/db.js', async (importOriginal) => ({ ...(await importOriginal()), getDb: vi.fn() }));

const { getDb } = await import('../../lib/db.js');
const employeesRoute = await import('./employees/route.js');
const widgetRoute = await import('./widget/route.js');
const adminRoute = await import('./admin/route.js');

const rows = [
  { email: 'a@x.com', name: 'Ada', team: 'Eng', status: 'active' },
  { email: 'b@x.com', name: 'Bob', team: 'Ops', status: 'on-leave' },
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

test('GET /hr/api/employees returns the employees from Mongo', async () => {
  getDb.mockResolvedValue(fakeDb(rows));
  const res = await employeesRoute.GET();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual(rows);
});

test('GET /hr/api/widget returns the widget built from Mongo data', async () => {
  getDb.mockResolvedValue(fakeDb(rows));
  const body = await (await widgetRoute.GET()).json();
  expect(body.kind).toBe('metric-list');
  expect(body.items.map((i) => i.value)).toEqual([1, 1, 0]);
});

test('GET /hr/api/admin counts employees per team', async () => {
  getDb.mockResolvedValue(fakeDb([...rows, { email: 'c@x.com', name: 'Cy', team: 'Eng', status: 'active' }]));
  expect(await (await adminRoute.GET()).json()).toEqual({ byTeam: { Eng: 2, Ops: 1 } });
});

test.each([
  ['employees', employeesRoute],
  ['widget', widgetRoute],
  ['admin', adminRoute],
])('GET /hr/api/%s answers 503 when Mongo is down', async (_name, route) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  getDb.mockRejectedValue(new Error('connection refused'));
  const res = await route.GET();
  expect(res.status).toBe(503);
  expect((await res.json()).error).toMatch(/Could not reach the database/);
});

test('both routes are marked dynamic so they are never cached at build time', () => {
  expect(employeesRoute.dynamic).toBe('force-dynamic');
  expect(widgetRoute.dynamic).toBe('force-dynamic');
  expect(adminRoute.dynamic).toBe('force-dynamic');
});
