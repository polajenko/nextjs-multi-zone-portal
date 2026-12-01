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

// Inserts the sample documents the first time. Upserts keyed on `key` make two
// requests seeding at once harmless: neither creates duplicates.
export async function seedIfEmpty(collection, docs, key) {
  const existing = await collection.countDocuments({}, { limit: 1 });
  if (existing > 0) return 0;
  const result = await collection.bulkWrite(
    docs.map((doc) => ({
      updateOne: { filter: { [key]: doc[key] }, update: { $setOnInsert: doc }, upsert: true },
    })),
  );
  return result.upsertedCount;
}
