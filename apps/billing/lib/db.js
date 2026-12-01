import { MongoClient } from 'mongodb';

let clientPromise = null;

// One shared connection per server process. A failed connect is forgotten so the
// next request tries again, which covers Mongo starting after this container.
export function getDb({
  url = process.env.MONGO_URL ?? 'mongodb://mongo:27017',
  dbName = process.env.MONGO_DB ?? 'billing',
  createClient = (u) => new MongoClient(u, { serverSelectionTimeoutMS: 3000 }),
} = {}) {
  if (!clientPromise) {
    clientPromise = createClient(url)
      .connect()
      .catch((err) => {
        clientPromise = null;
        throw err;
      });
  }
  return clientPromise.then((client) => client.db(dbName));
}

export function resetDbForTests() {
  clientPromise = null;
}

// Inserts the sample documents the first time. A unique index on `key` makes two
// first requests arriving together safe: neither can insert a second copy.
export async function seedIfEmpty(collection, docs, key) {
  const existing = await collection.countDocuments({}, { limit: 1 });
  if (existing > 0) return 0;
  await collection.createIndex({ [key]: 1 }, { unique: true });
  try {
    const result = await collection.bulkWrite(
      docs.map((doc) => ({
        updateOne: { filter: { [key]: doc[key] }, update: { $setOnInsert: doc }, upsert: true },
      })),
      { ordered: false },
    );
    return result.upsertedCount;
  } catch (err) {
    if (err?.code === 11000) return 0; // another request seeded these documents first
    throw err;
  }
}
