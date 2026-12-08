// Online backup of the MY CONNECT database (safe while the server is running: uses SQLite's backup API).
//
//   node --env-file-if-exists=.env scripts/backup-db.js [target-folder]
//
// Writes myconnect-YYYYMMDD-HHMMSS.db to the folder (default: backend/data/backups), checks the copy with
// an integrity check, and keeps the newest BACKUP_KEEP copies (default 14). Recordings are separate files in
// RECORDINGS_DIR: copy that folder with your usual file backup. Backups contain personal data: store them
// encrypted and with the same access limits as the live server.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
const here = path.dirname(fileURLToPath(import.meta.url));
const source = process.env.DATABASE_PATH || path.join(here, '../data/voiceiq.db');
const target = path.resolve(process.argv[2] || path.join(here, '../data/backups'));
const keep = Math.max(1, Number(process.env.BACKUP_KEEP) || 14);

if (!existsSync(source)) { console.error(`No database at ${source}`); process.exit(1); }
mkdirSync(target, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const file = path.join(target, `myconnect-${stamp}.db`);

const db = new Database(source, { readonly: true, fileMustExist: true });
try {
  await db.backup(file);
} finally { db.close(); }

const copy = new Database(file, { readonly: true });
const check = copy.pragma('integrity_check', { simple: true });
const migrations = copy.prepare('SELECT COUNT(*) n FROM schema_migrations').get().n;
copy.close();
if (check !== 'ok') { console.error(`Backup written but failed its integrity check: ${check}`); process.exit(2); }
console.log(`Backup OK: ${file} (${(statSync(file).size / 1048576).toFixed(1)} MB, ${migrations} migrations applied)`);

const old = readdirSync(target).filter(f => /^myconnect-\d{8}-\d{6}\.db$/.test(f)).sort().reverse().slice(keep);
for (const f of old) unlinkSync(path.join(target, f));
if (old.length) console.log(`Removed ${old.length} older backup${old.length === 1 ? '' : 's'} (keeping ${keep}).`);
