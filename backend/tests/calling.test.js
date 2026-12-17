// MY CONNECT — calling hub tests (Business Rules 2, 5–9 and branch isolation for calls).
// Drives real Socket.IO connections: staff softphones and the Customer phone simulator.
// Run: node --test tests/calling.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as connect } from 'socket.io-client';
import { useTestDatabase } from './helpers/testDb.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'myconnect-calls-'));
useTestDatabase('calling');
process.env.RECORDINGS_DIR = path.join(tmp, 'recordings');
process.env.FIREBASE_ENABLED = 'false';
process.env.LLM_API_KEY = ''; process.env.ELEVEN_API_KEY = '';
process.env.TWILIO_ACCOUNT_SID = ''; process.env.TWILIO_AUTH_TOKEN = ''; process.env.TWILIO_PHONE_NUMBER = '';
process.env.DEMO_MODE = 'true';
// These suites reconfigure telephony as the demo Super Admin; the public-demo lock has its own test.
process.env.DEMO_ALLOW_TELEPHONY_CHANGES = 'true';
process.env.TELEPHONY_ENCRYPTION_KEY = 'test-key-0123456789abcdef';
process.env.RING_TIMEOUT_MS = '1500';
process.env.PRESENCE_GRACE_MS = '100';
process.env.TURN_URLS = 'turn:relay.test:3478,turns:relay.test:5349';
process.env.TURN_USERNAME = 'demo'; process.env.TURN_CREDENTIAL = 'secret';

const { bootstrap } = await import('../src/app.js');
const { attachRealtime } = await import('../src/telephony/socket.js');
const { getDb } = await import('../src/db/index.js');
const { DEMO_PASSWORD, CENTRAL_NUMBERS } = await import('../src/db/seed.js');

let server, origin, base;
const tokens = {}; const users = {};
const sockets = [];
const q = sql => getDb().prepare(sql);

async function call(method, route, { token, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(base + route, { method, headers, body: payload });
  const buf = Buffer.from(await res.arrayBuffer());
  let data; try { data = JSON.parse(buf.toString()); } catch { data = buf; }
  return { status: res.status, data, headers: res.headers };
}
const as = who => ({
  get: r => call('GET', r, { token: tokens[who] }),
  post: (r, body) => call('POST', r, { token: tokens[who], body }),
  put: (r, body) => call('PUT', r, { token: tokens[who], body }),
  upload: (r, form) => call('POST', r, { token: tokens[who], form }),
});

/** Resolve on the next `event` matching `pred`; reject after `ms`. */
function next(socket, event, pred = () => true, ms = 4000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { socket.off(event, h); reject(new Error(`timed out waiting for ${event}`)); }, ms);
    function h(data) { if (pred(data)) { clearTimeout(t); socket.off(event, h); resolve(data); } }
    socket.on(event, h);
  });
}
const emit = (socket, event, data) => new Promise(r => socket.emit(event, data, r));

async function agent(who) {
  const s = connect(origin, { auth: { token: tokens[who] }, transports: ['websocket'], forceNew: true });
  sockets.push(s);
  const hello = await next(s, 'hello');
  s.socketId = hello.socketId;
  return s;
}
async function handset(phone, anyNumber = false) {
  const s = connect(`${origin}/customer`, { transports: ['websocket'], forceNew: true });
  sockets.push(s);
  await new Promise(r => s.on('connect', r));
  const r = await emit(s, 'handset:register', { phone, anyNumber });
  assert.equal(r.ok, true, JSON.stringify(r));
  return s;
}
const closeAll = list => list.forEach(s => s.close());
const status = async who => (await q('SELECT agent_status FROM users WHERE id = ?').get(users[who].id)).agent_status;
const wait = ms => new Promise(r => setTimeout(r, ms));
const openLeadOf = who => q(`SELECT * FROM leads WHERE assigned_to = ? AND status IN ('new','contacted','interested','follow_up') ORDER BY name LIMIT 1`).get(users[who].id);

before(async () => {
  const app = await bootstrap();
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  attachRealtime(server);
  origin = `http://127.0.0.1:${server.address().port}`;
  base = `${origin}/api`;
  for (const [k, e] of Object.entries({ super: 'superadmin', chnAdmin: 'chennai.admin', blrAdmin: 'bengaluru.admin', chnTl: 'chennai.tl', priya: 'priya', arjun: 'arjun', rohan: 'rohan' })) {
    const r = await call('POST', '/auth/login', { body: { email: `${e}@myconnect.demo`, password: DEMO_PASSWORD } });
    assert.equal(r.status, 200);
    tokens[k] = r.data.token; users[k] = r.data.user;
  }
});

after(async () => {
  closeAll(sockets);
  await new Promise(r => { server.close(r); server.closeAllConnections(); });
  process.exit(0); // socket.io keeps handles alive
});

test('staff sockets need a valid session', async () => {
  const s = connect(origin, { auth: { token: 'nope' }, transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.push(s);
  const err = await next(s, 'connect_error');
  assert.equal(err.message, 'UNAUTHENTICATED');
});

let recordedCallId;
test('both ends of a call get the STUN and TURN servers when they connect', async () => {
  const s = connect(origin, { auth: { token: tokens.priya }, transports: ['websocket'], forceNew: true });
  const c = connect(`${origin}/customer`, { transports: ['websocket'], forceNew: true });
  sockets.push(s, c);
  const [hello, cfg] = await Promise.all([next(s, 'hello'), next(c, 'rtc:config')]);
  for (const list of [hello.iceServers, cfg.iceServers]) {
    assert.ok(list.some(x => [].concat(x.urls).some(u => u.startsWith('stun:'))));
    const turn = list.find(x => [].concat(x.urls).includes('turn:relay.test:3478'));
    assert.deepEqual([turn.username, turn.credential], ['demo', 'secret']);
  }
  closeAll([s, c]);
});

test('outbound click-to-call uses the central outgoing number and ends in a mandatory disposition (Rules 2, 8, 9)', async () => {
  const priya = await agent('priya');
  const phone = await handset('+919000000001', true);
  assert.equal((await as('priya').put('/auth/me/agent-status', { status: 'available' })).status, 200);
  const lead = (await openLeadOf('priya'));

  const ringing = next(phone, 'call:incoming');
  const dial = await as('priya').post('/calls/dial', { leadId: lead.id, socketId: priya.socketId });
  assert.equal(dial.status, 201, JSON.stringify(dial.data));
  assert.equal(dial.data.call.centralNumber, CENTRAL_NUMBERS.outgoingNumber);
  assert.equal((await status('priya')), 'ringing');
  const inc = await ringing;
  assert.equal(inc.from, CENTRAL_NUMBERS.outgoingNumber, 'customer sees the central outgoing number as caller ID');

  const connected = next(priya, 'call:connected');
  assert.equal((await emit(phone, 'customer:answer', { callId: inc.callId })).ok, true);
  const c = await connected;
  assert.equal(c.socketId, priya.socketId);
  assert.equal((await status('priya')), 'on_call');
  await wait(1100); // a call that lasts at least a second

  const ended = next(priya, 'call:ended');
  const phoneEnded = next(phone, 'call:ended');
  assert.equal((await emit(priya, 'call:hangup', { callId: inc.callId })).ok, true);
  const e = await ended; await phoneEnded;
  assert.equal(e.call.status, 'completed');
  assert.equal(e.call.dispositionStatus, 'awaiting_disposition');
  assert.ok(e.call.durationSec >= 1);
  assert.equal((await status('priya')), 'wrap_up');
  recordedCallId = inc.callId;

  // Rule 8: nothing else happens until the disposition is filed — and it survives a reload.
  const again = await as('priya').post('/calls/dial', { leadId: lead.id, socketId: priya.socketId });
  assert.equal(again.status, 409); assert.equal(again.data.code, 'DISPOSITION_PENDING');
  assert.equal((await as('priya').put('/auth/me/agent-status', { status: 'available' })).status, 409);
  const sp = await as('priya').get('/calls/softphone');
  assert.equal(sp.data.pending.length, 1);
  assert.equal(sp.data.pending[0].id, inc.callId);

  // Validation: an answered call can't be "no answer"; a callback needs a time.
  assert.equal((await as('priya').post(`/calls/${inc.callId}/disposition`, { disposition: 'no_answer' })).status, 400);
  assert.equal((await as('priya').post(`/calls/${inc.callId}/disposition`, { disposition: 'callback_requested' })).status, 400);
  assert.equal((await as('arjun').post(`/calls/${inc.callId}/disposition`, { disposition: 'interested' })).status, 404, 'only the employee on the call files it');

  const when = new Date(Date.now() + 2 * 86400000).toISOString();
  const d = await as('priya').post(`/calls/${inc.callId}/disposition`, { disposition: 'callback_requested', notes: 'Wants pricing on Friday', followUpAt: when, followUpPurpose: 'Send pricing' });
  assert.equal(d.status, 200, JSON.stringify(d.data));
  assert.equal(d.data.remaining, 0);

  // Rule 9: the CRM now has the outcome.
  const after = (await q('SELECT * FROM leads WHERE id = ?').get(lead.id));
  assert.equal(after.status, nextStatus(lead.status));
  assert.ok(after.last_call_at);
  const interaction = (await q(`SELECT * FROM lead_interactions WHERE call_id = ? AND type = 'outbound_call'`).get(inc.callId));
  assert.equal(interaction.disposition, 'callback_requested');
  assert.equal(interaction.notes, 'Wants pricing on Friday');
  const fu = (await q('SELECT * FROM follow_ups WHERE id = ?').get(d.data.followUpId));
  assert.equal(fu.status, 'pending'); assert.equal(fu.employee_id, users.priya.id); assert.equal(fu.call_id, inc.callId);
  assert.equal((await status('priya')), 'available');
  assert.equal((await as('priya').post(`/calls/${inc.callId}/disposition`, { disposition: 'interested' })).status, 409);
  closeAll([priya, phone]);
  await wait(300);
});
const nextStatus = s => (['converted', 'dnd'].includes(s) ? s : s === 'lost' ? 'follow_up' : ({ new: 'follow_up', contacted: 'follow_up', interested: 'follow_up', follow_up: 'follow_up' })[s]);

test('recordings: saved automatically, playable only by administrators of the branch (Rules 5–7)', async () => {
  const form = () => { const f = new FormData(); f.append('audio', new Blob([Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(2044, 7)])], { type: 'audio/webm;codecs=opus' }), 'call.webm'); return f; };
  assert.equal((await as('arjun').upload(`/calls/${recordedCallId}/recording`, form())).status, 404, 'only the call\'s own softphone uploads');
  const up = await as('priya').upload(`/calls/${recordedCallId}/recording`, form());
  assert.equal(up.status, 201, JSON.stringify(up.data));
  assert.equal((await as('priya').upload(`/calls/${recordedCallId}/recording`, form())).status, 409);

  // Rule 6: employees never get a recording, or even its metadata.
  const denied = await as('priya').get(`/calls/${recordedCallId}/recording`);
  assert.equal(denied.status, 403); assert.equal(denied.data.code, 'RECORDING_FORBIDDEN');
  assert.equal((await as('chnTl').get(`/calls/${recordedCallId}/recording`)).status, 403, 'team leaders are not administrators');
  assert.equal((await as('priya').get(`/calls/${recordedCallId}`)).data.call.recording, undefined);
  assert.equal((await as('priya').get('/recordings')).status, 403);
  assert.ok((await q(`SELECT 1 FROM audit_events WHERE action = 'recording.denied' AND entity_id = ? AND actor_id = ?`).get(recordedCallId, users.priya.id)));

  // Rule 7 + 10: the Chennai admin can play it; Bengaluru's admin can't even find it.
  assert.equal((await as('blrAdmin').get(`/calls/${recordedCallId}/recording`)).status, 404);
  const play = await as('chnAdmin').get(`/calls/${recordedCallId}/recording`);
  assert.equal(play.status, 200);
  assert.equal(play.headers.get('content-type'), 'audio/webm');
  assert.equal(play.data.length, 2048);
  assert.equal((await as('super').get(`/calls/${recordedCallId}/recording`)).status, 200);
  assert.ok((await q(`SELECT 1 FROM audit_events WHERE action = 'recording.played' AND entity_id = ? AND actor_id = ?`).get(recordedCallId, users.chnAdmin.id)));
  const vault = await as('chnAdmin').get('/recordings');
  assert.ok(vault.data.items.some(c => c.id === recordedCallId && c.recording?.sizeBytes === 2048));
  assert.equal((await as('blrAdmin').get('/recordings')).data.items.some(c => c.id === recordedCallId), false);
});

test('inbound: extension routing, reject falls back to round-robin, cold transfer within the branch', async () => {
  const priya = await agent('priya');
  const arjun = await agent('arjun');
  const rohan = await agent('rohan'); // Bengaluru
  for (const who of ['priya', 'arjun', 'rohan']) assert.equal((await as(who).put('/auth/me/agent-status', { status: 'available' })).status, 200);
  const phone = await handset('+919000000002');

  // The customer keys Arjun's extension.
  const arjunRings = next(arjun, 'call:incoming');
  const dialed = await emit(phone, 'customer:dial', { extension: users.arjun.extension });
  assert.equal(dialed.ok, true, JSON.stringify(dialed));
  const ring1 = await arjunRings;
  assert.equal(ring1.call.dialedExtension, users.arjun.extension);
  assert.equal(ring1.call.centralNumber, CENTRAL_NUMBERS.incomingNumber);
  assert.equal((await status('arjun')), 'ringing');

  // Arjun declines → the next available Chennai agent (Priya) rings, never Bengaluru's Rohan.
  let rohanRang = false; rohan.on('call:incoming', () => { rohanRang = true; });
  const priyaRings = next(priya, 'call:incoming');
  await emit(arjun, 'call:reject', { callId: dialed.callId });
  const ring2 = await priyaRings;
  assert.equal(ring2.call.id, dialed.callId);
  assert.equal((await status('arjun')), 'available');

  const phoneConnected = next(phone, 'call:connected');
  assert.equal((await emit(priya, 'call:accept', { callId: dialed.callId })).ok, true);
  assert.equal((await phoneConnected).extension, users.priya.extension);

  // Cold transfer: not across branches, yes within.
  const cross = await as('priya').post(`/calls/${dialed.callId}/transfer`, { extension: users.rohan.extension });
  assert.equal(cross.status, 403); assert.equal(cross.data.code, 'CROSS_BRANCH_TRANSFER');
  const priyaEnded = next(priya, 'call:ended');
  const arjunRings2 = next(arjun, 'call:incoming');
  const transferring = next(phone, 'call:transferring');
  const t = await as('priya').post(`/calls/${dialed.callId}/transfer`, { extension: users.arjun.extension });
  assert.equal(t.status, 200, JSON.stringify(t.data));
  const pe = await priyaEnded;
  assert.equal(pe.call.status, 'transferred');
  assert.equal(pe.call.dispositionStatus, 'awaiting_disposition');
  const ring3 = await arjunRings2;
  assert.equal(ring3.transferredBy, users.priya.name);
  assert.equal(ring3.call.transferredFromCallId, dialed.callId);
  assert.equal((await transferring).callId, t.data.callId);

  const connected2 = next(phone, 'call:connected');
  assert.equal((await emit(arjun, 'call:accept', { callId: t.data.callId })).ok, true);
  await connected2;
  const arjunEnded = next(arjun, 'call:ended');
  await emit(phone, 'customer:hangup', { callId: t.data.callId });
  const ae = await arjunEnded;
  assert.equal(ae.call.status, 'completed');
  assert.equal(ae.call.dispositionStatus, 'awaiting_disposition');
  assert.equal(rohanRang, false, 'Bengaluru was never offered a Chennai call');

  // Both legs file dispositions; the unknown caller becomes a Chennai lead (Rule 9).
  assert.equal((await as('priya').post(`/calls/${dialed.callId}/disposition`, { disposition: 'information_shared', leadName: 'Walk-in caller' })).status, 200);
  const d2 = await as('arjun').post(`/calls/${t.data.callId}/disposition`, { disposition: 'interested' });
  assert.equal(d2.status, 200);
  const lead = (await q('SELECT * FROM leads WHERE phone = ?').get('+919000000002'));
  assert.equal(lead.branch_id, users.priya.branchId);
  assert.equal(lead.source, 'inbound_call');
  assert.equal(lead.name, 'Walk-in caller');
  assert.equal(lead.status, 'interested');
  assert.equal((await q('SELECT COUNT(*) AS n FROM lead_interactions WHERE lead_id = ? AND type = ?').get(lead.id, 'transfer')).n, 0, 'transfer logged before the lead existed');
  closeAll([priya, arjun, rohan, phone]);
  await wait(300);
});

test('inbound with nobody available becomes a missed call with an automatic call-back follow-up', async () => {
  const priya = await agent('priya');
  assert.equal((await as('priya').put('/auth/me/agent-status', { status: 'break' })).status, 200);
  const phone = await handset('+919000000003');
  const ended = next(phone, 'call:ended');
  const r = await emit(phone, 'customer:dial', { extension: users.priya.extension });
  assert.equal(r.ok, true);
  const e = await ended;
  assert.equal(e.reason, 'missed');
  const callRow = (await q('SELECT * FROM calls WHERE id = ?').get(r.callId));
  assert.equal(callRow.status, 'missed');
  assert.equal(callRow.disposition_status, 'not_required');
  assert.equal(callRow.employee_id, users.priya.id, 'missed call belongs to the extension the caller asked for');
  const fu = (await q('SELECT * FROM follow_ups WHERE call_id = ?').get(r.callId));
  assert.equal(fu.employee_id, users.priya.id);
  assert.equal(fu.status, 'pending');
  assert.match(fu.purpose, /missed/i);
  closeAll([priya, phone]);
  await wait(300);
});

test('a page reload mid-call ends the call into wrap-up; the disposition is still owed (Rule 8)', async () => {
  const priya = await agent('priya');
  assert.equal((await as('priya').put('/auth/me/agent-status', { status: 'available' })).status, 200);
  const phone = await handset('+919000000004', true);
  const ringing = next(phone, 'call:incoming');
  const dial = await as('priya').post('/calls/dial', { phone: '+91 90000 00004', socketId: priya.socketId });
  assert.equal(dial.status, 201, JSON.stringify(dial.data));
  const inc = await ringing;
  const connected = next(priya, 'call:connected');
  await emit(phone, 'customer:answer', { callId: inc.callId });
  await connected;
  const phoneEnded = next(phone, 'call:ended');
  priya.close();
  await phoneEnded;
  assert.equal((await status('priya')), 'wrap_up');
  const priya2 = await agent('priya');
  const sp = await as('priya').get('/calls/softphone');
  assert.equal(sp.data.live, null);
  assert.deepEqual(sp.data.pending.map(c => c.id), [inc.callId]);
  // An unanswered outbound call needs one of the not-connected dispositions.
  assert.equal((await as('priya').post(`/calls/${inc.callId}/disposition`, { disposition: 'not_interested', leadName: 'Test Person' })).status, 200);
  closeAll([priya2, phone]);
  await wait(300);
});

test('unanswered outbound call times out to "no answer" and still requires a disposition', async () => {
  const priya = await agent('priya');
  assert.equal((await as('priya').put('/auth/me/agent-status', { status: 'available' })).status, 200);
  const ended = next(priya, 'call:ended', () => true, 5000);
  const dial = await as('priya').post('/calls/dial', { phone: '+919000000099', socketId: priya.socketId });
  assert.equal(dial.status, 201);
  const e = await ended;
  assert.equal(e.call.status, 'missed');
  assert.equal(e.call.suggestedDisposition, 'no_answer');
  assert.equal((await as('priya').post(`/calls/${dial.data.call.id}/disposition`, { disposition: 'interested' })).status, 400, 'not answered → no connected disposition');
  assert.equal((await as('priya').post(`/calls/${dial.data.call.id}/disposition`, { disposition: 'no_answer', leadName: 'Cold number' })).status, 200);
  closeAll([priya]);
  await wait(300);
});

test('guards: DND leads, softphone required, supervisors-only live board, branch-scoped call log', async () => {
  const priya = await agent('priya');
  const dnd = (await q(`SELECT * FROM leads WHERE assigned_to = ? AND status = 'dnd' LIMIT 1`).get(users.priya.id))
    || (await (async () => { const l = (await openLeadOf('priya')); (await q(`UPDATE leads SET status = 'dnd' WHERE id = ?`).run(l.id)); return { ...l, status: 'dnd' }; })());
  const r = await as('priya').post('/calls/dial', { leadId: dnd.id, socketId: priya.socketId });
  assert.equal(r.status, 409); assert.equal(r.data.code, 'LEAD_DND');
  assert.equal((await as('priya').post('/calls/dial', { leadId: (await openLeadOf('priya')).id, socketId: 'someone-elses' })).data.code, 'SOFTPHONE_OFFLINE');
  const blrLead = (await q(`SELECT id FROM leads WHERE branch_id = ? LIMIT 1`).get(users.rohan.branchId));
  assert.equal((await as('priya').post('/calls/dial', { leadId: blrLead.id, socketId: priya.socketId })).status, 404, 'cannot dial another branch\'s lead');
  assert.equal((await as('priya').get('/calls/live')).status, 403);
  assert.equal((await as('chnTl').get('/calls/live')).status, 200);

  const mine = await as('priya').get('/calls?pageSize=100');
  assert.ok(mine.data.items.length > 0);
  assert.ok(mine.data.items.every(c => c.employeeId === users.priya.id));
  const blr = await as('blrAdmin').get('/calls?pageSize=200');
  assert.ok(blr.data.items.every(c => c.branchId === users.blrAdmin.branchId));
  assert.equal((await as('blrAdmin').get(`/calls/${recordedCallId}`)).status, 404);
  closeAll([priya]);
});

test('inbound: a customer whose person is on leave rings that person\'s team leader first, never the person on leave', async () => {
  (await q("UPDATE calls SET disposition_status = 'done' WHERE disposition_status = 'awaiting_disposition'").run());
  const priya = await agent('priya');
  const arjun = await agent('arjun');
  const meena = await agent('chnTl');
  for (const who of ['priya', 'arjun', 'chnTl']) assert.equal((await as(who).put('/auth/me/agent-status', { status: 'available' })).status, 200);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  assert.equal((await as('priya').put('/auth/me/leave', { until: day })).status, 200);
  (await q("UPDATE users SET agent_status = 'available' WHERE id = ?").run(users.priya.id)); // even if marked Available by mistake
  const lead = (await openLeadOf('priya'));
  (await q("UPDATE leads SET status = 'contacted' WHERE id = ?").run(lead.id));
  const phone = await handset(lead.phone);
  let priyaRang = false; priya.on('call:incoming', () => { priyaRang = true; });
  const meenaRings = next(meena, 'call:incoming');
  const dialed = await emit(phone, 'customer:dial', {});
  assert.equal(dialed.ok, true, JSON.stringify(dialed));
  const ring = await meenaRings;
  assert.equal(ring.call.leadId, lead.id, 'the call carries the lead, so the brief can be shown');
  assert.equal(priyaRang, false);
  await emit(phone, 'customer:hangup', { callId: dialed.callId });
  await wait(300);
  assert.equal(priyaRang, false, 'the person on leave was never rung');
  assert.equal((await as('priya').put('/auth/me/leave', { until: null })).status, 200);
  for (const who of ['priya', 'arjun', 'chnTl']) await as(who).put('/auth/me/agent-status', { status: 'offline' });
  closeAll([priya, arjun, meena, phone]);
  await wait(300);
});

test('call menu: only the Super Admin sets it, and bad menus are refused with a clear reason', async () => {
  assert.equal((await as('super').get('/telephony-config/call-menu')).data.menu.enabled, false, 'off until set up');
  assert.equal((await as('chnAdmin').put('/telephony-config/call-menu', { enabled: true, options: [] })).status, 403);
  const bad = async (options, re) => {
    const r = await as('super').put('/telephony-config/call-menu', { enabled: true, options });
    assert.equal(r.status, 400, JSON.stringify(options)); assert.match(r.data.error, re);
  };
  await bad([], /at least one option/);
  await bad([{ key: '0', userId: users.priya.id }], /key from 1 to 9/);
  await bad([{ key: '1', userId: users.priya.id }, { key: '1', userId: users.arjun.id }], /used twice/);
  await bad([{ key: '1' }], /one person or one department/);
  await bad([{ key: '1', userId: users.priya.id, departmentId: 'x' }], /one person or one department/);
  await bad([{ key: '1', userId: 'nobody' }], /not an active user/);
  await bad([{ key: '1', userId: users.super.id }], /employee, team leader or branch admin/);
  await bad([{ key: '1', userId: users.priya.id, label: 'Priya <script>' }], /simple punctuation/);
  assert.equal((await as('super').put('/telephony-config/call-menu', { enabled: true, options: [{ key: '1', userId: users.priya.id, extra: 1 }] })).status, 400, 'unknown fields');
  assert.equal((await as('super').get('/telephony-config/call-menu')).data.menu.enabled, false, 'nothing was saved');
});

test('call menu: "press 1 for Priya, press 2 for Sales" rings that person or department first, then falls back as usual', async () => {
  (await q("UPDATE calls SET disposition_status = 'done' WHERE disposition_status = 'awaiting_disposition'").run());
  const dept = await as('super').post('/departments', { name: 'Sales desk' });
  assert.equal(dept.status, 201, JSON.stringify(dept.data));
  (await q('UPDATE users SET department_id = ? WHERE id = ?').run(dept.data.department.id, users.arjun.id));
  const saved = await as('super').put('/telephony-config/call-menu', { enabled: true, options: [{ key: '2', departmentId: dept.data.department.id, label: 'Sales' }, { key: '1', userId: users.priya.id }] });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.deepEqual(saved.data.menu.options.map(o => [o.key, o.label]), [['1', 'Priya'], ['2', 'Sales']], 'sorted, label defaults to the first name');
  // The public customer page gets the greeting and labels only.
  const sb = await call('GET', '/auth/switchboard');
  assert.equal(sb.data.callMenu.greeting, 'Welcome to MY CONNECT. Press 1 for Priya. Press 2 for Sales. Or stay on the line and we will connect you.');
  assert.deepEqual(sb.data.callMenu.options, [{ key: '1', label: 'Priya' }, { key: '2', label: 'Sales' }]);

  const priya = await agent('priya');
  const arjun = await agent('arjun');
  const meena = await agent('chnTl');
  for (const who of ['priya', 'arjun', 'chnTl']) assert.equal((await as(who).put('/auth/me/agent-status', { status: 'available' })).status, 200);
  const phone = await handset('+919000000077');

  // Press 1: Priya rings first, and her call panel says what the caller asked for.
  const priyaRings = next(priya, 'call:incoming');
  const one = await emit(phone, 'customer:dial', { menuKey: '1' });
  assert.equal(one.ok, true, JSON.stringify(one));
  const ring1 = await priyaRings;
  assert.equal(ring1.call.menuKey, '1');
  assert.equal(ring1.call.menuLabel, 'Priya');
  assert.equal(ring1.call.dialedExtension, null);
  await emit(phone, 'customer:hangup', { callId: one.callId });
  await wait(300);
  assert.equal((await q('SELECT menu_key, menu_label FROM calls WHERE id = ?').get(one.callId)).menu_label, 'Priya', 'kept on the call record');

  // Press 2: the Sales department's free person (Arjun) rings first.
  const arjunRings = next(arjun, 'call:incoming');
  const two = await emit(phone, 'customer:dial', { menuKey: '2' });
  assert.equal((await arjunRings).call.menuLabel, 'Sales');
  await emit(phone, 'customer:hangup', { callId: two.callId });
  await wait(300);

  // Press 1 while Priya is on a break: the caller is told, and someone else is rung (never left hanging).
  await as('priya').put('/auth/me/agent-status', { status: 'break' });
  const told = next(phone, 'call:status', m => /Priya/.test(m.message || ''));
  let priyaRang = false; priya.on('call:incoming', () => { priyaRang = true; });
  const otherRings = Promise.race([next(arjun, 'call:incoming'), next(meena, 'call:incoming')]);
  const three = await emit(phone, 'customer:dial', { menuKey: '1' });
  assert.match((await told).message, /^Priya is not available right now. Connecting you to the next available person/);
  assert.equal((await otherRings).call.menuKey, '1', 'whoever covers still sees what the caller asked for');
  assert.equal(priyaRang, false);
  await emit(phone, 'customer:hangup', { callId: three.callId });
  await wait(300);

  // Menu off: a pressed key means nothing; the call connects as usual.
  assert.equal((await as('super').put('/telephony-config/call-menu', { enabled: false })).status, 200);
  assert.equal((await call('GET', '/auth/switchboard')).data.callMenu.enabled, false);
  const four = await emit(phone, 'customer:dial', { menuKey: '1' });
  assert.equal(four.ok, true);
  await wait(200);
  assert.equal((await q('SELECT menu_key FROM calls WHERE id = ?').get(four.callId)).menu_key, null);
  await emit(phone, 'customer:hangup', { callId: four.callId });
  await wait(300);
  for (const who of ['priya', 'arjun', 'chnTl']) await as(who).put('/auth/me/agent-status', { status: 'offline' });
  (await q('UPDATE users SET department_id = NULL WHERE id = ?').run(users.arjun.id));
  closeAll([priya, arjun, meena, phone]);
  await wait(300);
});

// Close the MySQL pool last, so the test process can exit.
after(async () => { const { closeDb } = await import('../src/db/index.js'); await closeDb(); });
