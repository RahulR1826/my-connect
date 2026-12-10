// Drops every myconnect_test_* database on the test server. Runs before and after `npm test`.
// It never touches any other database: the name pattern is checked here and again by MySQL's LIKE.
import mysql from 'mysql2/promise';
import { testServerUrl } from './testDb.js';

const u = new URL(testServerUrl());
const conn = await mysql.createConnection({
  host: u.hostname, port: Number(u.port || 3306),
  user: decodeURIComponent(u.username), password: decodeURIComponent(u.password),
  allowPublicKeyRetrieval: ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(u.hostname), // same rule as src/db
});
try {
  const [rows] = await conn.query("SHOW DATABASES LIKE 'myconnect\\_test\\_%'");
  const names = rows.map(r => Object.values(r)[0]).filter(n => /^myconnect_test_[A-Za-z0-9_]+$/.test(n));
  for (const n of names) await conn.query(`DROP DATABASE \`${n}\``);
  if (names.length) console.log(`Removed ${names.length} test database(s)`);
} finally {
  await conn.end();
}
