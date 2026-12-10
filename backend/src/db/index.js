// MY CONNECT relational database: MySQL 8 through a connection pool (mysql2).
//
// The data layer keeps the shape the repositories were written against:
//   const db = getDb();
//   const row  = await db.prepare(sql).get(...params);    // first row or undefined
//   const rows = await db.prepare(sql).all(...params);    // array
//   const res  = await db.prepare(sql).run(...params);    // { changes, lastInsertRowid }
//   await tx(async () => { ...several statements... });   // one transaction, rolled back if it throws
//
// Transactions follow the code, not the variable: inside tx(), every query made through getDb() (or a db
// object fetched before the transaction started) runs on the transaction's own connection. This is done
// with AsyncLocalStorage, so repository functions do not need a connection passed around. Work started
// inside a transaction that outlives it (for example a notification sent after commit) falls back to the
// pool instead of using a released connection.
//
// Row locks: code that must not interleave with another request (one call per agent, the disposition
// gate) uses `SELECT ... FOR UPDATE` inside tx(); see telephony/callService.js.
import mysql from 'mysql2/promise';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'crypto';
import { runMigrations } from './migrations.js';

const als = new AsyncLocalStorage();
let pool = null;
let ready = null;
let dbName = null;

/** The connection string. Tests point MYSQL_URL at their own throwaway database. */
export function mysqlUrl() {
  const url = process.env.MYSQL_URL || process.env.DATABASE_URL;
  if (!url) throw new Error('MYSQL_URL is not set. Point it at a MySQL 8 database, e.g. mysql://user:pass@127.0.0.1:3306/myconnect');
  return url;
}

function parse(url) {
  const u = new URL(url);
  if (!/^mysql2?:$/.test(u.protocol)) throw new Error('MYSQL_URL must start with mysql://');
  const database = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!/^[A-Za-z0-9_]{1,64}$/.test(database)) throw new Error('MYSQL_URL must name a database (letters, digits and _ only)');
  const ssl = u.searchParams.get('ssl');
  return {
    host: u.hostname, port: Number(u.port || 3306), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password),
    database, ssl: ssl === 'true' || ssl === 'required' ? { rejectUnauthorized: u.searchParams.get('ssl-verify') !== 'false' } : undefined,
    // MySQL 8's default login (caching_sha2_password) needs TLS or the server's RSA key. Fetching that key is only
    // safe when nobody can sit on the network path, so it is allowed for this machine only; remote servers use TLS.
    allowPublicKeyRetrieval: ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(u.hostname),
  };
}

const SESSION_SQL = [
  // ISO timestamps are written by the application in UTC; keep the server's own clock functions in UTC too.
  "SET time_zone = '+00:00'",
  // Strict mode (bad values are errors, never silently truncated). ONLY_FULL_GROUP_BY is left out because
  // several reports select a label next to its grouped id, which is functionally dependent.
  "SET SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'",
];

async function init() {
  const cfg = parse(mysqlUrl());
  dbName = cfg.database;
  if (process.env.MYSQL_CREATE_DATABASE === 'true') {
    // Tests and first runs: create the database if the account may (it never drops anything here).
    const admin = await mysql.createConnection({ ...cfg, database: undefined });
    try { await admin.query(`CREATE DATABASE IF NOT EXISTS \`${cfg.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`); }
    finally { await admin.end(); }
  }
  pool = mysql.createPool({
    ...cfg,
    connectionLimit: Number(process.env.MYSQL_POOL_SIZE || 10),
    waitForConnections: true,
    charset: 'utf8mb4_0900_ai_ci',
    decimalNumbers: true, // SUM()/AVG() come back as numbers, not strings
    dateStrings: true,
    timezone: 'Z', // a Date passed as a parameter is written in UTC, like every stored timestamp
    supportBigNumbers: true,
    bigNumberStrings: false,
    enableKeepAlive: true,
  });
  pool.on('connection', conn => { for (const s of SESSION_SQL) conn.query(s); });
  // Migrations run on one connection: the advisory lock in runMigrations belongs to a connection.
  const conn = await pool.getConnection();
  try { await runMigrations(makeExecutor((sql, params) => conn.query(sql, params))); }
  finally { conn.release(); }
}

let closed = false;

/** Opens the pool and brings the schema up to date. Safe to call more than once. */
export function openDb() {
  closed = false;
  if (!ready) ready = init().catch(e => { ready = null; pool = null; throw e; });
  return ready;
}

const flat = params => (params.length === 1 && Array.isArray(params[0]) ? params[0] : params).map(v => (v === undefined ? null : v));

/**
 * SQLite's INSERT OR IGNORE, done narrowly: a duplicate key is not an error (changes = 0), anything else still is.
 * MySQL's own INSERT IGNORE is not used because it also turns foreign-key and CHECK failures into warnings.
 * @param {Promise<RunResult>} insert
 * @returns {Promise<RunResult>}
 */
export function ignoreDuplicate(insert) {
  return insert.catch(e => { if (e && e.code === 'ER_DUP_ENTRY') return { changes: 0, lastInsertRowid: 0 }; throw e; });
}

function translateError(e) {
  // Same codes the rest of the code already understands from SQLite, so callers need no dialect knowledge.
  if (e && e.code === 'ER_DUP_ENTRY') e.sqliteCode = 'SQLITE_CONSTRAINT_UNIQUE';
  if (e && (e.code === 'ER_NO_REFERENCED_ROW_2' || e.code === 'ER_ROW_IS_REFERENCED_2')) e.sqliteCode = 'SQLITE_CONSTRAINT_FOREIGNKEY';
  if (e && e.code === 'ER_CHECK_CONSTRAINT_VIOLATED') e.sqliteCode = 'SQLITE_CONSTRAINT_CHECK';
  return e;
}

function makeExecutor(run) {
  const q = async (sql, params) => {
    try { return await run(sql, flat(params)); } catch (e) { throw translateError(e); }
  };
  return {
    prepare(sql) {
      return {
        get: async (...p) => { const [rows] = await q(sql, p); return Array.isArray(rows) ? rows[0] : undefined; },
        all: async (...p) => { const [rows] = await q(sql, p); return Array.isArray(rows) ? rows : []; },
        // mysql2 connects with CLIENT_FOUND_ROWS, so for an UPDATE affectedRows counts rows matched, as SQLite's
        // `changes` did: a guarded "UPDATE ... WHERE status = 'ringing'" reports 1 even if a value was already set.
        run: async (...p) => { const [r] = await q(sql, p); return { changes: r.affectedRows ?? 0, lastInsertRowid: r.insertId ?? 0 }; },
      };
    },
    /** One statement without parameters (DDL). */
    exec: async sql => { await q(sql, []); },
    query: (sql, ...p) => q(sql, p),
  };
}

const poolExecutor = makeExecutor(async (sql, params) => { await openDbForQuery(); return pool.query(sql, params); });
// Waits for migrations on first use. After closeDb() a stray late query (a socket disconnect handler, a timer)
// fails instead of quietly opening a new pool that would keep the process alive.
async function openDbForQuery() {
  if (closed) throw new Error('The database connection is closed');
  if (!ready) openDb();
  await ready;
}

/**
 * @typedef {{ changes: number, lastInsertRowid: number }} RunResult
 * @typedef {{ get: (...params: any[]) => Promise<any>, all: (...params: any[]) => Promise<any[]>, run: (...params: any[]) => Promise<RunResult> }} Statement
 * @typedef {{ prepare: (sql: string) => Statement, exec: (sql: string) => Promise<void>, query: (sql: string, ...params: any[]) => Promise<any> }} Db
 */

/**
 * The executor for the current context: the open transaction's connection, or the pool.
 * @returns {Db}
 */
const current = () => { const t = /** @type {any} */ (als.getStore()); return t && t.open ? t.executor : poolExecutor; };

/** @type {Db} */
const dynamic = {
  prepare: sql => ({
    get: (...p) => current().prepare(sql).get(...p),
    all: (...p) => current().prepare(sql).all(...p),
    run: (...p) => current().prepare(sql).run(...p),
  }),
  exec: sql => current().exec(sql),
  query: (sql, ...p) => current().query(sql, ...p),
};

/** @returns {Db} */
export function getDb() { return dynamic; }

/**
 * Runs fn inside one transaction and returns its result; rolls back if it throws. A tx() inside a tx()
 * joins the outer one (as better-sqlite3 nesting did with savepoints, minus the partial rollback).
 */
export async function tx(fn) {
  const outer = als.getStore();
  if (outer && outer.open) return fn();
  await openDbForQuery();
  const conn = await pool.getConnection();
  const state = { open: true, executor: makeExecutor((sql, params) => conn.query(sql, params)) };
  try {
    await conn.beginTransaction();
    const result = await als.run(state, fn);
    await conn.commit();
    return result;
  } catch (e) {
    try { await conn.rollback(); } catch { /* connection already broken */ }
    throw e;
  } finally {
    state.open = false;
    conn.release();
  }
}

/** True while running inside tx(). */
export const inTransaction = () => Boolean(als.getStore()?.open);

export const newId = () => randomUUID();
export const nowIso = () => new Date().toISOString();
export const databaseName = () => dbName;

export async function closeDb() {
  closed = true;
  const p = pool;
  pool = null; ready = null;
  if (p) await p.end();
}

/** Tests only: drop this process's throwaway database. Refuses any database not named myconnect_test_*. */
export async function dropTestDatabase() {
  const cfg = parse(mysqlUrl());
  if (!/^myconnect_test_/.test(cfg.database)) throw new Error('dropTestDatabase only drops myconnect_test_* databases');
  await closeDb();
  const admin = await mysql.createConnection({ ...cfg, database: undefined });
  try { await admin.query(`DROP DATABASE IF EXISTS \`${cfg.database}\``); } finally { await admin.end(); }
}
