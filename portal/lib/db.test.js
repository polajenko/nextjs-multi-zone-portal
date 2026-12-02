import { afterEach, expect, test, vi } from 'vitest';
import { getDb, grantsFile, resetDbForTests, seedGrants } from './db.js';

afterEach(() => {
  resetDbForTests();
  vi.unstubAllEnvs();
});

function fakeClient({ fail = false } = {}) {
  const calls = { connect: 0, dbNames: [] };
  const client = {
    async connect() {
      calls.connect += 1;
      if (fail) throw new Error('connection refused');
      return client;
    },
    db(name) {
      calls.dbNames.push(name);
      return { name };
    },
  };
  return { client, calls };
}

test('getDb connects once, seeds once, and reuses both', async () => {
  const { client, calls } = fakeClient();
  const seed = vi.fn(async () => 2);
  const a = await getDb({ dbName: 'portal', createClient: () => client, seed });
  const b = await getDb({ dbName: 'portal', createClient: () => client, seed });
  expect(a).toEqual({ name: 'portal' });
  expect(b).toEqual({ name: 'portal' });
  expect(calls.connect).toBe(1);
  expect(seed).toHaveBeenCalledTimes(1);
});

test('getDb forgets a failed connection so the next call retries', async () => {
  const bad = fakeClient({ fail: true });
  await expect(getDb({ createClient: () => bad.client, seed: async () => 0 })).rejects.toThrow('connection refused');
  const good = fakeClient();
  await expect(getDb({ createClient: () => good.client, seed: async () => 0 })).resolves.toBeTruthy();
});

test('getDb forgets a failed seed so the next call retries it', async () => {
  const { client } = fakeClient();
  const seed = vi.fn().mockRejectedValueOnce(new Error('seed failed')).mockResolvedValueOnce(0);
  await expect(getDb({ createClient: () => client, seed })).rejects.toThrow('seed failed');
  await expect(getDb({ createClient: () => client, seed })).resolves.toBeTruthy();
  expect(seed).toHaveBeenCalledTimes(2);
});

test('getDb uses MONGO_URL and MONGO_DB, defaulting to the "portal" database', async () => {
  const { client, calls } = fakeClient();
  const urls = [];
  vi.stubEnv('MONGO_URL', 'mongodb://from-env:27017');
  vi.stubEnv('MONGO_DB', 'envdb');
  await getDb({ createClient: (u) => (urls.push(u), client), seed: async () => 0 });
  expect(urls).toEqual(['mongodb://from-env:27017']);
  expect(calls.dbNames).toEqual(['envdb']);
  resetDbForTests();
  vi.unstubAllEnvs();
  delete process.env.MONGO_DB;
  await getDb({ createClient: () => client, seed: async () => 0 });
  expect(calls.dbNames.at(-1)).toBe('portal');
});

test('getDb builds a real MongoClient when none is injected', async () => {
  // Port 1 refuses connections at once, so the default factory runs and the error surfaces.
  await expect(getDb({ url: 'mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=200' })).rejects.toThrow();
});

test('there is no grants file unless DEMO_GRANTS_FILE names one', () => {
  expect(grantsFile({})).toBeNull();
  expect(grantsFile({ DEMO_GRANTS_FILE: '' })).toBeNull();
  expect(grantsFile({ DEMO_GRANTS_FILE: '/g.json' })).toBe('/g.json');
});

test('seedGrants writes nothing and reads no file when there is no grants file (the shell)', async () => {
  const { db, calls } = fakeDb();
  const readFileSync = vi.fn();
  expect(await seedGrants(db, { file: null, fsImpl: { readFileSync } })).toBe(0);
  expect(readFileSync).not.toHaveBeenCalled();
  expect(calls.index).toEqual([]);
  vi.stubEnv('DEMO_GRANTS_FILE', '');
  expect(await seedGrants(db, { fsImpl: { readFileSync } })).toBe(0);
  expect(readFileSync).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
});

function fakeDb({ bulkError } = {}) {
  const calls = { index: [], ops: null };
  const collection = {
    async createIndex(spec, opts) {
      calls.index.push([spec, opts]);
    },
    async bulkWrite(ops) {
      calls.ops = ops;
      if (bulkError) throw bulkError;
      return { upsertedCount: ops.length };
    },
  };
  return { db: { collection: (name) => (calls.name = name, collection) }, calls };
}
const fsWith = (text) => ({ readFileSync: () => text });

test('seedGrants writes each grant only if that user and app have none yet', async () => {
  const { db, calls } = fakeDb();
  const grants = [
    { userId: 'dave', appId: 'support', active: true },
    { userId: 'carol', appId: 'billing', active: true, expiresAt: '2026-01-01T00:00:00Z' },
    { userId: 'bob', appId: 'support', active: 'yes' },
    { userId: 'x' },
    null,
  ];
  expect(await seedGrants(db, { file: '/g.json', fsImpl: fsWith(JSON.stringify(grants)) })).toBe(3);
  expect(calls.name).toBe('app_access');
  expect(calls.index).toEqual([[{ userId: 1, appId: 1 }, { unique: true }]]);
  expect(calls.ops[0]).toEqual({
    updateOne: { filter: { userId: 'dave', appId: 'support' }, update: { $setOnInsert: grants[0] }, upsert: true },
  });
  expect(calls.ops[1].updateOne.update.$setOnInsert.expiresAt).toEqual(new Date('2026-01-01T00:00:00Z'));
  // Only a literal true counts as active.
  expect(calls.ops[2].updateOne.update.$setOnInsert.active).toBe(false);
});

test('seedGrants writes nothing for a missing, empty, bad or useless file', async () => {
  for (const fsImpl of [fsWith('{'), fsWith('[]'), fsWith('{}'), fsWith('[{"userId":1}]'), { readFileSync: () => { throw new Error('ENOENT'); } }]) {
    const { db, calls } = fakeDb();
    expect(await seedGrants(db, { file: '/g.json', fsImpl })).toBe(0);
    expect(calls.ops).toBeNull();
  }
});

test('seedGrants treats a duplicate-key race as already seeded, and passes other errors on', async () => {
  const one = JSON.stringify([{ userId: 'a', appId: 'b', active: true }]);
  expect(await seedGrants(fakeDb({ bulkError: Object.assign(new Error('dup'), { code: 11000 }) }).db, { file: '/g.json', fsImpl: fsWith(one) })).toBe(0);
  await expect(seedGrants(fakeDb({ bulkError: new Error('down') }).db, { file: '/g.json', fsImpl: fsWith(one) })).rejects.toThrow('down');
});
