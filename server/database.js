import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function transaction(db, operation) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = operation();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
    const folder = new URL('./migrations/', import.meta.url);
    const files = readdirSync(folder).filter(name => name.endsWith('.sql')).sort();
    transaction(db, () => {
      const version = db.prepare('PRAGMA user_version').get().user_version;
      if (version > files.length) throw new Error('Database requires a newer application build.');
      files.forEach((name, i) => {
        if (Number(name.split('_')[0]) !== i + 1) throw new Error('Invalid migration order.');
        if (i < version) return;
        db.exec(readFileSync(new URL(name, folder), 'utf8'));
        db.exec(`PRAGMA user_version = ${i + 1}`);
      });
    });
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
