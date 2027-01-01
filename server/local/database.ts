import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';

export const dataDir = resolve(process.env.WORKBENCH_DATA_DIR || '.runtime');
export const inbox = join(dataDir, 'inbox');
export const databasePath = join(dataDir, 'workbench.sqlite');
let connection: DatabaseSync | undefined;
export function database(): DatabaseSync {
  if (connection) return connection;
  mkdirSync(inbox, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(databasePath);
  chmodSync(databasePath, 0o600);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS migrations(version INTEGER PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS records(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, stable TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)), UNIQUE(kind,stable));
    CREATE INDEX IF NOT EXISTS records_batch ON records(kind,json_extract(payload,'$.批次ID'));
    CREATE INDEX IF NOT EXISTS records_date ON records(kind,json_extract(payload,'$.业务日期'));
    CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS schedule_runs(slot INTEGER PRIMARY KEY,status TEXT NOT NULL,message TEXT NOT NULL);
    INSERT OR IGNORE INTO migrations VALUES(1);`);
  connection = db;
  return db;
}
let tail: Promise<unknown> = Promise.resolve();
export function serialized<T>(operation: () => Promise<T>, write = false): Promise<T> {
  const result = tail.then(async () => {
    const db = database();
    if (write) db.exec('BEGIN IMMEDIATE');
    try { const value = await operation(); if (write) db.exec('COMMIT'); return value; }
    catch (error) { if (write) db.exec('ROLLBACK'); throw error; }
  });
  tail = result.catch(() => undefined);
  return result;
}
