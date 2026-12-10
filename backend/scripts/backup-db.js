// Online backup of the MY CONNECT MySQL database (consistent while the server runs: one InnoDB snapshot).
//
//   node --env-file-if-exists=.env scripts/backup-db.js [target-folder]
//
// Needs mysqldump (it ships with MySQL 8) on the PATH, or MYSQLDUMP set to its full path. Writes
// myconnect-YYYYMMDD-HHMMSS.sql.gz to the folder (default: backend/data/backups), checks that the dump finished,
// and keeps the newest BACKUP_KEEP copies (default 14). The password goes to mysqldump through its environment,
// never on the command line. Managed MySQL (RDS, Cloud SQL, Aiven...) also has its own automated backups: use
// those in production. Recordings are separate: in the S3 bucket (turn on versioning) or in RECORDINGS_DIR.
// Backups contain personal data: store them encrypted and with the same access limits as the live server.
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { createGzip, gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.resolve(process.argv[2] || path.join(here, '../data/backups'));
const keep = Math.max(1, Number(process.env.BACKUP_KEEP) || 14);
if (!process.env.MYSQL_URL) { console.error('Set MYSQL_URL (in backend/.env)'); process.exit(1); }

const u = new URL(process.env.MYSQL_URL);
const database = decodeURIComponent(u.pathname.replace(/^\//, ''));
if (!database) { console.error('MYSQL_URL has no database name'); process.exit(1); }
mkdirSync(target, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const file = path.join(target, `myconnect-${stamp}.sql.gz`);

const dump = spawn(process.env.MYSQLDUMP || 'mysqldump', [
  '--host', u.hostname, '--port', u.port || '3306', '--user', decodeURIComponent(u.username),
  '--single-transaction', '--quick', '--routines', '--triggers', '--no-tablespaces', '--set-gtid-purged=OFF',
  ...(u.searchParams.get('ssl') === 'true' ? ['--ssl-mode=REQUIRED'] : []),
  database,
], { env: { ...process.env, MYSQL_PWD: decodeURIComponent(u.password) }, stdio: ['ignore', 'pipe', 'pipe'] });
let errors = '';
dump.stderr.on('data', d => { errors += d; });
const exited = new Promise(resolve => dump.on('close', resolve));
dump.on('error', e => { console.error(`Could not run mysqldump (${e.message}). Install the MySQL client tools or set MYSQLDUMP.`); process.exit(1); });

await pipeline(dump.stdout, createGzip(), createWriteStream(file));
const code = await exited;
const tail = gunzipSync(readFileSync(file)).subarray(-200).toString();
if (code !== 0 || !tail.includes('Dump completed')) {
  unlinkSync(file);
  console.error(`Backup failed (mysqldump exit ${code}): ${errors.replace(/\s+/g, ' ').trim().slice(0, 300)}`);
  process.exit(2);
}
console.log(`Backup OK: ${file} (${(statSync(file).size / 1048576).toFixed(1)} MB)`);

const old = readdirSync(target).filter(f => /^myconnect-\d{8}-\d{6}\.sql\.gz$/.test(f)).sort().reverse().slice(keep);
for (const f of old) unlinkSync(path.join(target, f));
if (old.length) console.log(`Removed ${old.length} older backup${old.length === 1 ? '' : 's'} (keeping ${keep}).`);
// Restore: gunzip -c myconnect-....sql.gz | mysql --host ... --user ... -p <database>
