// MySQL schema migrations. Each runs once, in order, and is recorded in schema_migrations.
//
// The first migration creates the whole schema from schema.mysql.sql (the MySQL translation of the SQLite
// schema and its seven SQLite migrations, which are kept in schema.sqlite-legacy.sql and
// migrations.sqlite-legacy.js for reference and for scripts/migrate-sqlite-to-mysql.js).
//
// Add a new migration by appending { id, up } with a date-based id. MySQL commits DDL immediately, so a
// migration that fails part-way is not rolled back: write each one so it can be re-run safely (check
// information_schema before adding a column or index), and test it on a copy first.
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Splits a .sql file into statements: drops -- comments, then splits on semicolons that end a line. */
export function sqlStatements(text) {
  return text
    .split('\n').filter(l => !/^\s*--/.test(l)).map(l => l.replace(/\s+--\s.*$/, '')).join('\n')
    .split(/;\s*(?:\r?\n|$)/).map(s => s.trim()).filter(Boolean);
}

export async function columnExists(db, table, column) {
  return Boolean(await db.prepare('SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?').get(table, column));
}

export async function tableExists(db, table) {
  return Boolean(await db.prepare('SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?').get(table));
}

const MIGRATIONS = [
  {
    id: '2026-12-10-01-mysql-baseline',
    async up(db) {
      if (await tableExists(db, 'branches')) return; // created by an earlier, interrupted run
      for (const stmt of sqlStatements(readFileSync(path.join(__dirname, 'schema.mysql.sql'), 'utf8'))) await db.exec(stmt);
    },
  },
  {
    // Write order for the audit trail: two events in the same millisecond still sort in the order they happened.
    id: '2026-12-10-02-audit-seq',
    async up(db) {
      if (await columnExists(db, 'audit_events', 'seq')) return;
      await db.exec('ALTER TABLE audit_events ADD COLUMN seq BIGINT NOT NULL AUTO_INCREMENT UNIQUE');
    },
  },
  {
    // The provider's own words when it refuses a call (e.g. Exotel: account not KYC compliant), shown to the agent.
    id: '2026-12-10-03-call-provider-error',
    async up(db) {
      if (await columnExists(db, 'calls', 'provider_error')) return;
      await db.exec('ALTER TABLE calls ADD COLUMN provider_error VARCHAR(300) NULL');
    },
  },
];

export async function runMigrations(db) {
  await db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (id VARCHAR(128) NOT NULL PRIMARY KEY, applied_at VARCHAR(32) NOT NULL)');
  // Two app instances starting together must not both run a migration.
  const [[lock]] = await db.query("SELECT GET_LOCK('myconnect_migrations', 60) AS got");
  if (!lock?.got) throw new Error('Could not get the migration lock within 60 seconds');
  try {
    const done = new Set((await db.prepare('SELECT id FROM schema_migrations').all()).map(r => r.id));
    for (const m of MIGRATIONS) {
      if (done.has(m.id)) continue;
      await m.up(db);
      await db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(m.id, new Date().toISOString());
    }
  } finally {
    await db.query("SELECT RELEASE_LOCK('myconnect_migrations')");
  }
}
