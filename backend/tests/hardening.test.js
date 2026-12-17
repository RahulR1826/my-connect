// Production hardening: demo mode is opt-in, the sample organisation can be seeded without shared accounts,
// the live-call allowlist holds outside demo mode, passwords need a letter and a number, and sessions end
// after a stretch without use.
// Run: node --test tests/hardening.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDb.js';

useTestDatabase('hardening');
delete process.env.DEMO_MODE; // what a deployment that never sets it gets
Object.assign(process.env, {
  SEED_SAMPLE_DATA: 'true', FIREBASE_ENABLED: 'false', NGROK_ENABLED: 'false', LLM_API_KEY: '', ELEVEN_API_KEY: '',
  DEMO_RECORDINGS: 'false', TELEPHONY_ENCRYPTION_KEY: 'test-key-0123456789abcdef', NODE_ENV: 'test',
});
const { bootstrap } = await import('../src/app.js');
const { getDb } = await import('../src/db/index.js');
const { DEMO_PASSWORD, demoModeEnabled } = await import('../src/db/seed.js');
const { assertLiveCallAllowed } = await import('../src/services/demoGuard.js');
const { passwordProblem } = await import('../src/auth/passwords.js');

let server, base;
before(async () => {
  const app = await bootstrap();
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => {
  await new Promise(r => { server.close(r); server.closeAllConnections(); });
  const { closeDb } = await import('../src/db/index.js'); await closeDb();
});

const call = async (method, path, { body, token } = {}) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const login = (email, password) => call('POST', '/auth/login', { body: { email, password } });

test('demo mode is off unless DEMO_MODE=true, but the sample organisation is still created', async () => {
  assert.equal(demoModeEnabled(), false);
  for (const v of ['', 'yes', '1', 'TRUE']) { process.env.DEMO_MODE = v; assert.equal(demoModeEnabled(), false, v); }
  delete process.env.DEMO_MODE;
  assert.equal((await getDb().prepare('SELECT COUNT(*) AS n FROM users').get()).n, 18);
  const r = await call('GET', '/auth/demo-accounts');
  assert.deepEqual(r.data, { enabled: false, accounts: [] }, 'no shared accounts or password are published');
});

test('the live-call allowlist still applies outside demo mode, and an empty list allows any number', () => {
  process.env.LIVE_CALL_ALLOWLIST = '+919800000001, +919800000002';
  assert.doesNotThrow(() => assertLiveCallAllowed('+919800000001', '+91 98000 00002'));
  assert.throws(() => assertLiveCallAllowed('+919800000001', '+919444010037'), e => e.status === 403 && /approved list/.test(e.message));
  process.env.LIVE_CALL_ALLOWLIST = '';
  assert.doesNotThrow(() => assertLiveCallAllowed('+919444010037'));
  delete process.env.LIVE_CALL_ALLOWLIST;
});

test('a new password needs 8 to 128 characters with a letter and a number', async () => {
  assert.match(passwordProblem('short1'), /8–128/);
  assert.match(passwordProblem('onlyletters'), /letter and one number/);
  assert.match(passwordProblem('1234567890'), /letter and one number/);
  assert.equal(passwordProblem('Leaving@123'), null);

  const { data } = await login('chennai.admin@myconnect.demo', DEMO_PASSWORD);
  const weak = await call('POST', '/auth/password', { token: data.token, body: { currentPassword: DEMO_PASSWORD, newPassword: 'onlyletters' } });
  assert.equal(weak.status, 400);
  assert.match(weak.data.error, /letter and one number/);
  // Outside demo mode the sample accounts are ordinary accounts: their passwords can be changed.
  const ok = await call('POST', '/auth/password', { token: data.token, body: { currentPassword: DEMO_PASSWORD, newPassword: 'Branch2Final' } });
  assert.equal(ok.status, 200);
  assert.equal((await login('chennai.admin@myconnect.demo', DEMO_PASSWORD)).status, 401, 'the shared password stops working');
  assert.equal((await login('chennai.admin@myconnect.demo', 'Branch2Final')).status, 200);
});

test('a session ends after a day without use, use keeps it alive, and none lasts past 7 days', async () => {
  const { data } = await login('superadmin@myconnect.demo', DEMO_PASSWORD);
  const row = () => getDb().prepare("SELECT s.* FROM auth_sessions s JOIN users u ON u.id = s.user_id WHERE u.email = 'superadmin@myconnect.demo' ORDER BY s.expires_at DESC LIMIT 1").get();
  const day = 24 * 60 * 60 * 1000;
  const first = await row();
  assert.ok(Math.abs(first.expires_at - (Date.now() + day)) < 60_000, 'a new session gets a 24-hour idle window');

  // Nearly idle for a day: one request pushes the window out again.
  await getDb().prepare('UPDATE auth_sessions SET expires_at = ? WHERE token_hash = ?').run(Date.now() + 60_000, first.token_hash);
  assert.equal((await call('GET', '/auth/me', { token: data.token })).status, 200);
  assert.ok((await row()).expires_at > Date.now() + day - 60_000);

  // Signed in 8 days ago: the window is capped at 7 days from sign-in, so the session is over.
  await getDb().prepare('UPDATE auth_sessions SET created_at = ?, expires_at = ? WHERE token_hash = ?')
    .run(new Date(Date.now() - 8 * day).toISOString(), Date.now() + 60_000, first.token_hash);
  assert.equal((await call('GET', '/auth/me', { token: data.token })).status, 200, 'still inside its last minute');
  assert.ok((await row()).expires_at < Date.now() + 120_000, 'not extended past the 7-day limit');
  await getDb().prepare('UPDATE auth_sessions SET expires_at = ? WHERE token_hash = ?').run(Date.now() - 1, first.token_hash);
  assert.equal((await call('GET', '/auth/me', { token: data.token })).status, 401);
});
