import fs from 'node:fs';
import { MongoClient } from 'mongodb';

// The portal's own database in the shared Mongo server (MONGO_DB, "portal").
// It holds app_access grants that the access policy (access/policy.js) reads.
let clientPromise = null;
let seeded = null;

// Demo grants are written only when DEMO_GRANTS_FILE names a file (the demo
// add-on sets it). The shell never sets it, so it never writes any.
export function grantsFile(env = process.env) {
  return env.DEMO_GRANTS_FILE || null;
}

// One shared connection per server process. A failed connect is forgotten so
// the next request tries again, which covers Mongo starting after the portal.
// The demo grants are written once per process, after the first connect.
export function getDb({
  url = process.env.MONGO_URL ?? 'mongodb://mongo:27017',
  dbName = process.env.MONGO_DB ?? 'portal',
  // timeoutMS bounds every operation, so a stalled query fails instead of hanging.
  createClient = (u) => new MongoClient(u, { serverSelectionTimeoutMS: 3000, timeoutMS: 3000 }),
  seed = seedGrants,
} = {}) {
  if (!clientPromise) {
    clientPromise = createClient(url)
      .connect()
      .catch((err) => {
        clientPromise = null;
        throw err;
      });
  }
  return clientPromise.then(async (client) => {
    const db = client.db(dbName);
    if (!seeded) {
      seeded = seed(db).catch((err) => {
        seeded = null;
        throw err;
      });
    }
    await seeded;
    return db;
  });
}

export function resetDbForTests() {
  clientPromise = null;
  seeded = null;
}

// Writes the demo grants from DEMO_GRANTS_FILE if they are not there yet.
// Safe to run any number of times: a grant that exists (same user and app) is
// left as it is, so changes made in the database are kept.
export async function seedGrants(db, { file = grantsFile(), fsImpl = fs } = {}) {
  if (!file) return 0; // the shell: no demo grants
  let grants;
  try {
    grants = JSON.parse(fsImpl.readFileSync(/*turbopackIgnore: true*/ file, 'utf8'));
  } catch {
    return 0; // no demo grants: nothing to write
  }
  if (!Array.isArray(grants) || grants.length === 0) return 0;
  const access = db.collection('app_access');
  await access.createIndex({ userId: 1, appId: 1 }, { unique: true });
  const docs = grants
    .filter((g) => g && typeof g.userId === 'string' && typeof g.appId === 'string')
    .map((g) => ({ ...g, active: g.active === true, ...(g.expiresAt ? { expiresAt: new Date(g.expiresAt) } : {}) }));
  if (docs.length === 0) return 0;
  try {
    const result = await access.bulkWrite(
      docs.map((doc) => ({
        updateOne: { filter: { userId: doc.userId, appId: doc.appId }, update: { $setOnInsert: doc }, upsert: true },
      })),
      { ordered: false },
    );
    return result.upsertedCount;
  } catch (err) {
    if (err?.code === 11000) return 0; // another request wrote them first
    throw err;
  }
}
