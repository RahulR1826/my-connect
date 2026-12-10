// MY CONNECT — Phase 9: what the mobile app relies on. Bearer-token sign-in, device registration tied to the
// session, push notifications that carry ids only (no names, numbers or call content), and no push after sign-out,
// deactivation or for dead tokens. FCM is replaced by a recording transport: no network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { useTestDatabase } from './helpers/testDb.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'myconnect-mobile-'));
useTestDatabase('mobile');
process.env.RECORDINGS_DIR = path.join(tmp, 'recordings');
process.env.FIREBASE_ENABLED = 'false';
process.env.LLM_API_KEY = ''; process.env.ELEVEN_API_KEY = '';
process.env.TWILIO_ACCOUNT_SID = ''; process.env.TWILIO_AUTH_TOKEN = ''; process.env.TWILIO_PHONE_NUMBER = '';
process.env.DEMO_MODE = 'true';
process.env.TELEPHONY_ENCRYPTION_KEY = 'test-key-0123456789abcdef';
delete process.env.FCM_SERVICE_ACCOUNT_FILE; delete process.env.FCM_SERVICE_ACCOUNT_JSON;

const { bootstrap } = await import('../src/app.js');
const { getDb, newId } = await import('../src/db/index.js');
const { DEMO_PASSWORD } = await import('../src/db/seed.js');
const push = await import('../src/services/pushService.js');
const hub = await import('../src/telephony/hub.js');

let server, base;
const q = sql => getDb().prepare(sql);
const sent = [];
const dead = new Set();
const settle = () => new Promise(r => setTimeout(r, 30));

async function login(who) {
  const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${who}@myconnect.demo`, password: DEMO_PASSWORD }) });
  const d = await r.json();
  return { token: d.token, user: d.user };
}
async function req(token, route, { method = 'GET', body } = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + route, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data; try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}
const device = n => `fcm-test-token-${n}-${'x'.repeat(40)}`;

before(async () => {
  const app = await bootstrap();
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  push._setTransport(async (token, message) => {
    if (dead.has(token)) return { ok: false, status: 404, code: 'UNREGISTERED' };
    sent.push({ token, message }); return { ok: true };
  });
  push.startPushBridge();
});
after(() => new Promise(r => { server.close(r); server.closeAllConnections(); }));

test('the app signs in with a bearer token and registers its device for that session only', async () => {
  const { token, user } = await login('priya');
  assert.ok(token && user.role === 'employee');
  assert.equal((await req(token, '/auth/me')).data.user.id, user.id);
  assert.equal((await req(token, '/auth/me/devices', { method: 'POST', body: { token: 'short', platform: 'android' } })).status, 400);
  assert.equal((await req(token, '/auth/me/devices', { method: 'POST', body: { token: device(1), platform: 'windows' } })).status, 400);
  const r = await req(token, '/auth/me/devices', { method: 'POST', body: { token: device(1), platform: 'android', appVersion: '1.0.0' } });
  assert.equal(r.status, 201); assert.equal(r.data.pushEnabled, true);
  assert.equal((await q('SELECT user_id FROM push_devices WHERE token = ?').get(device(1))).user_id, user.id);
  assert.equal((await fetch(`${base}/auth/me/devices`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: device(9), platform: 'android' }) })).status, 401);
});

test('an incoming call and an owed disposition reach the phone with ids only, never names or numbers', async () => {
  const { token, user } = await login('arjun');
  await req(token, '/auth/me/devices', { method: 'POST', body: { token: device(2), platform: 'android' } });
  sent.length = 0;
  const call = { id: newId(), leadId: newId(), leadName: 'Secret Customer', customerPhone: '+919876543210', dispositionStatus: 'not_required' };
  hub.toUser(user.id, 'call:incoming', { call });
  hub.toUser(user.id, 'call:ended', { call: { ...call, dispositionStatus: 'awaiting_disposition' } });
  hub.toUser(user.id, 'call:ended', { call: { ...call, dispositionStatus: 'done' } });
  await settle();
  const mine = sent.filter(s => s.token === device(2));
  assert.deepEqual(mine.map(s => s.message.data.kind), ['incoming_call', 'disposition']);
  assert.equal(mine[0].message.data.callId, call.id);
  assert.equal(mine[0].message.android.priority, 'HIGH');
  const text = JSON.stringify(mine);
  assert.ok(!text.includes('Secret Customer') && !text.includes('9876543210'), 'nothing personal on the lock screen');
});

test('assigning leads notifies the assignee with a count; signing out stops notifications to that phone', async () => {
  const { token: ptoken, user: priya } = await login('priya');
  await req(ptoken, '/auth/me/devices', { method: 'POST', body: { token: device(3), platform: 'android' } });
  const admin = await login('chennai.admin');
  const chn = (await q("SELECT id FROM branches WHERE code = 'CHN-01'").get()).id;
  const ids = [newId(), newId()];
  for (const [i, id] of ids.entries()) (await q(`INSERT INTO leads (id, branch_id, name, phone, source, status, priority) VALUES (?, ?, ?, ?, 'manual', 'new', 'warm')`).run(id, chn, `Mobile lead ${i}`, `+9193000000${i}${Date.now() % 100}`));
  sent.length = 0;
  const r = await req(admin.token, '/leads/assign', { method: 'POST', body: { leadIds: ids, assigneeId: priya.id } });
  assert.equal(r.status, 200);
  await settle();
  const note = sent.find(s => s.token === device(3));
  assert.equal(note.message.data.kind, 'leads_assigned');
  assert.equal(note.message.notification.body, '2 leads were assigned to you.');

  assert.equal((await req(ptoken, '/auth/logout', { method: 'POST' })).status, 200);
  assert.equal((await q('SELECT COUNT(*) n FROM push_devices WHERE token = ?').get(device(3))).n, 0);
  sent.length = 0;
  hub.toUser(priya.id, 'call:incoming', { call: { id: newId() } });
  await settle();
  assert.ok(!sent.some(s => s.token === device(3)));
});

test('no push to a deactivated account or an expired session, and dead tokens are removed', async () => {
  const { token, user } = await login('chennai.tl');
  await req(token, '/auth/me/devices', { method: 'POST', body: { token: device(4), platform: 'ios' } });
  (await q('UPDATE users SET is_active = 0 WHERE id = ?').run(user.id));
  sent.length = 0;
  assert.equal((await push.notifyUser(user.id, 'follow_up_due', { leadId: 'x' })).sent, 0);
  (await q('UPDATE users SET is_active = 1 WHERE id = ?').run(user.id));
  (await q('UPDATE auth_sessions SET expires_at = 1 WHERE user_id = ?').run(user.id));
  assert.equal((await push.notifyUser(user.id, 'follow_up_due', { leadId: 'x' })).sent, 0);

  const fresh = await login('chennai.tl');
  await req(fresh.token, '/auth/me/devices', { method: 'POST', body: { token: device(5), platform: 'android' } });
  dead.add(device(5));
  await push.notifyUser(user.id, 'follow_up_due', { leadId: 'x' });
  assert.equal((await q('SELECT COUNT(*) n FROM push_devices WHERE token = ?').get(device(5))).n, 0);
});

test('a follow-up due soon is reminded once, to its owner, and never for a Do Not Call lead', async () => {
  const { token, user } = await login('arjun');
  await req(token, '/auth/me/devices', { method: 'POST', body: { token: device(6), platform: 'android' } });
  const chn = (await q("SELECT id FROM branches WHERE code = 'CHN-01'").get()).id;
  const mk = async status => {
    const lead = newId(); const fu = newId();
    (await q(`INSERT INTO leads (id, branch_id, assigned_to, name, phone, source, status, priority) VALUES (?, ?, ?, 'Reminder lead', ?, 'manual', ?, 'warm')`).run(lead, chn, user.id, `+91940000${String(Math.random()).slice(2, 6)}`, status));
    (await q(`INSERT INTO follow_ups (id, lead_id, branch_id, employee_id, scheduled_at, purpose, created_at) VALUES (?, ?, ?, ?, ?, 'test', ?)`).run(fu, lead, chn, user.id, new Date(Date.now() + 5 * 60000).toISOString(), new Date().toISOString()));
    return fu;
  };
  const due = (await mk('follow_up')); const blocked = (await mk('dnd'));
  sent.length = 0;
  await push.remindFollowUps();
  await push.remindFollowUps();
  const mine = sent.filter(s => s.token === device(6));
  assert.equal(mine.filter(s => s.message.data.followUpId === due).length, 1, 'reminded exactly once');
  assert.ok(!mine.some(s => s.message.data.followUpId === blocked));
});

test('the mobile app sees exactly what the web app sees: same scope rules over bearer auth', async () => {
  const { token, user } = await login('priya');
  const r = await req(token, '/leads?pageSize=200');
  assert.equal(r.status, 200);
  assert.ok(r.data.items.every(l => l.assignedTo === user.id || l.assigneeId === user.id));
  assert.equal((await req(token, '/compliance/suppression')).status, 403);
  assert.equal((await req(token, '/calls/live')).status, 403);
  const sp = await req(token, '/calls/softphone');
  assert.equal(sp.status, 200); assert.ok('pending' in sp.data && 'provider' in sp.data);
});

// Close the MySQL pool last, so the test process can exit.
after(async () => { const { closeDb } = await import('../src/db/index.js'); await closeDb(); });
