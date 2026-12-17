// MY CONNECT — Phase 5: ARIA inbound overflow over Exotel. Human routing keeps priority; ARIA answers only
// after nobody could; with overflow off, unavailable or failing, the caller gets the missed-call follow-up.
// No network: Exotel's API is a fake fetch, speech and the ARIA brain are stubs, the stream is a local ws.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { useTestDatabase } from './helpers/testDb.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'myconnect-aria-overflow-'));
useTestDatabase('aria-overflow');
process.env.RECORDINGS_DIR = path.join(tmp, 'recordings');
process.env.FIREBASE_ENABLED = 'false';
process.env.LLM_API_KEY = '';
process.env.ELEVEN_API_KEY = 'sk_test_only'; process.env.ELEVEN_VOICE_ID = 'voice-test';
process.env.TWILIO_ACCOUNT_SID = ''; process.env.TWILIO_AUTH_TOKEN = ''; process.env.TWILIO_PHONE_NUMBER = '';
process.env.DEMO_MODE = 'true';
process.env.DEMO_ALLOW_TELEPHONY_CHANGES = 'true';
process.env.TELEPHONY_ENCRYPTION_KEY = 'test-key-0123456789abcdef';
process.env.PUBLIC_URL = 'https://myconnect.example.test';
process.env.EXOTEL_ACCOUNT_SID = 'acct-test'; process.env.EXOTEL_API_KEY = 'key-test'; process.env.EXOTEL_API_TOKEN = 'token-test';
process.env.EXOTEL_WEBHOOK_TOKEN = 'overflow-webhook-token-0123456789';
process.env.ARIA_OVERFLOW_CONNECT_TIMEOUT_SEC = '1';
process.env.NODE_ENV = 'test';

const { bootstrap } = await import('../src/app.js');
const { getDb } = await import('../src/db/index.js');
const { DEMO_PASSWORD } = await import('../src/db/seed.js');
const exotel = await import('../src/telephony/exotel/service.js');
const { updateTelephonyConfig } = await import('../src/repositories/telephonyConfigRepository.js');
const { attachAriaStream } = await import('../src/aria/exotelTransport.js');
const ov = await import('../src/aria/overflow.js');

const TOKEN = process.env.EXOTEL_WEBHOOK_TOKEN;
const q = sql => getDb().prepare(sql);
exotel._setFetch(async url => {
  const u = new URL(url);
  const json = body => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  if (u.pathname.endsWith('/ActiveLegs.json')) return json({ ActiveLegs: [{ Sid: 'leg-1' }] });
  if (/\/Legs\/[^/]+\.json$/.test(u.pathname)) return json({ ok: true });
  return json({});
});
const heard = []; const replies = [];
const deps = {
  stt: async () => heard.shift() || '',
  tts: async (text, rate) => Buffer.alloc(Math.round(rate * 2 * 0.5), 0),
  think: async () => replies.shift() || { reply: 'Okay.', intent: 'Unknown', shouldEndCall: false },
};

let server, port, base; const tokens = {};
before(async () => {
  const app = await bootstrap();
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  port = server.address().port; base = `http://127.0.0.1:${port}`;
  attachAriaStream(server, { deps });
  const admin = (await q("SELECT id FROM users WHERE role = 'super_admin' LIMIT 1").get());
  (await updateTelephonyConfig(admin.id, { provider: 'exotel' }));
  for (const [k, e] of Object.entries({ super: 'superadmin', chnAdmin: 'chennai.admin' })) {
    const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${e}@myconnect.demo`, password: DEMO_PASSWORD }) });
    tokens[k] = (await r.json()).token;
  }
});
// Close every stream socket first: an upgraded socket left open by a failed test would keep server.close() waiting.
const openSockets = new Set();
after(() => { ov._resetOverflow(); for (const ws of openSockets) ws.terminate(); return new Promise(r => { server.close(r); server.closeAllConnections(); }); });

const api = async (who, route, { method = 'GET', body } = {}) => {
  const res = await fetch(`${base}/api${route}`, { method, headers: { Authorization: `Bearer ${tokens[who]}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) };
};
const hook = async (name, params) => {
  const res = await fetch(`${base}/api/telephony/exotel/${name}?t=${TOKEN}&${new URLSearchParams(params)}`, { method: 'GET', redirect: 'manual' });
  return { status: res.status, text: await res.text() };
};
const nobodyAvailable = () => q("UPDATE users SET agent_status = 'offline'").run();
const openFollowUps = leadId => q("SELECT * FROM follow_ups WHERE lead_id = ? AND status = 'pending'").all(leadId);
const allDay = { enabled: true, start: '00:00', end: '23:59', timezone: 'Asia/Kolkata', maxConcurrent: 2 };
const LOUD = (() => { const b = Buffer.alloc(3200); for (let i = 0; i < 1600; i++) b.writeInt16LE(i % 2 ? 9000 : -9000, i * 2); return b; })();
const QUIET = Buffer.alloc(3200);

test('overflow decision: only when enabled, kill switch off, ARIA ready, in hours and under capacity', () => {
  const ready = { ready: true, missing: [] };
  assert.equal(ov.overflowDecision({ settings: { ...allDay, enabled: false }, ready }).aria, false);
  assert.match(ov.overflowDecision({ settings: allDay, killOn: true, ready }).reason, /kill switch/);
  assert.match(ov.overflowDecision({ settings: allDay, ready: { ready: false, missing: ['a public https URL'] } }).reason, /not ready: a public https URL/);
  const night = new Date('2026-12-08T17:00:00Z'); // 22:30 IST
  assert.match(ov.overflowDecision({ settings: { ...allDay, start: '09:00', end: '21:00' }, ready, now: night }).reason, /Outside/);
  assert.equal(ov.overflowDecision({ settings: allDay, ready }).aria, true);
});

test('overflow settings: Super Admin only, validated, audited', async () => {
  assert.equal((await api('chnAdmin', '/telephony-config/aria-overflow')).status, 403);
  assert.equal((await api('super', '/telephony-config/aria-overflow', { method: 'PUT', body: { start: '21:00', end: '09:00' } })).status, 400);
  assert.equal((await api('super', '/telephony-config/aria-overflow', { method: 'PUT', body: { maxConcurrent: 50 } })).status, 400);
  const r = await api('super', '/telephony-config/aria-overflow', { method: 'PUT', body: allDay });
  assert.equal(r.status, 200);
  assert.equal(r.data.settings.enabled, true);
  assert.equal(r.data.ready.ready, true);
  assert.equal(r.data.wouldTakeNow, true);
  assert.ok((await q("SELECT 1 FROM audit_events WHERE action = 'telephony.aria_overflow_changed'").get()));
  const cfg = await api('super', '/telephony-config');
  assert.match(cfg.data.config.exotel.webhookUrls.ariaStream, /^wss:\/\/myconnect\.example\.test\/api\/telephony\/exotel\/stream\/overflow-webhook-token-0123456789\?sample-rate=16000$/, 'host visible, token in the path');
});

test('human routing keeps priority: with overflow on, an available employee is still rung first', async () => {
  (await nobodyAvailable());
  const emp = (await q("SELECT * FROM users WHERE role = 'employee' AND phone IS NOT NULL AND is_active = 1 LIMIT 1").get());
  (await q("UPDATE users SET agent_status = 'available' WHERE id = ?").run(emp.id));
  const r = await hook('dial-whom', { CallSid: 'ov-human', CallFrom: '+919800000101' });
  assert.equal(r.status, 200);
  assert.ok(r.text.startsWith('+'), 'an employee number, not ARIA');
  const done = await hook('passthru', { CallSid: 'ov-human', DialCallStatus: 'completed', DialCallDuration: '40', DialWhomNumber: r.text });
  assert.equal(done.status, 200, 'answered by a person: no ARIA branch');
  assert.equal((await q("SELECT status FROM calls WHERE provider_call_id = 'ov-human'").get()).status, 'completed');
});

test('nobody answers: ARIA takes the call, links it to the human call and lead, and leaves a call-back follow-up', async () => {
  (await nobodyAvailable());
  const lead = (await q("SELECT * FROM leads WHERE status IN ('new','contacted') ORDER BY name LIMIT 1").get());
  (await q("UPDATE follow_ups SET status = 'canceled' WHERE lead_id = ? AND status = 'pending'").run(lead.id));
  assert.equal((await hook('dial-whom', { CallSid: 'ov-aria', CallFrom: lead.phone })).text, '', 'no employee to ring');
  const p = await hook('passthru', { CallSid: 'ov-aria', DialCallStatus: 'no-answer' });
  assert.equal(p.status, 302, 'the flow takes the ARIA branch');
  const human = (await q("SELECT * FROM calls WHERE provider_call_id = 'ov-aria'").get());
  assert.equal(human.status, 'missed');
  assert.equal(human.end_reason, 'overflow_aria');
  assert.equal((await openFollowUps(lead.id)).length, 0, 'ARIA has the caller: no duplicate missed-call follow-up yet');

  // Exotel's Voicebot applet opens the stream for the same CallSid.
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/telephony/exotel/stream?sample-rate=16000`, { headers: { Authorization: `Basic ${Buffer.from(`aria:${TOKEN}`).toString('base64')}` } });
  const inbox = []; ws.on('message', d => inbox.push(JSON.parse(String(d))));
  openSockets.add(ws); ws.on('close', () => openSockets.delete(ws));
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const send = o => ws.send(JSON.stringify(o));
  const waitFor = (pred, ms = 10000) => new Promise((res, rej) => { const t0 = Date.now(); const tick = () => { const i = inbox.findIndex(pred); if (i >= 0) return res(inbox.splice(0, i + 1).pop()); if (Date.now() - t0 > ms) return rej(new Error('timeout')); setTimeout(tick, 10); }; tick(); });
  send({ event: 'start', stream_sid: 'MZov', start: { stream_sid: 'MZov', call_sid: 'ov-aria', from: lead.phone, to: '+914440001000', custom_parameters: {}, media_format: { encoding: 'raw', sample_rate: '16000' } } });
  const greet = await waitFor(m => m.event === 'mark');
  send({ event: 'mark', stream_sid: 'MZov', mark: { name: greet.mark.name } });
  assert.equal(ov.activeOverflowCount(), 1);

  heard.push('I wanted to ask about delivery to my area.');
  replies.push({ reply: 'Let me have our team confirm that for you.', intent: 'Unknown', sentiment: 'Neutral', shouldEndCall: false });
  for (let i = 0; i < 3; i++) send({ event: 'media', stream_sid: 'MZov', media: { payload: LOUD.toString('base64') } });
  for (let i = 0; i < 10; i++) send({ event: 'media', stream_sid: 'MZov', media: { payload: QUIET.toString('base64') } });
  await waitFor(m => m.event === 'mark');
  const closed = new Promise(r => ws.once('close', r));
  send({ event: 'stop', stream_sid: 'MZov', stop: { call_sid: 'ov-aria', reason: 'callended' } });
  await closed; await new Promise(r => setTimeout(r, 200));

  const ai = (await q("SELECT * FROM calls WHERE mode = 'ai_overflow' AND parent_call_id = ?").get(human.id));
  assert.ok(ai, 'one ARIA overflow call linked to the human call');
  assert.equal(ai.direction, 'inbound');
  assert.equal(ai.provider, 'exotel');
  assert.equal(ai.lead_id, lead.id);
  assert.equal(ai.disposition, null, 'unclear outcome is left for a person');
  assert.ok(JSON.parse(ai.ai_transcript).some(m => /delivery to my area/.test(m.content)));
  const fu = (await openFollowUps(lead.id));
  assert.equal(fu.length, 1, 'exactly one call-back follow-up');
  assert.match(fu[0].purpose, /missed call answered by ARIA/);
  assert.equal(ov.activeOverflowCount(), 0, 'ARIA slot released');
  assert.ok((await q("SELECT 1 FROM lead_interactions WHERE lead_id = ? AND type = 'ai_call' AND call_id = ?").get(lead.id, ai.id)));
});

test('overflow off: the caller gets the normal missed call and one follow-up (200, no ARIA branch)', async () => {
  await api('super', '/telephony-config/aria-overflow', { method: 'PUT', body: { enabled: false } });
  (await nobodyAvailable());
  const lead = (await q("SELECT * FROM leads WHERE status IN ('new','contacted') ORDER BY name LIMIT 1 OFFSET 1").get());
  (await q("UPDATE follow_ups SET status = 'canceled' WHERE lead_id = ? AND status = 'pending'").run(lead.id));
  await hook('dial-whom', { CallSid: 'ov-off', CallFrom: lead.phone });
  const p = await hook('passthru', { CallSid: 'ov-off', DialCallStatus: 'no-answer' });
  assert.equal(p.status, 200);
  const c = (await q("SELECT * FROM calls WHERE provider_call_id = 'ov-off'").get());
  assert.equal(c.status, 'missed');
  assert.notEqual(c.end_reason, 'overflow_aria');
  assert.equal((await openFollowUps(lead.id)).length, 1);
});

test('ARIA never connects: after the timeout the caller falls back to the missed-call follow-up', async () => {
  await api('super', '/telephony-config/aria-overflow', { method: 'PUT', body: { enabled: true } });
  (await nobodyAvailable());
  const lead = (await q("SELECT * FROM leads WHERE status IN ('new','contacted') ORDER BY name LIMIT 1 OFFSET 2").get());
  (await q("UPDATE follow_ups SET status = 'canceled' WHERE lead_id = ? AND status = 'pending'").run(lead.id));
  await hook('dial-whom', { CallSid: 'ov-lost', CallFrom: lead.phone });
  assert.equal((await hook('passthru', { CallSid: 'ov-lost', DialCallStatus: 'no-answer' })).status, 302);
  assert.equal((await openFollowUps(lead.id)).length, 0);
  // The fallback timer is 1 s; under a busy parallel test run its save can land a little later, so wait up to 5 s.
  for (let i = 0; i < 50 && (await openFollowUps(lead.id)).length === 0; i++) await new Promise(r => setTimeout(r, 100)); // the follow-up is saved last
  const c = (await q("SELECT * FROM calls WHERE provider_call_id = 'ov-lost'").get());
  assert.equal(c.status, 'missed');
  assert.equal(c.end_reason, 'overflow_failed');
  assert.equal((await openFollowUps(lead.id)).length, 1, 'not silently dropped');
  assert.equal(ov.activeOverflowCount(), 0);
});

test('a caller who hangs up before anyone answers is not sent to ARIA', async () => {
  (await nobodyAvailable());
  await hook('dial-whom', { CallSid: 'ov-gone', CallFrom: '+919800000202' });
  assert.equal((await hook('passthru', { CallSid: 'ov-gone', DialCallStatus: 'canceled' })).status, 200);
  assert.notEqual((await q("SELECT end_reason FROM calls WHERE provider_call_id = 'ov-gone'").get()).end_reason, 'overflow_aria');
});

// Close the MySQL pool last, so the test process can exit.
after(async () => { const { closeDb } = await import('../src/db/index.js'); await closeDb(); });
