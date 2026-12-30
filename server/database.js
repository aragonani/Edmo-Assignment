import { MongoClient } from 'mongodb';

export const localUri = name => `mongodb://127.0.0.1:27018/${name}?directConnection=true&replicaSet=rs0`;

export function transaction(db, operation) {
  return db.client.withSession(session => session.withTransaction(() => operation(session), {
    readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' },
  }));
}

export async function openDatabase(uri) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    const db = client.db();
    const hello = await db.command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('MongoDB transactions require a replica set.');
    await db.collection('users').createIndex({ email: 1 }, { unique: true });
    await db.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await db.collection('plans').createIndex({ updatedAt: -1, _id: -1 });
    await db.collection('revisions').createIndex({ planId: 1, revision: 1 }, { unique: true });
    await db.collection('audit_events').createIndex({ planId: 1, sequence: 1 }, { unique: true });
    await db.collection('counters').updateOne({ _id: 'plans' }, { $setOnInsert: { value: 0 } }, { upsert: true });
    for (const [id, role] of [[1, 'marketing'], [2, 'advisor']]) {
      await db.collection('users').updateOne({ _id: id }, {
        $setOnInsert: { email: role + '@example.edu', role },
      }, { upsert: true });
    }
    return db;
  } catch (error) {
    await client.close();
    throw error;
  }
}
