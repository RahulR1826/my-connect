// One-time copy of an existing MY CONNECT SQLite database (before 10 Dec 2026) into MySQL 8.
//
//   node --env-file-if-exists=.env scripts/migrate-sqlite-to-mysql.js [path/to/voiceiq.db] [--replace]
//
// MYSQL_URL names the target. The MySQL schema is created first (the same migrations the server runs), then
// every table that exists on both sides is copied, column by column where the names match. The target must be
// empty: with --replace its MY CONNECT tables are emptied first (this deletes their data; take a backup).
// Recording audio files are not touched: they stay in RECORDINGS_DIR, or upload that folder to the bucket.
// The SQLite file is opened read-only and is never changed.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDb, getDb, openDb, tx } from '../src/db/index.js';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const replace = args.includes('--replace');
const source = path.resolve(args.find(a => !a.startsWith('--')) || process.env.DATABASE_PATH || path.join(here, '../data/voiceiq.db'));
const BATCH = 500;
const SKIP = new Set(['schema_migrations', 'sqlite_sequence']);

if (!existsSync(source)) { console.error(`No SQLite database at ${source}`); process.exit(1); }
if (!process.env.MYSQL_URL) { console.error('Set MYSQL_URL (in backend/.env) to the target MySQL database'); process.exit(1); }

const lite = new Database(source, { readonly: true, fileMustExist: true });
try {
  await openDb(); // creates the MySQL schema if needed
  const db = getDb();
  const tables = (await db.prepare(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'`).all())
    .map(r => r.t).filter(t => !SKIP.has(t));
  const liteTables = new Set(lite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(r => r.name));
  const both = tables.filter(t => liteTables.has(t));

  const filled = [];
  for (const t of both) if ((await db.prepare(`SELECT 1 FROM \`${t}\` LIMIT 1`).get())) filled.push(t);
  if (filled.length && !replace) {
    console.error(`The MySQL database already has data in: ${filled.join(', ')}.\nRun again with --replace to empty those tables first (their data will be deleted).`);
    process.exit(2);
  }

  const report = [];
  await tx(async () => {
    await db.exec('SET FOREIGN_KEY_CHECKS = 0'); // rows arrive table by table, not in dependency order
    try {
      if (replace) for (const t of filled) await db.exec(`DELETE FROM \`${t}\``);
      for (const t of both) {
        const myCols = new Set((await db.prepare('SELECT column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ?').all(t)).map(r => r.c));
        const liteCols = lite.prepare(`PRAGMA table_info("${t}")`).all().map(c => c.name);
        const cols = liteCols.filter(c => myCols.has(c));
        const dropped = liteCols.filter(c => !myCols.has(c));
        const rows = lite.prepare(`SELECT ${cols.map(c => `"${c}"`).join(', ')} FROM "${t}"`).raw().all();
        const one = `(${cols.map(() => '?').join(', ')})`;
        for (let i = 0; i < rows.length; i += BATCH) {
          const chunk = rows.slice(i, i + BATCH);
          await db.prepare(`INSERT INTO \`${t}\` (${cols.map(c => `\`${c}\``).join(', ')}) VALUES ${chunk.map(() => one).join(', ')}`)
            .run(...chunk.flat().map(v => (typeof v === 'bigint' ? Number(v) : v)));
        }
        report.push({ table: t, rows: rows.length, ...(dropped.length ? { notCopied: dropped.join(', ') } : {}) });
      }
    } finally {
      await db.exec('SET FOREIGN_KEY_CHECKS = 1');
    }
  });

  console.table(report);
  const onlyLite = [...liteTables].filter(t => !SKIP.has(t) && !tables.includes(t));
  if (onlyLite.length) console.log(`SQLite tables with no MySQL counterpart (not copied): ${onlyLite.join(', ')}`);
  console.log(`Copied ${report.reduce((s, r) => s + r.rows, 0)} rows from ${source} into MySQL.`);
} catch (e) {
  console.error(`Copy failed, nothing was committed: ${e.message}`);
  process.exitCode = 1;
} finally {
  lite.close();
  await closeDb();
}
