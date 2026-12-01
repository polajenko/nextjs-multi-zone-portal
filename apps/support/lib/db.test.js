import assert from 'node:assert/strict';
import { afterEach, test } from 'vitest';
import { getDb, resetDbForTests, seedIfEmpty } from './db.js';

afterEach(() => resetDbForTests());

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

test('getDb connects once and reuses the connection', async () => {
  const { client, calls } = fakeClient();
  const urls = [];
  const createClient = (u) => (urls.push(u), client);
  const a = await getDb({ url: 'mongodb://x:1', dbName: 'demo', createClient });
  const b = await getDb({ url: 'mongodb://x:1', dbName: 'demo', createClient });
  assert.deepEqual(a, { name: 'demo' });
  assert.deepEqual(b, { name: 'demo' });
  assert.equal(calls.connect, 1);
  assert.deepEqual(urls, ['mongodb://x:1']);
});

test('getDb forgets a failed connection so the next call retries', async () => {
  const bad = fakeClient({ fail: true });
  await assert.rejects(getDb({ createClient: () => bad.client }), /connection refused/);
  const good = fakeClient();
  const db = await getDb({ dbName: 'demo', createClient: () => good.client });
  assert.deepEqual(db, { name: 'demo' });
  assert.equal(good.calls.connect, 1);
});

test('getDb falls back to the MONGO_URL and MONGO_DB environment values', async () => {
  const { client, calls } = fakeClient();
  const urls = [];
  process.env.MONGO_URL = 'mongodb://from-env:27017';
  process.env.MONGO_DB = 'envdb';
  try {
    await getDb({ createClient: (u) => (urls.push(u), client) });
  } finally {
    delete process.env.MONGO_URL;
    delete process.env.MONGO_DB;
  }
  assert.deepEqual(urls, ['mongodb://from-env:27017']);
  assert.deepEqual(calls.dbNames, ['envdb']);
});

test('getDb builds a real MongoClient when none is injected', async () => {
  // Port 1 refuses connections at once, so this proves the default factory runs and the error surfaces.
  await assert.rejects(getDb({ url: 'mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=200' }));
});

function fakeCollection(count) {
  const writes = [];
  return {
    writes,
    async countDocuments() {
      return count;
    },
    async bulkWrite(ops) {
      writes.push(ops);
      return { upsertedCount: ops.length };
    },
  };
}

test('seedIfEmpty upserts every document keyed on the given field', async () => {
  const col = fakeCollection(0);
  const inserted = await seedIfEmpty(col, [{ id: 'a', v: 1 }, { id: 'b', v: 2 }], 'id');
  assert.equal(inserted, 2);
  assert.deepEqual(col.writes[0][0], {
    updateOne: { filter: { id: 'a' }, update: { $setOnInsert: { id: 'a', v: 1 } }, upsert: true },
  });
});

test('seedIfEmpty leaves a collection that already has data alone', async () => {
  const col = fakeCollection(3);
  assert.equal(await seedIfEmpty(col, [{ id: 'a' }], 'id'), 0);
  assert.equal(col.writes.length, 0);
});
