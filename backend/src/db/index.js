// MY CONNECT relational database (SQLite via better-sqlite3, synchronous and transactional).
import { createRequire } from 'module';
import { existsSync, mkdirSync, readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import { runMigrations } from './migrations.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
let db = null;

export function dbPath() {
  return process.env.DATABASE_PATH || path.join(__dirname, '../../data/voiceiq.db');
}

export function openDb() {
  if (db) return db;
  const file = dbPath();
  const dir = path.dirname(file);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const Database = require('better-sqlite3');
  db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  runMigrations(db);
  return db;
}

export function getDb() {
  return db || openDb();
}

/** Run fn inside one SQLite transaction; rolls back if it throws. */
export function tx(fn) {
  return getDb().transaction(fn)();
}

export const newId = () => randomUUID();
export const nowIso = () => new Date().toISOString();

export function closeDb() {
  if (db) { db.close(); db = null; }
}
