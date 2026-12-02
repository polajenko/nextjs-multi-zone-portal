import { afterEach, expect, test, vi } from 'vitest';
import { CACHE_MAX, CACHE_TTL_MS, TIME_LIMIT_MS, accessFor, resetAccessForTests } from './access.js';

afterEach(() => resetAccessForTests());

const billing = { id: 'billing', roles: ['billing'] };
const hr = { id: 'hr', roles: ['hr'] };
const apps = [billing, hr];
const bob = { sub: 'bob', name: 'Bob', roles: ['billing'] };
const db = async () => ({ fake: true });
const log = vi.fn();

test('returns the apps the hook allows, with the database passed in', async () => {
  const policy = vi.fn(async (user, list, { db: d }) => {
    expect(d).toEqual({ fake: true });
    return list.filter((a) => a.id === 'billing');
  });
  expect(await accessFor(bob, apps, { policy, db, log })).toEqual({ ok: true, apps: [billing] });
  expect(policy.mock.calls[0][0]).toBe(bob);
});

test('apps the hook invents, or entries that are not apps, are ignored', async () => {
  const policy = async () => [{ id: 'made-up' }, null, 'hr', { id: 'billing', origin: 'http://evil' }];
  expect(await accessFor(bob, apps, { policy, db, log })).toEqual({ ok: true, apps: [billing] });
});

test('an empty answer means no apps', async () => {
  expect(await accessFor(bob, apps, { policy: async () => [], db, log })).toEqual({ ok: true, apps: [] });
});

test('fails closed when the hook throws, returns a non-list, or the database is down', async () => {
  const cases = [
    { policy: async () => { throw new Error('boom'); }, db },
    { policy: () => { throw new Error('sync boom'); }, db },
    { policy: async () => ({ billing: true }), db },
    { policy: async () => undefined, db },
    { policy: async () => apps, db: async () => { throw new Error('mongo down'); } },
    { policy: async () => { throw 'not an error'; }, db },
  ];
  for (const deps of cases) {
    resetAccessForTests();
    const errors = vi.fn();
    expect(await accessFor(bob, apps, { ...deps, log: errors })).toEqual({ ok: false });
    expect(errors.mock.calls[0][0]).toBe('Access check failed, refusing access:');
  }
});

test('an answer is reused for about a minute, then checked again', async () => {
  const policy = vi.fn(async (u, list) => list);
  await accessFor(bob, apps, { policy, db, log, now: 0 });
  await accessFor(bob, apps, { policy, db, log, now: CACHE_TTL_MS - 1 });
  expect(policy).toHaveBeenCalledTimes(1);
  await accessFor(bob, apps, { policy, db, log, now: CACHE_TTL_MS });
  expect(policy).toHaveBeenCalledTimes(2);
  expect(CACHE_TTL_MS).toBe(60_000);
});

test('requests arriving together share one check', async () => {
  let release;
  const policy = vi.fn(() => new Promise((r) => (release = () => r(apps))));
  const a = accessFor(bob, apps, { policy, db, log, now: 0 });
  const b = accessFor(bob, apps, { policy, db, log, now: 1 });
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  release();
  expect(await a).toEqual(await b);
  expect(policy).toHaveBeenCalledTimes(1);
});

test('a failure is not remembered: the next request checks again', async () => {
  const policy = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(apps);
  expect(await accessFor(bob, apps, { policy, db, log, now: 0 })).toEqual({ ok: false });
  expect(await accessFor(bob, apps, { policy, db, log, now: 1 })).toEqual({ ok: true, apps });
});

test('a different user, other roles or a changed registry get their own answer', async () => {
  const policy = vi.fn(async (u, list) => list);
  await accessFor(bob, apps, { policy, db, log, now: 0 });
  await accessFor({ ...bob, sub: 'bobby' }, apps, { policy, db, log, now: 0 });
  await accessFor({ ...bob, roles: ['admin'] }, apps, { policy, db, log, now: 0 });
  await accessFor(bob, [billing, { ...hr, roles: ['hr', 'billing'] }], { policy, db, log, now: 0 });
  await accessFor(bob, [billing], { policy, db, log, now: 0 });
  await accessFor(bob, [billing, { id: 'hr' }], { policy, db, log, now: 0 });
  expect(policy).toHaveBeenCalledTimes(6);
});

test('the cache never holds more than its limit; the oldest answer goes first', async () => {
  const policy = vi.fn(async (u, list) => list);
  for (let i = 0; i <= CACHE_MAX; i++) await accessFor({ sub: `u${i}`, roles: [] }, apps, { policy, db, log, now: 0 });
  expect(policy).toHaveBeenCalledTimes(CACHE_MAX + 1);
  await accessFor({ sub: `u${CACHE_MAX}`, roles: [] }, apps, { policy, db, log, now: 0 }); // newest: still cached
  expect(policy).toHaveBeenCalledTimes(CACHE_MAX + 1);
  await accessFor({ sub: 'u0', roles: [] }, apps, { policy, db, log, now: 0 }); // oldest: was dropped
  expect(policy).toHaveBeenCalledTimes(CACHE_MAX + 2);
});

test('the default hook and database are used when none are given', async () => {
  // The real database is not running in tests, so the default path fails closed.
  vi.stubEnv('MONGO_URL', 'mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=200');
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    expect(await accessFor(bob, apps)).toEqual({ ok: false });
    expect(errors).toHaveBeenCalled();
  } finally {
    errors.mockRestore();
    vi.unstubAllEnvs();
  }
});

test('a check that never answers fails closed after the time limit, and is not remembered', async () => {
  const errors = vi.fn();
  const never = vi.fn(() => new Promise(() => {}));
  const started = Date.now();
  expect(await accessFor(bob, apps, { policy: never, db, log: errors, now: 0, timeoutMs: 30 })).toEqual({ ok: false });
  expect(Date.now() - started).toBeLessThan(1000);
  expect(errors).toHaveBeenCalledWith('Access check took longer than 30 ms, refusing access.');
  // The next request checks again instead of waiting on the stuck one.
  const policy = vi.fn(async (u, list) => list);
  expect(await accessFor(bob, apps, { policy, db, log, now: 1, timeoutMs: 30 })).toEqual({ ok: true, apps });
  expect(policy).toHaveBeenCalledTimes(1);
  expect(TIME_LIMIT_MS).toBe(3000);
});

test('requests waiting on a stuck check are all released at the time limit', async () => {
  const never = () => new Promise(() => {});
  const a = accessFor(bob, apps, { policy: never, db, log, now: 0, timeoutMs: 30 });
  const b = accessFor(bob, apps, { policy: never, db, log, now: 1, timeoutMs: 30 });
  expect(await Promise.all([a, b])).toEqual([{ ok: false }, { ok: false }]);
});

test('a database that never connects also fails closed at the time limit', async () => {
  const stuckDb = () => new Promise(() => {});
  expect(await accessFor(bob, apps, { policy: async (u, list) => list, db: stuckDb, log, timeoutMs: 30 })).toEqual({ ok: false });
});

test('no apps (the empty shell) means no apps, without asking the hook or the database', async () => {
  const policy = vi.fn();
  const noDb = vi.fn();
  expect(await accessFor(bob, [], { policy, db: noDb, log })).toEqual({ ok: true, apps: [] });
  expect(policy).not.toHaveBeenCalled();
  expect(noDb).not.toHaveBeenCalled();
});
