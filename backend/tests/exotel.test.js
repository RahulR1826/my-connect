// MY CONNECT: Exotel cloud telephony (Module E) and Phase 0 security hardening.
// Exotel's HTTP API is replaced by a recorded fake; these tests prove our side of the contract
// (requests we send, webhooks we accept, state we persist). They are NOT proof of a live Exotel call:
// see docs/TESTING.md for the manual live-provider checklist.
// Run: node --test tests/exotel.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { useTestDatabase } from './helpers/testDb.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'myconnect-exotel-'));
useTestDatabase('exotel');
process.env.RECORDINGS_DIR = path.join(tmp, 'recordings');
process.env.FIREBASE_ENABLED = 'false';
process.env.LLM_API_KEY = ''; process.env.ELEVEN_API_KEY = '';
process.env.TWILIO_ACCOUNT_SID = ''; process.env.TWILIO_AUTH_TOKEN = ''; process.env.TWILIO_PHONE_NUMBER = '';
process.env.DEMO_MODE = 'true';
process.env.DEMO_ALLOW_TELEPHONY_CHANGES = 'true';
process.env.TELEPHONY_ENCRYPTION_KEY = 'test-key-0123456789abcdef';
process.env.PUBLIC_URL = 'https://myconnect.example.test';
process.env.NODE_ENV = 'test';

const { bootstrap } = await import('../src/app.js');
const { getDb } = await import('../src/db/index.js');
const { DEMO_PASSWORD } = await import('../src/db/seed.js');
const exotel = await import('../src/telephony/exotel/service.js');

let server, base;
const tokens = {}; const users = {};
const q = sql => getDb().prepare(sql);

// ── Fake Exotel ──
const sent = [];
let nextConnect = () => ({ status: 200, body: { Call: { Sid: `sid-${sent.length}`, Status: 'queued' } } });
let details = {};          // CallSid -> Call object for Call Details
let recording = () => ({ status: 200, type: 'audio/mpeg', body: Buffer.concat([Buffer.from('ID3'), Buffer.alloc(4000, 3)]) });
exotel._setFetch(async (url, init = {}) => {
  const u = new URL(url);
  const form = init.body ? Object.fromEntries(new URLSearchParams(String(init.body))) : null;
  sent.push({ method: init.method || 'GET', path: u.pathname, query: Object.fromEntries(u.searchParams), form, auth: init.headers?.Authorization || null, host: u.host });
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (u.pathname.endsWith('/Calls/connect.json')) { const r = nextConnect(form); return json(r.status, r.body); }
  if (u.pathname.endsWith('/ActiveLegs.json')) return json(200, { ActiveLegs: [{ Sid: 'leg-1' }, { Sid: 'leg-2' }] });
  if (/\/Legs\/[^/]+\.json$/.test(u.pathname)) return json(200, { ok: true });
  if (u.pathname.endsWith('/Calls.json')) return json(200, { Calls: [] });
  const m = u.pathname.match(/\/Calls\/([^/]+)\.json$/);
  if (m) return details[m[1]] ? json(200, { Call: details[m[1]] }) : json(404, { RestException: { Message: 'Not found' } });
  if (u.host === 'recordings.exotel.test' || u.host.endsWith('amazonaws.com')) { const r = recording(); return new Response(r.body, { status: r.status, headers: { 'content-type': r.type } }); }
  return json(500, { RestException: { Message: 'unexpected request in test' } });
});

async function call(method, route, { token, body, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  let payload;
  if (raw !== undefined) payload = raw;
  else if (body !== undefined) { h['Content-Type'] ||= 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(base + route, { method, headers: h, body: payload });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}
const as = who => ({
  get: r => call('GET', r, { token: tokens[who] }),
  post: (r, body) => call('POST', r, { token: tokens[who], body }),
  put: (r, body) => call('PUT', r, { token: tokens[who], body }),
});
const status = async who => (await q('SELECT agent_status FROM users WHERE id = ?').get(users[who].id)).agent_status;
const setStatus = (who, s) => q('UPDATE users SET agent_status = ? WHERE id = ?').run(s, users[who].id);
const callById = id => q('SELECT * FROM calls WHERE id = ?').get(id);
const token = async () => JSON.parse((await q("SELECT credentials_json FROM telephony_config").get()).credentials_json) && new URL(exotelUrls().status).searchParams.get('t');
let urls;
const exotelUrls = () => urls;
const hook = (name, params, { method = 'POST', t = new URL(urls.status).searchParams.get('t') } = {}) => {
  const qs = new URLSearchParams({ t, ...(method === 'GET' ? params : {}) });
  return call(method, `/telephony/exotel/${name}?${qs}`, method === 'GET' ? {} : { body: params });
};
const PRIYA_PHONE = '+919800000001'; const ARJUN_PHONE = '+919800000002';
const settleDisposition = async (who, callId, disposition = 'information_shared') => {
  const r = await as(who).post(`/calls/${callId}/disposition`, { disposition, notes: 'test' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
};

before(async () => {
  const app = await bootstrap();
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [k, e] of Object.entries({ super: 'superadmin', chnAdmin: 'chennai.admin', blrAdmin: 'bengaluru.admin', chnTl: 'chennai.tl', priya: 'priya', arjun: 'arjun' })) {
    const r = await call('POST', '/auth/login', { body: { email: `${e}@myconnect.demo`, password: DEMO_PASSWORD } });
    assert.equal(r.status, 200);
    tokens[k] = r.data.token; users[k] = r.data.user;
  }
  (await q('UPDATE users SET phone = NULL WHERE id = ?').run(users.priya.id));
  (await q('UPDATE users SET phone = ? WHERE id = ?').run(ARJUN_PHONE, users.arjun.id));
  // Calls from earlier seed data must not block these agents.
  (await q("UPDATE calls SET disposition_status = 'done' WHERE disposition_status = 'awaiting_disposition'").run());
});

after(async () => { await new Promise(r => { server.close(r); server.closeAllConnections(); }); process.exit(0); });

// ── Configuration ──
test('Exotel can only be selected once its account is complete; secrets never reach the browser', async () => {
  const bad = await as('super').put('/telephony-config', { provider: 'exotel' });
  assert.equal(bad.status, 400);
  assert.equal(bad.data.code, 'PROVIDER_NOT_CONFIGURED');
  assert.equal((await q("SELECT provider FROM telephony_config").get()).provider, 'simulator', 'the failed switch is rolled back');

  const ok = await as('super').put('/telephony-config', { provider: 'exotel', credentials: { accountSid: 'acme1', apiKey: 'key-abcdef123456', apiToken: 'tok-secret-777', subdomain: 'api.in.exotel.com' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.config.live, true);
  const read = await as('super').get('/telephony-config');
  const text = JSON.stringify(read.data);
  assert.ok(!text.includes('tok-secret-777') && !text.includes('key-abcdef123456'), 'no secret in the response');
  urls = read.data.config.exotel.webhookUrls;
  assert.ok(urls.status.startsWith('https://myconnect.example.test/api/telephony/exotel/status?t='));
  assert.equal((await as('chnAdmin').get('/telephony-config')).status, 403, 'webhook token is Super Admin only');

  const t = await as('super').post('/telephony-config/test');
  assert.equal(t.data.ok, true);
  const ping = sent.at(-1);
  assert.equal(ping.path, '/v1/Accounts/acme1/Calls.json');
  assert.equal(ping.host, 'api.in.exotel.com');
  assert.equal(ping.auth, `Basic ${Buffer.from('key-abcdef123456:tok-secret-777').toString('base64')}`);
  assert.ok((await q("SELECT 1 FROM audit_events WHERE action = 'telephony.connection_tested'").get()));
});

test('webhooks need the token; wrong or missing tokens are refused', async () => {
  assert.equal((await call('POST', '/telephony/exotel/status', { body: { CallSid: 'x', Status: 'completed' } })).status, 403);
  assert.equal((await hook('status', { CallSid: 'x', Status: 'completed' }, { t: 'wrong' })).status, 403);
  assert.equal((await hook('dial-whom', { CallSid: 'x' }, { method: 'GET', t: 'a'.repeat(48) })).status, 403);
  const ok = await hook('status', { CallSid: 'unknown-sid', Status: 'completed' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.unmatched, true);
});

// ── Outbound ──
test('outbound: the employee needs a phone, and demo mode only connects approved test numbers', async () => {
  const lead = (await q(`SELECT * FROM leads WHERE assigned_to = ? AND status <> 'dnd' ORDER BY name LIMIT 1`).get(users.priya.id));
  const noPhone = await as('priya').post('/calls/dial', { leadId: lead.id });
  assert.equal(noPhone.status, 409);
  assert.equal(noPhone.data.code, 'AGENT_PHONE_MISSING');
  (await q('UPDATE users SET phone = ? WHERE id = ?').run(PRIYA_PHONE, users.priya.id));
  delete process.env.LIVE_CALL_ALLOWLIST;
  const off = await as('priya').post('/calls/dial', { leadId: lead.id });
  assert.equal(off.status, 403);
  assert.equal(off.data.code, 'DEMO_LIVE_CALLS_OFF');
  process.env.LIVE_CALL_ALLOWLIST = `${PRIYA_PHONE}`;
  const notListed = await as('priya').post('/calls/dial', { leadId: lead.id });
  assert.equal(notListed.data.code, 'DEMO_NUMBER_NOT_ALLOWED');
  assert.ok(!sent.some(s => s.path.endsWith('/connect.json')), 'nothing was sent to Exotel');
});

let outId;
test('outbound: Connect Two Numbers rings the employee first, shows the central outgoing number, records, and calls back', async () => {
  const lead = (await q(`SELECT * FROM leads WHERE assigned_to = ? AND status <> 'dnd' ORDER BY name LIMIT 1`).get(users.priya.id));
  process.env.LIVE_CALL_ALLOWLIST = `${PRIYA_PHONE},${lead.phone},${ARJUN_PHONE}`;
  nextConnect = () => ({ status: 200, body: { Call: { Sid: 'sid-out-1', Status: 'queued' } } });
  const r = await as('priya').post('/calls/dial', { leadId: lead.id });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  outId = r.data.call.id;
  const req = sent.at(-1);
  assert.equal(req.path, '/v1/Accounts/acme1/Calls/connect.json');
  assert.equal(req.form.From, PRIYA_PHONE, 'the employee is called first');
  assert.equal(req.form.To, lead.phone);
  assert.equal(req.form.CallerId, '+914440002000', 'central outgoing number (Rule 2)');
  assert.equal(req.form.Record, 'true', 'Rule 5');
  assert.equal(req.form.CustomField, outId);
  assert.equal(req.form.StatusCallbackContentType, 'application/json');
  assert.equal(req.form['StatusCallbackEvents[0]'], 'terminal');
  assert.equal(req.form['StatusCallbackEvents[1]'], 'answered');
  assert.ok(req.form.StatusCallback.startsWith('https://myconnect.example.test/api/telephony/exotel/status?t='));
  const row = (await callById(outId));
  assert.equal(row.provider, 'exotel');
  assert.equal(row.provider_call_id, 'sid-out-1');
  assert.equal(row.status, 'ringing');
  assert.equal((await status('priya')), 'ringing');

  const again = await as('priya').post('/calls/dial', { leadId: lead.id });
  assert.equal(again.status, 409, 'one call at a time');
  const xfer = await as('priya').post(`/calls/${outId}/transfer`, { extension: users.arjun.extension });
  assert.equal(xfer.data.code, 'PROVIDER_CAPABILITY', 'transfer is honestly unavailable for Exotel');
});

test('outbound callbacks: answered → on call; terminal → completed, disposition owed, recording pending; duplicates and late events are ignored', async () => {
  const a = await hook('status', { CallSid: 'sid-out-1', EventType: 'answered', Status: 'in-progress', CustomField: outId });
  assert.equal(a.data.applied, true);
  assert.equal((await status('priya')), 'on_call');
  assert.equal((await hook('status', { CallSid: 'sid-out-1', EventType: 'answered', Status: 'in-progress', CustomField: outId })).data.duplicate, true);

  const t = await hook('status', {
    CallSid: 'sid-out-1', EventType: 'terminal', Status: 'completed', CustomField: outId, ConversationDuration: 42,
    RecordingUrl: 'https://recordings.exotel.test/rec/sid-out-1.mp3', Legs: [{ OnCallDuration: 50, Status: 'completed' }, { OnCallDuration: 42, Status: 'completed' }],
  });
  assert.equal(t.data.applied, true);
  let row = (await callById(outId));
  assert.equal(row.status, 'completed');
  assert.equal(row.duration_sec, 42);
  assert.ok(row.answered_at);
  assert.equal(row.disposition_status, 'awaiting_disposition', 'Rule 8');
  assert.equal((await status('priya')), 'wrap_up');
  assert.ok(['pending', 'available'].includes(row.recording_status));

  // A late "answered" or a repeated terminal must not move the call backwards.
  assert.equal((await hook('status', { CallSid: 'sid-out-1', EventType: 'answered', Status: 'in-progress', CustomField: outId })).data.duplicate, true);
  const late = await hook('status', { CallSid: 'sid-out-1', EventType: 'terminal', Status: 'failed', CustomField: outId });
  assert.equal(late.data.applied, false);
  assert.equal((await callById(outId)).status, 'completed');

  const blocked = await as('priya').post('/calls/dial', { phone: ARJUN_PHONE });
  assert.equal(blocked.data.code, 'DISPOSITION_PENDING', 'Rule 8 still gates the next call');
});

test('provider recordings: downloaded once, stored privately, playable by admins only, URL never exposed', async () => {
  await exotel.processRecordings();
  const row = (await callById(outId));
  assert.equal(row.recording_status, 'available');
  const rec = (await q('SELECT * FROM call_recordings WHERE call_id = ?').get(outId));
  assert.equal(rec.mime_type, 'audio/mpeg');
  assert.ok(rec.size_bytes > 0);
  const dl = sent.find(s => s.host === 'recordings.exotel.test');
  assert.ok(dl, 'recording fetched from the provider');
  assert.equal((await as('priya').get(`/calls/${outId}/recording`)).status, 403, 'Rule 6');
  assert.equal((await as('chnTl').get(`/calls/${outId}/recording`)).status, 403);
  const play = await as('chnAdmin').get(`/calls/${outId}/recording`);
  assert.equal(play.status, 200, 'Rule 7');
  for (const who of ['priya', 'chnAdmin', 'super']) {
    const body = JSON.stringify((await as(who).get(`/calls/${outId}`)).data);
    assert.ok(!body.includes('recordings.exotel.test'), `${who} never sees the provider URL`);
  }
  await settleDisposition('priya', outId);
  assert.equal((await q('SELECT disposition_status FROM calls WHERE id = ?').get(outId)).disposition_status, 'done');
});

test('recording retrieval failures are retried with backoff and then marked failed, never "recorded"', async () => {
  (await q(`UPDATE calls SET recording_status = 'pending', recording_attempts = 0, recording_next_at = NULL, provider_recording_url = 'https://recordings.exotel.test/missing.mp3' WHERE id = ?`).run(outId));
  (await q('DELETE FROM call_recordings WHERE call_id = ?').run(outId));
  recording = () => ({ status: 404, type: 'text/plain', body: Buffer.from('nope') });
  for (let i = 0; i < 6; i++) { (await q('UPDATE calls SET recording_next_at = NULL WHERE id = ?').run(outId)); await exotel.processRecordings(); }
  const row = (await callById(outId));
  assert.equal(row.recording_status, 'failed');
  assert.equal(row.recording_attempts, 6);
  assert.match(row.recording_error, /404/);
  assert.ok(!(await q('SELECT 1 FROM call_recordings WHERE call_id = ?').get(outId)));
  recording = () => ({ status: 200, type: 'audio/mpeg', body: Buffer.concat([Buffer.from('ID3'), Buffer.alloc(4000, 3)]) });
});

test('outbound: employee never answers → canceled, no disposition owed; customer busy → busy with a suggested outcome', async () => {
  (await setStatus('priya', 'available'));
  nextConnect = () => ({ status: 200, body: { Call: { Sid: 'sid-out-2', Status: 'queued' } } });
  const r1 = await as('priya').post('/calls/dial', { phone: ARJUN_PHONE });
  assert.equal(r1.status, 201, JSON.stringify(r1.data));
  await hook('status', { CallSid: 'sid-out-2', EventType: 'terminal', Status: 'no-answer', CustomField: r1.data.call.id, ConversationDuration: 0, Legs: [{ Status: 'no-answer' }, { Status: null }] });
  let row = (await callById(r1.data.call.id));
  assert.equal(row.status, 'canceled');
  assert.equal(row.disposition_status, 'not_required');
  assert.notEqual((await status('priya')), 'wrap_up');

  (await setStatus('priya', 'available'));
  nextConnect = () => ({ status: 200, body: { Call: { Sid: 'sid-out-3', Status: 'queued' } } });
  const r2 = await as('priya').post('/calls/dial', { phone: ARJUN_PHONE });
  // Terminal arrives before "answered" (out of order): the late answered event is ignored.
  await hook('status', { CallSid: 'sid-out-3', EventType: 'terminal', Status: 'busy', CustomField: r2.data.call.id, ConversationDuration: 0, Legs: [{ Status: 'completed' }, { Status: 'busy' }] });
  await hook('status', { CallSid: 'sid-out-3', EventType: 'answered', Status: 'in-progress', CustomField: r2.data.call.id });
  row = (await callById(r2.data.call.id));
  assert.equal(row.status, 'busy');
  assert.equal(row.ai_suggested_disposition, 'busy');
  assert.equal(row.disposition_status, 'awaiting_disposition');
  assert.equal((await status('priya')), 'wrap_up', 'the late answered event did not put her back on a call');
  await settleDisposition('priya', r2.data.call.id, 'busy');
});

test('outbound: an Exotel API error fails the call cleanly and frees the employee', async () => {
  (await setStatus('priya', 'available'));
  nextConnect = () => ({ status: 429, body: { RestException: { Message: 'Max 200 requests per minute' } } });
  const r = await as('priya').post('/calls/dial', { phone: ARJUN_PHONE });
  assert.equal(r.status, 429);
  const row = (await q("SELECT * FROM calls WHERE employee_id = ? ORDER BY started_at DESC LIMIT 1").get(users.priya.id));
  assert.equal(row.status, 'failed');
  assert.equal(row.disposition_status, 'not_required');
  assert.equal((await status('priya')), 'available');
  assert.match((await q("SELECT last_provider_error FROM telephony_config").get()).last_provider_error, /200 requests/);
});

test('outbound: Exotel refusing the call (long KYC message) fails it at once with Exotel\'s words, and frees the employee', async () => {
  (await setStatus('priya', 'available'));
  const kyc = 'Your account is not yet KYC compliant. Calls can only be made to verified numbers until KYC is complete. Please upload your documents in the Exotel dashboard to make calls to any number.';
  nextConnect = () => ({ status: 403, body: { RestException: { Status: 403, Message: kyc } } });
  const r = await as('priya').post('/calls/dial', { phone: ARJUN_PHONE });
  assert.equal(r.status, 502);
  assert.match(r.data.error?.message || r.data.message || JSON.stringify(r.data), /KYC compliant/);
  const row = (await q("SELECT * FROM calls WHERE employee_id = ? ORDER BY started_at DESC LIMIT 1").get(users.priya.id));
  assert.equal(row.status, 'failed', 'not left "initiated" for the reconciliation sweep');
  assert.equal(row.end_reason, 'provider_refused');
  assert.match(row.provider_error, /KYC compliant/);
  assert.equal((await status('priya')), 'available');
  nextConnect = () => ({ status: 200, body: { Call: { Sid: `sid-${sent.length}`, Status: 'queued' } } });
});

test('hang up from the web app ends every active Exotel leg', async () => {
  (await setStatus('priya', 'available'));
  nextConnect = () => ({ status: 200, body: { Call: { Sid: 'sid-out-4', Status: 'queued' } } });
  const r = await as('priya').post('/calls/dial', { phone: ARJUN_PHONE });
  const h = await as('priya').post(`/calls/${r.data.call.id}/hangup`);
  assert.equal(h.status, 200, JSON.stringify(h.data));
  const puts = sent.filter(s => s.method === 'PUT' && s.path.includes('/Calls/sid-out-4/Legs/'));
  assert.equal(puts.length, 2);
  assert.equal(puts[0].form.Action, 'hangup');
  await hook('status', { CallSid: 'sid-out-4', EventType: 'terminal', Status: 'completed', CustomField: r.data.call.id, ConversationDuration: 3, Legs: [{ Status: 'completed' }, { Status: 'completed' }] });
  await settleDisposition('priya', r.data.call.id);
});

test('reconciliation: an open call whose callback never arrived is closed from Call Details', async () => {
  (await setStatus('priya', 'available'));
  nextConnect = () => ({ status: 200, body: { Call: { Sid: 'sid-out-5', Status: 'queued' } } });
  const r = await as('priya').post('/calls/dial', { phone: ARJUN_PHONE });
  (await q("UPDATE calls SET started_at = ? WHERE id = ?").run(new Date(Date.now() - 10 * 60000).toISOString(), r.data.call.id));
  details['sid-out-5'] = { Sid: 'sid-out-5', Status: 'completed', Duration: 30, RecordingUrl: 'https://recordings.exotel.test/rec/5.mp3', Details: { ConversationDuration: 30, Legs: [{ Leg: { Id: 1, OnCallDuration: 35, Status: 'completed' } }, { Leg: { Id: 2, OnCallDuration: 30, Status: 'completed' } }] } };
  const fixed = await exotel.reconcileOpenCalls();
  assert.ok(fixed >= 1);
  const row = (await callById(r.data.call.id));
  assert.equal(row.status, 'completed');
  assert.equal(row.duration_sec, 30);
  assert.equal(row.disposition_status, 'awaiting_disposition');
  await settleDisposition('priya', r.data.call.id);
});

// ── Inbound ──
test('inbound: the caller\'s lead owner is rung first, reservation is atomic, and the next attempt moves on', async () => {
  (await setStatus('priya', 'available')); (await setStatus('arjun', 'available'));
  const lead = (await q(`SELECT * FROM leads WHERE assigned_to = ? ORDER BY name LIMIT 1`).get(users.priya.id));
  const first = await hook('dial-whom', { CallSid: 'in-1', CallFrom: lead.phone, CallTo: '+914440001000' }, { method: 'GET' });
  assert.equal(first.status, 200);
  assert.equal(first.data, PRIYA_PHONE, 'sticky agent: the lead owner');
  const c = (await q("SELECT * FROM calls WHERE provider_call_id = 'in-1'").get());
  assert.equal(c.direction, 'inbound');
  assert.equal(c.lead_id, lead.id);
  assert.equal(c.central_number_used, '+914440001000');
  assert.equal((await status('priya')), 'ringing');

  // A second caller at the same moment cannot be given Priya.
  const other = await hook('dial-whom', { CallSid: 'in-2', CallFrom: '+919811111111' }, { method: 'GET' });
  assert.notEqual(other.data, PRIYA_PHONE);

  // Priya did not answer: Exotel asks again; she is freed and someone else is tried.
  const second = await hook('dial-whom', { CallSid: 'in-1', CallFrom: lead.phone }, { method: 'GET' });
  assert.notEqual(second.data, PRIYA_PHONE);
  assert.equal((await status('priya')), 'available');
  await hook('passthru', { CallSid: 'in-2', DialCallStatus: 'no-answer' }, { method: 'GET' });
});

test('inbound: answered → completed with a disposition owed by whoever answered', async () => {
  const c = (await q("SELECT * FROM calls WHERE provider_call_id = 'in-1'").get());
  const answeredBy = (await q('SELECT * FROM users WHERE id = ?').get(c.employee_id));
  const p = await hook('passthru', { CallSid: 'in-1', DialCallStatus: 'completed', DialWhomNumber: answeredBy.phone, DialCallDuration: '61', RecordingUrl: 'https://recordings.exotel.test/rec/in1.mp3' }, { method: 'GET' });
  assert.equal(p.status, 200);
  const row = (await callById(c.id));
  assert.equal(row.status, 'completed');
  assert.equal(row.employee_id, answeredBy.id);
  assert.equal(row.duration_sec, 61);
  assert.equal(row.disposition_status, 'awaiting_disposition');
  assert.equal((await q('SELECT agent_status FROM users WHERE id = ?').get(answeredBy.id)).agent_status, 'wrap_up');
});

test('inbound: nobody answers → one missed call and exactly one call-back follow-up, even if Exotel repeats itself', async () => {
  (await q("UPDATE users SET agent_status = 'offline' WHERE role IN ('employee','team_leader')").run());
  const r = await hook('dial-whom', { CallSid: 'in-3', CallFrom: '+919822222222' }, { method: 'GET' });
  assert.equal(r.data, '', 'nobody available: no number to ring');
  for (let i = 0; i < 3; i++) await hook('passthru', { CallSid: 'in-3', DialCallStatus: 'no-answer' }, { method: 'GET' });
  const row = (await q("SELECT * FROM calls WHERE provider_call_id = 'in-3'").get());
  assert.equal(row.status, 'missed');
  assert.equal(row.disposition_status, 'not_required');
  // A known lead gets a follow-up; for this unknown caller there is no lead, so check the known-caller case:
  const lead = (await q(`SELECT * FROM leads WHERE assigned_to = ? ORDER BY name LIMIT 1`).get(users.arjun.id));
  await hook('dial-whom', { CallSid: 'in-4', CallFrom: lead.phone }, { method: 'GET' });
  for (let i = 0; i < 3; i++) await hook('passthru', { CallSid: 'in-4', DialCallStatus: 'no-answer' }, { method: 'GET' });
  const missed = (await q("SELECT * FROM calls WHERE provider_call_id = 'in-4'").get());
  assert.equal(missed.status, 'missed');
  assert.equal((await q('SELECT COUNT(*) AS n FROM follow_ups WHERE call_id = ?').get(missed.id)).n, 1, 'exactly one follow-up');
});

test('inbound: the caller pressed 1 at the call menu, so Exotel is told to ring that person first; 4-digit extensions still work', async () => {
  (await q("UPDATE users SET agent_status = 'offline' WHERE role IN ('employee','team_leader')").run());
  (await setStatus('arjun', 'available'));
  // Menu off: Exotel's Gather URL still gets a valid reply that just asks the caller to hold.
  const off = await hook('gather', { CallSid: 'g-0', CallFrom: '+919844444440' }, { method: 'GET' });
  assert.equal(off.status, 200);
  assert.match(off.headers.get('content-type'), /application\/json/);
  assert.match(off.data.gather_prompt.text, /stay on the line/);
  assert.equal((await hook('gather', {}, { method: 'GET', t: 'wrong' })).status, 403, 'token required');
  const saved = await as('super').put('/telephony-config/call-menu', { enabled: true, options: [{ key: '1', userId: users.arjun.id, label: 'Arjun' }] });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  // Menu on: the greeting comes from the saved menu, one key, no finish key (Exotel Gather JSON format).
  const on = await hook('gather', { CallSid: 'g-1', CallFrom: '+919844444440' }, { method: 'GET' });
  assert.deepEqual(on.data, { gather_prompt: { text: 'Welcome to MY CONNECT. Press 1 for Arjun. Or stay on the line and we will connect you.' }, max_input_digits: 1, finish_on_key: '', input_timeout: 5, repeat_menu: 1 });
  assert.ok((await as('super').get('/telephony-config')).data.config.exotel.webhookUrls.gather.includes('/api/telephony/exotel/gather?t='), 'shown on Telephony to paste into Exotel');
  // Exotel's IVR step passes the key as "digits", quoted.
  const r = await hook('dial-whom', { CallSid: 'in-menu-1', CallFrom: '+919844444444', digits: '"1"' }, { method: 'GET' });
  assert.equal(r.data, ARJUN_PHONE);
  const row = (await q("SELECT * FROM calls WHERE provider_call_id = 'in-menu-1'").get());
  assert.equal(row.menu_key, '1');
  assert.equal(row.menu_label, 'Arjun');
  assert.equal(row.dialed_extension, null);
  for (let i = 0; i < 3; i++) await hook('passthru', { CallSid: 'in-menu-1', DialCallStatus: 'no-answer' }, { method: 'GET' });
  // A key with no option is ignored (normal routing); a 4-digit extension is still an extension.
  (await setStatus('arjun', 'available'));
  const ext = (await q('SELECT extension FROM users WHERE id = ?').get(users.arjun.id)).extension;
  await hook('dial-whom', { CallSid: 'in-menu-2', CallFrom: '+919844444445', digits: `"${ext}"` }, { method: 'GET' });
  const row2 = (await q("SELECT * FROM calls WHERE provider_call_id = 'in-menu-2'").get());
  assert.equal(row2.dialed_extension, ext);
  assert.equal(row2.menu_key, null);
  for (let i = 0; i < 3; i++) await hook('passthru', { CallSid: 'in-menu-2', DialCallStatus: 'no-answer' }, { method: 'GET' });
  (await setStatus('arjun', 'available'));
  await hook('dial-whom', { CallSid: 'in-menu-3', CallFrom: '+919844444446', digits: '"7"' }, { method: 'GET' });
  assert.equal((await q("SELECT menu_key FROM calls WHERE provider_call_id = 'in-menu-3'").get()).menu_key, null, 'no option on key 7');
  for (let i = 0; i < 3; i++) await hook('passthru', { CallSid: 'in-menu-3', DialCallStatus: 'no-answer' }, { method: 'GET' });
  assert.equal((await as('super').put('/telephony-config/call-menu', { enabled: false })).status, 200);
  (await setStatus('arjun', 'offline'));
});

test('inbound: when the lead owner is on leave, their team leader is rung first, and the owner is never rung', async () => {
  const TL_PHONE = '+919800000005';
  const tlPhoneBefore = (await q('SELECT phone FROM users WHERE id = ?').get(users.chnTl.id)).phone;
  (await q("UPDATE users SET agent_status = 'offline' WHERE role IN ('employee','team_leader')").run());
  // Arjun is on leave but (wrongly) still marked Available: leave must win.
  (await q("UPDATE users SET agent_status = 'available', leave_from = ?, leave_until = ? WHERE id = ?").run(new Date().toISOString(), new Date(Date.now() + 86400000).toISOString(), users.arjun.id));
  (await q("UPDATE users SET agent_status = 'available', phone = ? WHERE id = ?").run(TL_PHONE, users.chnTl.id));
  const lead = (await q(`SELECT * FROM leads WHERE assigned_to = ? ORDER BY name LIMIT 1`).get(users.arjun.id));
  const r = await hook('dial-whom', { CallSid: 'in-leave', CallFrom: lead.phone }, { method: 'GET' });
  assert.equal(r.data, TL_PHONE, 'the backup (team leader) covers');
  for (let i = 0; i < 3; i++) await hook('passthru', { CallSid: 'in-leave', DialCallStatus: 'no-answer' }, { method: 'GET' });
  // With the team leader away too, an on-leave person is still never offered a call.
  (await q("UPDATE users SET agent_status = 'offline' WHERE id = ?").run(users.chnTl.id));
  const r2 = await hook('dial-whom', { CallSid: 'in-leave-2', CallFrom: '+919833333333' }, { method: 'GET' });
  assert.equal(r2.data, '', 'nobody else is available, and Arjun is on leave');
  for (let i = 0; i < 3; i++) await hook('passthru', { CallSid: 'in-leave-2', DialCallStatus: 'no-answer' }, { method: 'GET' });
  (await q("UPDATE users SET agent_status = 'offline', leave_from = NULL, leave_until = NULL WHERE id = ?").run(users.arjun.id));
  (await q('UPDATE users SET phone = ? WHERE id = ?').run(tlPhoneBefore, users.chnTl.id));
});

test('inbound: a missed call to a person with no branch (Super Admin extension) still leaves one follow-up, owned in a branch', async () => {
  (await q("UPDATE users SET agent_status = 'offline' WHERE role IN ('employee','team_leader','super_admin')").run());
  const ext = (await q('SELECT extension FROM users WHERE id = ?').get(users.super.id)).extension || '1000';
  (await q('UPDATE users SET extension = ? WHERE id = ?').run(ext, users.super.id));
  const caller = '+919833344455'; // not a lead yet
  await hook('dial-whom', { CallSid: 'in-sa', CallFrom: caller, digits: `"${ext}"` }, { method: 'GET' });
  await hook('passthru', { CallSid: 'in-sa', DialCallStatus: 'no-answer' }, { method: 'GET' });
  const row = (await q("SELECT * FROM calls WHERE provider_call_id = 'in-sa'").get());
  assert.equal(row.status, 'missed');
  assert.ok(row.lead_id, 'the new caller became a lead');
  const lead = (await q('SELECT * FROM leads WHERE id = ?').get(row.lead_id));
  assert.ok(lead.branch_id, 'in a branch');
  const f = (await q('SELECT f.*, u.role, u.branch_id AS user_branch FROM follow_ups f JOIN users u ON u.id = f.employee_id WHERE f.call_id = ?').all(row.id));
  assert.equal(f.length, 1, 'exactly one follow-up');
  assert.equal(f[0].user_branch, lead.branch_id, 'owned by someone in that branch');
  assert.ok(['employee', 'team_leader', 'branch_admin'].includes(f[0].role));
  // A withheld number cannot be called back: missed, but no lead or follow-up is invented.
  await hook('dial-whom', { CallSid: 'in-anon', CallFrom: 'anonymous' }, { method: 'GET' });
  await hook('passthru', { CallSid: 'in-anon', DialCallStatus: 'no-answer' }, { method: 'GET' });
  const anon = (await q("SELECT * FROM calls WHERE provider_call_id = 'in-anon'").get());
  assert.equal(anon.status, 'missed');
  assert.equal(anon.lead_id, null);
});

// ── Phase 0: security ──
test('security headers are set on every response', async () => {
  const r = await call('GET', '/health');
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.headers.get('x-powered-by'), null);
});

test('CSRF: state-changing requests from another site are refused; wildcard origins are gone', async () => {
  const evil = await call('POST', '/auth/login', { body: { email: 'priya@myconnect.demo', password: DEMO_PASSWORD }, headers: { Origin: 'https://evil.example' } });
  assert.equal(evil.status, 403);
  const vercel = await call('POST', '/auth/login', { body: { email: 'priya@myconnect.demo', password: DEMO_PASSWORD }, headers: { Origin: 'https://anything.vercel.app' } });
  assert.equal(vercel.status, 403, 'no more *.vercel.app wildcard');
  const site = await call('POST', '/auth/login', { body: { email: 'priya@myconnect.demo', password: DEMO_PASSWORD }, headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(site.status, 403);
  const same = await call('POST', '/auth/login', { body: { email: 'priya@myconnect.demo', password: DEMO_PASSWORD }, headers: { Origin: base.replace('/api', '') } });
  assert.equal(same.status, 200);
});

test('request bodies are bounded', async () => {
  const big = await call('POST', '/leads', { token: tokens.chnAdmin, raw: JSON.stringify({ name: 'x'.repeat(300 * 1024) }), headers: { 'Content-Type': 'application/json' } });
  assert.equal(big.status, 413);
});

test('uploads are checked by content, not by the claimed MIME type', async () => {
  const id = (await q("SELECT id FROM calls WHERE employee_id = ? AND answered_at IS NOT NULL AND provider = 'simulator' AND id NOT IN (SELECT call_id FROM call_recordings) LIMIT 1").get(users.priya.id))?.id;
  if (!id) return;
  const f = new FormData();
  f.append('audio', new Blob([Buffer.from('<html>not audio</html>'.padEnd(64, ' '))], { type: 'audio/webm' }), 'call.webm');
  const res = await fetch(`${base}/calls/${id}/recording`, { method: 'POST', headers: { Authorization: `Bearer ${tokens.priya}` }, body: f });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, 'BAD_AUDIO');
});

test('public demo: shared accounts cannot change passwords or telephony', async () => {
  const pw = await as('priya').post('/auth/password', { currentPassword: DEMO_PASSWORD, newPassword: 'Another#Pass1' });
  assert.equal(pw.status, 403);
  assert.equal(pw.data.code, 'DEMO_RESTRICTED');
  const reset = await as('chnAdmin').post(`/users/${users.priya.id}/reset-password`);
  assert.equal(reset.status, 403);
  delete process.env.DEMO_ALLOW_TELEPHONY_CHANGES;
  const tel = await as('super').put('/telephony-config', { ringTimeoutSec: 30 });
  assert.equal(tel.status, 403);
  assert.equal(tel.data.code, 'DEMO_RESTRICTED');
  process.env.DEMO_ALLOW_TELEPHONY_CHANGES = 'true';
});

test('switching back to the simulator keeps it working, labelled as a simulation', async () => {
  const r = await as('super').put('/telephony-config', { provider: 'simulator' });
  assert.equal(r.status, 200);
  assert.equal(r.data.config.live, false);
  const sp = await as('priya').get('/calls/softphone');
  assert.equal(sp.data.provider.name, 'simulator');
  assert.equal(sp.data.provider.live, false);
});

// Close the MySQL pool last, so the test process can exit.
after(async () => { const { closeDb } = await import('../src/db/index.js'); await closeDb(); });
