import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';

let _db: DatabaseSync | null = null;
let _currentDbPath: string | null = null;

export function getDb(customPath?: string): DatabaseSync {
  const targetPath = customPath || config.dbPath;
  if (_db && _currentDbPath === targetPath) {
    return _db;
  }
  if (_db) {
    try {
      _db.close();
    } catch {
      // ignore
    }
  }
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }
  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  _db = db;
  _currentDbPath = targetPath;
  return db;
}

export function closeDb(): void {
  if (_db) {
    _db.close();
    _db = null;
    _currentDbPath = null;
  }
}

const txDepth = new WeakMap<DatabaseSync, number>();

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  const depth = txDepth.get(db) || 0;
  if (depth === 0) {
    db.exec('BEGIN IMMEDIATE;');
    txDepth.set(db, 1);
    try {
      const result = fn();
      db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore rollback failure
      }
      throw err;
    } finally {
      txDepth.set(db, 0);
    }
  }

  const sp = `sp_nested_${depth}`;
  db.exec(`SAVEPOINT ${sp};`);
  txDepth.set(db, depth + 1);
  try {
    const result = fn();
    db.exec(`RELEASE SAVEPOINT ${sp};`);
    return result;
  } catch (err) {
    try {
      db.exec(`ROLLBACK TO SAVEPOINT ${sp};`);
      db.exec(`RELEASE SAVEPOINT ${sp};`);
    } catch {
      // ignore rollback failure
    }
    throw err;
  } finally {
    txDepth.set(db, depth);
  }
}
