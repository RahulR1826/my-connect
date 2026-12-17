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
  {
    // Departments (problem statement: "branches, departments, employees"). branch_id NULL = organisation-wide,
    // set by the Super Admin; otherwise the department belongs to one branch. A person may belong to one department.
    id: '2026-12-17-01-departments',
    async up(db) {
      await db.exec(`CREATE TABLE IF NOT EXISTS departments (
        id          VARCHAR(64)  NOT NULL PRIMARY KEY,
        branch_id   VARCHAR(64)  NULL,
        name        VARCHAR(255) NOT NULL,
        description VARCHAR(300) NULL,
        status      VARCHAR(16)  NOT NULL DEFAULT 'active',
        created_by  VARCHAR(64)  NULL,
        created_at  VARCHAR(32)  NOT NULL DEFAULT (CONCAT(LEFT(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z')),
        KEY idx_departments_branch (branch_id, status),
        CONSTRAINT ck_departments_status CHECK (status IN ('active','inactive'))
      )`);
      if (!(await columnExists(db, 'users', 'department_id'))) await db.exec('ALTER TABLE users ADD COLUMN department_id VARCHAR(64) NULL');
      const idx = await db.prepare("SELECT 1 FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'users' AND index_name = 'idx_users_department'").get();
      if (!idx) await db.exec('ALTER TABLE users ADD INDEX idx_users_department (department_id)');
    },
  },
  {
    // Notification inbox: what each person is told (follow-up due, leads assigned, missed call), kept until read.
    // dedupe_key stops a sweep from telling someone the same thing twice.
    id: '2026-12-17-02-notifications',
    async up(db) {
      await db.exec(`CREATE TABLE IF NOT EXISTS notifications (
        id          VARCHAR(64)  NOT NULL PRIMARY KEY,
        user_id     VARCHAR(64)  NOT NULL,
        kind        VARCHAR(32)  NOT NULL,
        title       VARCHAR(120) NOT NULL,
        body        VARCHAR(300) NULL,
        link        VARCHAR(200) NULL,
        dedupe_key  VARCHAR(160) NULL,
        read_at     VARCHAR(32)  NULL,
        created_at  VARCHAR(32)  NOT NULL,
        UNIQUE KEY uq_notifications_dedupe (dedupe_key),
        KEY idx_notifications_user (user_id, created_at),
        KEY idx_notifications_unread (user_id, read_at),
        KEY idx_notifications_created (created_at)
      )`);
    },
  },
  {
    // Customer memory: one running brief per lead (what they want, problems told, what we promised), built from
    // call summaries and notes so the next person, or ARIA, never asks the customer to repeat themselves.
    // ai_brief_sources lists the calls already folded in ("<callId>:s" with a summary, ":n" without one).
    // Leave: while leave_until is in the future the person gets no calls; their customers go to their team leader.
    id: '2026-12-17-03-customer-memory',
    async up(db) {
      const add = async (table, column, def) => { if (!(await columnExists(db, table, column))) await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`); };
      await add('leads', 'ai_brief', 'TEXT NULL');
      await add('leads', 'ai_brief_sources', 'TEXT NULL');
      await add('leads', 'ai_brief_notes_through', 'VARCHAR(32) NULL');
      await add('leads', 'ai_brief_updated_at', 'VARCHAR(32) NULL');
      await add('leads', 'ai_brief_pending', 'TINYINT NOT NULL DEFAULT 0');
      await add('users', 'leave_from', 'VARCHAR(32) NULL');
      await add('users', 'leave_until', 'VARCHAR(32) NULL');
    },
  },
  {
    // Call menu ("Press 1 for Sakas"): which key the caller pressed, and what it was called at that moment.
    id: '2026-12-17-04-call-menu',
    async up(db) {
      if (!(await columnExists(db, 'calls', 'menu_key'))) await db.exec('ALTER TABLE calls ADD COLUMN menu_key VARCHAR(2) NULL');
      if (!(await columnExists(db, 'calls', 'menu_label'))) await db.exec('ALTER TABLE calls ADD COLUMN menu_label VARCHAR(80) NULL');
    },
  },
];

export async function runMigrations(db) {
  await db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (id VARCHAR(128) NOT NULL PRIMARY KEY, applied_at VARCHAR(32) NOT NULL)');
  // Two app instances starting together on the same database must not both run a migration. The lock is per
  // database, so separate databases on one MySQL server (the test suite runs ~20 at once) never wait on each other.
  const [[lock]] = await db.query("SELECT GET_LOCK(CONCAT('myconnect_migrations_', MD5(DATABASE())), 60) AS got");
  if (!lock?.got) throw new Error('Could not get the migration lock within 60 seconds');
  try {
    const done = new Set((await db.prepare('SELECT id FROM schema_migrations').all()).map(r => r.id));
    for (const m of MIGRATIONS) {
      if (done.has(m.id)) continue;
      await m.up(db);
      await db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(m.id, new Date().toISOString());
    }
  } finally {
    await db.query("SELECT RELEASE_LOCK(CONCAT('myconnect_migrations_', MD5(DATABASE())))");
  }
}
