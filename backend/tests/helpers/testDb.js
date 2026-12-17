// Each test file gets its own throwaway MySQL database, named myconnect_test_<label>_<pid>_<random>.
//
// The server for it comes from MYSQL_TEST_URL (a URL with no database name, for an account allowed to
// create and drop myconnect_test_* databases), taken from the environment or, failing that, from that one
// line of backend/.env. Nothing else is read from .env, so tests never pick up real provider credentials.
//
// Leftover test databases (a crashed run) are removed by tests/helpers/cleanTestDbs.js.
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export function testServerUrl() {
  if (process.env.MYSQL_TEST_URL) return process.env.MYSQL_TEST_URL;
  const envFile = path.join(here, '../../.env');
  if (existsSync(envFile)) {
    const line = readFileSync(envFile, 'utf8').split(/\r?\n/).find(l => /^\s*MYSQL_TEST_URL\s*=/.test(l));
    if (line) return line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '');
  }
  throw new Error('Set MYSQL_TEST_URL (e.g. mysql://user:pass@127.0.0.1:3306/) to run the tests against MySQL 8');
}

// Settings a test must never inherit from the shell or from `node --env-file=.env`: real provider keys,
// real numbers, the live-call allowlist, demo flags. Each test file sets what it needs after this.
const INHERITED = /^(EXOTEL_|TWILIO_|ELEVEN_|LLM_|STT_|S3_|FCM_|TURN_|NGROK_|ARIA_|DEMO_|SEED_)|^(LIVE_CALL_ALLOWLIST|PUBLIC_URL|PUBLIC_APP_URL|ALLOWED_ORIGINS|REDIS_URL|ICE_SERVERS|TELEPHONY_ENCRYPTION_KEY|FIREBASE_ENABLED|USE_LOCAL_DB|SESSION_IDLE_HOURS)$/;

/** Points this process at a fresh test database. Call before importing anything from src/. */
export function useTestDatabase(label) {
  for (const k of Object.keys(process.env)) if (INHERITED.test(k)) delete process.env[k];
  // The tests run against the seeded sample organisation; a file can switch this off after the call.
  process.env.DEMO_MODE = 'true';
  const u = new URL(testServerUrl());
  const name = `myconnect_test_${String(label).replace(/\W/g, '_').slice(0, 20)}_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  u.pathname = `/${name}`;
  process.env.MYSQL_URL = u.toString();
  process.env.MYSQL_CREATE_DATABASE = 'true';
  // node --test runs files in parallel: keep each process's pool small (MySQL allows 151 connections by default).
  process.env.MYSQL_POOL_SIZE = process.env.MYSQL_POOL_SIZE || '4';
  delete process.env.DATABASE_URL;
  return name;
}
