// ARIA over Twilio while people call over Exotel (for Exotel accounts without the Voicebot / AgentStream):
//   Option 1: ARIA's own calls go out through Twilio and land in the same CRM.
//   Option 2: an inbound Exotel call nobody answers is dialled to ARIA's Twilio number; ARIA answers it there,
//             linked to the unanswered human call and its lead.
// No network: Twilio's REST API is an axios stub, Exotel webhooks are called directly, the LLM is off.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import axios from 'axios';
import { useTestDatabase } from './helpers/testDb.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'myconnect-aria-twilio-'));
useTestDatabase('aria-twilio');
process.env.RECORDINGS_DIR = path.join(tmp, 'recordings');
process.env.FIREBASE_ENABLED = 'false';
process.env.LLM_API_KEY = '';
process.env.ELEVEN_API_KEY = ''; process.env.ELEVEN_VOICE_ID = '';
process.env.TWILIO_ACCOUNT_SID = `AC${'1'.repeat(32)}`; process.env.TWILIO_AUTH_TOKEN = 'twilio-test-token'; process.env.TWILIO_PHONE_NUMBER = '+15555550100';
process.env.TWILIO_TTS = 'polly';
process.env.NGROK_ENABLED = 'false';
process.env.DEMO_MODE = 'true';
process.env.DEMO_ALLOW_TELEPHONY_CHANGES = 'true';
process.env.TELEPHONY_ENCRYPTION_KEY = 'test-key-0123456789abcdef';
process.env.PUBLIC_URL = 'https://myconnect.example.test';
process.env.EXOTEL_ACCOUNT_SID = 'acct-test'; process.env.EXOTEL_API_KEY = 'key-test'; process.env.EXOTEL_API_TOKEN = 'token-test';
process.env.EXOTEL_WEBHOOK_TOKEN = 'aria-twilio-webhook-token-0123456789';
process.env.EXOTEL_DIAL_WHOM_FORMAT = 'json';
delete process.env.ARIA_TRANSPORT;
process.env.NODE_ENV = 'test';

// ── Fake Twilio REST API ──
const twilioCalls = []; const remote = new Map(); let n = 0;
axios.defaults.adapter = async request => {
  if (!request.url.includes('api.twilio.com')) throw new Error(`unexpected request in test: ${request.url}`);
  if (request.method === 'post' && request.url.endsWith('/Calls.json')) {
    const sid = `CA${String(++n).padStart(32, '0')}`;
    twilioCalls.push(Object.fromEntries(new URLSearchParams(String(request.data))));
    remote.set(sid, { sid, status: 'queued' });
    return { data: remote.get(sid), status: 201, headers: {}, config: request };
  }
  const sid = request.url.split('/').at(-1).replace('.json', '');
  return { data: remote.get(sid) || { sid, status: 'in-progress' }, status: 200, headers: {}, config: request };
};

const { bootstrap } = await import('../src/app.js');
const { getDb } = await import('../src/db/index.js');
const { DEMO_PASSWORD } = await import('../src/db/seed.js');
const exotel = await import('../src/telephony/exotel/service.js');
const { updateTelephonyConfig } = await import('../src/repositories/telephonyConfigRepository.js');
const ov = await import('../src/aria/overflow.js');
exotel._setFetch(async () => new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } }));

const ARIA_NUMBER = '+15555550100';
const EXOPHONE = '+914440001000';
const q = sql => getDb().prepare(sql);
let server, base; const tokens = {};

before(async () => {
  const app = await bootstrap();
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const admin = (await q("SELECT id FROM users WHERE role = 'super_admin' LIMIT 1").get());
  (await updateTelephonyConfig(admin.id, { provider: 'exotel' })); // people call over Exotel
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'superadmin@myconnect.demo', password: DEMO_PASSWORD }) });
  tokens.super = (await r.json()).token;
});
after(() => { ov._resetOverflow(); ov._resetHandoffs(); return new Promise(r => { server.close(r); server.closeAllConnections(); }); });

async function api(method, route, body) {
  const res = await fetch(`${base}/api${route}`, { method, headers: { Authorization: `Bearer ${tokens.super}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, data: ct.includes('json') ? await res.json() : await res.text() };
}
const settings = body => api('PUT', '/telephony-config/aria-overflow', body);
async function exotelHook(route, params) {
  const u = new URL(`${base}/api/telephony/exotel/${route}`);
  u.searchParams.set('t', process.env.EXOTEL_WEBHOOK_TOKEN);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const res = await fetch(u);
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, data: ct.includes('json') ? await res.json() : await res.text() };
}
/** A request signed the way Twilio signs it (HMAC-SHA1 of the public URL and the sorted form fields). */
async function twilioHook(route, body) {
  const url = `${process.env.PUBLIC_URL}/api/twilio${route}`;
  const signature = createHmac('sha1', process.env.TWILIO_AUTH_TOKEN).update(url + Object.keys(body).sort().map(k => k + body[k]).join('')).digest('base64');
  const res = await fetch(`${base}/api/twilio${route}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': signature }, body: new URLSearchParams(body) });
  return { status: res.status, text: await res.text() };
}
const leadFor = () => q("SELECT l.* FROM leads l WHERE l.status NOT IN ('converted','lost','dnd') AND l.assigned_to IS NOT NULL ORDER BY l.name LIMIT 1").get();
const ariaCalls = parentOrLead => q('SELECT * FROM calls WHERE provider = ? AND (parent_call_id = ? OR lead_id = ?) ORDER BY started_at DESC').all('twilio', parentOrLead, parentOrLead);

test('Option 1: the Super Admin sends ARIA\'s calls through Twilio while Exotel stays the provider for people', async () => {
  let v = await api('GET', '/telephony-config/aria-overflow');
  assert.equal(v.status, 200);
  assert.equal(v.data.settings.outboundVia, 'auto');
  assert.equal(v.data.lines.twilio.ready, true);
  assert.equal(v.data.lines.twilio.voiceUrl, 'https://myconnect.example.test/api/twilio/voice');
  assert.equal((await settings({ outboundVia: 'fax' })).status, 400);
  v = await settings({ outboundVia: 'twilio' });
  assert.equal(v.status, 200);
  assert.equal(v.data.lines.outbound, 'twilio');
  const status = await api('GET', '/twilio/status');
  assert.equal(status.data.ariaLine, 'twilio');
  assert.equal(status.data.ready, true);
  assert.ok((await q("SELECT 1 FROM audit_events WHERE action = 'telephony.aria_overflow_changed' AND detail LIKE '%\"outboundVia\":\"twilio\"%'").get()), 'the change is audited');
});

test('Option 1: an ARIA call to a CRM lead goes out over Twilio and its result is written once into the CRM', async () => {
  const lead = (await leadFor());
  const before = twilioCalls.length;
  const r = await api('POST', '/twilio/call', { phone: lead.phone, customerInfo: { name: lead.name, leadId: lead.id } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(twilioCalls.length, before + 1, 'placed through Twilio, not Exotel');
  assert.equal(twilioCalls.at(-1).To, lead.phone);
  assert.equal(twilioCalls.at(-1).From, ARIA_NUMBER);
  const { sessionId } = r.data;
  // Twilio: answered, then completed.
  assert.equal((await twilioHook(`/voice?sid=${sessionId}`, { CallSid: r.data.callSid, CallStatus: 'in-progress' })).status, 200);
  assert.equal((await twilioHook(`/status?sid=${sessionId}`, { CallSid: r.data.callSid, CallStatus: 'completed', CallDuration: '25' })).status, 204);
  await twilioHook(`/status?sid=${sessionId}`, { CallSid: r.data.callSid, CallStatus: 'completed', CallDuration: '25' }); // duplicate
  const rows = (await q('SELECT * FROM calls WHERE provider = ? AND lead_id = ? AND mode = ?').all('twilio', lead.id, 'ai_campaign'));
  assert.equal(rows.length, 1, 'exactly one CRM call');
  assert.equal(rows[0].direction, 'outbound');
  assert.equal(rows[0].central_number_used, ARIA_NUMBER);
  assert.ok((await q("SELECT 1 FROM lead_interactions WHERE lead_id = ? AND call_id = ? AND type = 'ai_call'").get(lead.id, rows[0].id)), 'on the lead timeline');
});

test('Option 2: nobody can answer → dial-whom answers with ARIA\'s Twilio number; ARIA answers, linked to the human call and lead', async () => {
  (await q("UPDATE users SET agent_status = 'offline'").run());
  assert.equal((await settings({ enabled: true, start: '00:00', end: '23:59', via: 'twilio_number', maxConcurrent: 2 })).status, 200);
  const lead = (await leadFor());
  const whom = await exotelHook('dial-whom', { CallSid: 'ex-over-1', CallFrom: lead.phone, CallTo: EXOPHONE });
  assert.equal(whom.status, 200);
  assert.deepEqual(whom.data.destination.numbers, [ARIA_NUMBER]);
  assert.equal(whom.data.fetch_after_attempt, false, 'ARIA is the last attempt');
  const human = (await q("SELECT * FROM calls WHERE provider_call_id = 'ex-over-1'").get());
  assert.equal(human.lead_id, lead.id);
  assert.equal(ov.activeOverflowCount(), 1, 'holds an overflow slot');

  // The Exotel leg reaches the Twilio number. Exotel shows its ExoPhone as the caller ID, not the customer.
  const voice = await twilioHook('/voice', { CallSid: 'CA-in-1', From: EXOPHONE, To: ARIA_NUMBER, Direction: 'inbound', CallStatus: 'ringing' });
  assert.equal(voice.status, 200);
  assert.match(voice.text, /<Gather/, 'ARIA greets and listens');
  const closed = (await q('SELECT * FROM calls WHERE id = ?').get(human.id));
  assert.equal(closed.status, 'missed');
  assert.equal(closed.end_reason, 'overflow_aria');
  assert.equal((await q('SELECT COUNT(*) AS n FROM follow_ups WHERE call_id = ?').get(human.id)).n, 0, 'no missed-call follow-up: ARIA took it');

  // Twilio retries the webhook: still one session.
  assert.match((await twilioHook('/voice', { CallSid: 'CA-in-1', From: EXOPHONE, To: ARIA_NUMBER, Direction: 'inbound', CallStatus: 'in-progress' })).text, /<Gather/);
  // Exotel's Passthru after ARIA's leg: nothing more happens to the human call.
  const pt = await exotelHook('passthru', { CallSid: 'ex-over-1', DialCallStatus: 'completed', DialWhomNumber: ARIA_NUMBER });
  assert.equal(pt.status, 200);
  assert.equal((await q('SELECT status, employee_id FROM calls WHERE id = ?').get(human.id)).status, 'missed');

  // The call ends (the number's status callback has no session id in it).
  assert.equal((await twilioHook('/status', { CallSid: 'CA-in-1', CallStatus: 'completed', CallDuration: '40' })).status, 204);
  const aria = (await q("SELECT * FROM calls WHERE provider = 'twilio' AND parent_call_id = ?").all(human.id));
  assert.equal(aria.length, 1);
  assert.equal(aria[0].mode, 'ai_overflow');
  assert.equal(aria[0].direction, 'inbound');
  assert.equal(aria[0].lead_id, lead.id, 'same lead as the human call');
  assert.equal(aria[0].customer_phone, lead.phone, 'the real caller, not the ExoPhone');
  assert.equal(ov.activeOverflowCount(), 0, 'slot released');
});

test('Option 2: ARIA\'s leg not answered → the normal missed call and exactly one follow-up', async () => {
  (await q("UPDATE users SET agent_status = 'offline'").run());
  const lead = (await leadFor());
  const whom = await exotelHook('dial-whom', { CallSid: 'ex-over-2', CallFrom: lead.phone });
  assert.deepEqual(whom.data.destination.numbers, [ARIA_NUMBER]);
  const again = await exotelHook('dial-whom', { CallSid: 'ex-over-2', CallFrom: lead.phone });
  assert.deepEqual(again.data.destination.numbers, [], 'ARIA is tried once');
  await exotelHook('passthru', { CallSid: 'ex-over-2', DialCallStatus: 'no-answer', DialWhomNumber: ARIA_NUMBER });
  const human = (await q("SELECT * FROM calls WHERE provider_call_id = 'ex-over-2'").get());
  assert.equal(human.status, 'missed');
  assert.equal((await q('SELECT COUNT(*) AS n FROM follow_ups WHERE call_id = ?').get(human.id)).n, 1);
  assert.equal(ov.activeOverflowCount(), 0);
});

test('Option 2: an available employee is still rung first, and the Voicebot route keeps working as before', async () => {
  const lead = (await leadFor());
  (await q("UPDATE users SET agent_status = 'available', phone = '+919800000001' WHERE id = ?").run(lead.assigned_to));
  const whom = await exotelHook('dial-whom', { CallSid: 'ex-over-3', CallFrom: lead.phone });
  assert.deepEqual(whom.data.destination.numbers, ['+919800000001']);
  (await q("UPDATE users SET agent_status = 'offline' WHERE id = ?").run(lead.assigned_to));
  await exotelHook('passthru', { CallSid: 'ex-over-3', DialCallStatus: 'no-answer' });

  assert.equal((await settings({ via: 'agentstream' })).status, 200);
  const w = await exotelHook('dial-whom', { CallSid: 'ex-over-4', CallFrom: '+919811100000' });
  assert.deepEqual(w.data.destination.numbers, [], 'the Voicebot route does not dial the Twilio number');
});

test('a call straight to ARIA\'s Twilio number is refused unless overflow through Twilio is on', async () => {
  assert.equal((await settings({ enabled: false })).status, 200);
  const r = await twilioHook('/voice', { CallSid: 'CA-direct', From: '+919812345678', To: ARIA_NUMBER, Direction: 'inbound' });
  assert.equal(r.status, 200);
  assert.match(r.text, /<Hangup/);
  const forged = await fetch(`${base}/api/twilio/voice`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': 'bad' }, body: 'CallSid=x' });
  assert.equal(forged.status, 403, 'unsigned requests are refused');
});

after(async () => { const { closeDb } = await import('../src/db/index.js'); await closeDb(); });
