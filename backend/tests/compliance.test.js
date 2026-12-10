// MY CONNECT — Phase 8: Compliance Centre and enterprise hardening.
// The Do Not Call list is checked on the server for every outbound path (manual dial, Exotel Connect and
// AgentStream, Twilio, ARIA campaigns); consent, policy, retention, alerts, the ARIA review queue and the
// audit export are checked for roles, branch scope and audit entries. No network: providers are stubbed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { useTestDatabase } from './helpers/testDb.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'myconnect-compliance-'));
useTestDatabase('compliance');
process.env.RECORDINGS_DIR = path.join(tmp, 'recordings');
process.env.FIREBASE_ENABLED = 'false';
process.env.LLM_API_KEY = ''; process.env.ELEVEN_API_KEY = '';
process.env.TWILIO_ACCOUNT_SID = ''; process.env.TWILIO_AUTH_TOKEN = ''; process.env.TWILIO_PHONE_NUMBER = '';
process.env.DEMO_MODE = 'true';
process.env.TELEPHONY_ENCRYPTION_KEY = 'test-key-0123456789abcdef';

const { bootstrap } = await import('../src/app.js');
const { getDb, newId } = await import('../src/db/index.js');
const { DEMO_PASSWORD } = await import('../src/db/seed.js');
const { buildScope } = await import('../src/auth/scope.js');
const { prepareOutbound } = await import('../src/telephony/callService.js');
const { isSuppressed, suppressionFor } = await import('../src/compliance/suppression.js');
const { isDoNotCall } = await import('../src/services/contactService.js');
const { createOutboundCall } = await import('../src/services/twilioService.js');
const exotel = await import('../src/telephony/exotel/service.js');
const { leadBlock } = await import('../src/aria/campaignCrm.js');
const { generateOpeningGreeting } = await import('../src/services/conversationService.js');
const { recordingsDir } = await import('../src/repositories/callRepository.js');

let server, base;
const tokens = {}; const users = {};
const q = sql => getDb().prepare(sql);
async function req(who, route, { method = 'GET', body } = {}) {
  const headers = { Authorization: `Bearer ${tokens[who]}` };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + route, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  return { status: res.status, data, headers: res.headers };
}
let chn, blr; let n = 0;
const phoneNo = () => `+9191${String(Date.now() % 1e4).padStart(4, '0')}${String(++n).padStart(4, '0')}`;
async function lead({ branch = chn, status = 'contacted', phone = phoneNo(), owner = null } = {}) {
  const id = newId();
  (await q(`INSERT INTO leads (id, branch_id, assigned_to, name, phone, source, status, priority) VALUES (?, ?, ?, ?, ?, 'manual', ?, 'warm')`).run(id, branch, owner, `Compliance lead ${n}`, phone, status));
  return q('SELECT * FROM leads WHERE id = ?').get(id);
}
const lastAudit = action => q('SELECT * FROM audit_events WHERE action = ? ORDER BY seq DESC LIMIT 1').get(action);

before(async () => {
  const app = await bootstrap();
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [k, e] of Object.entries({ super: 'superadmin', chnAdmin: 'chennai.admin', blrAdmin: 'bengaluru.admin', priya: 'priya' })) {
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${e}@myconnect.demo`, password: DEMO_PASSWORD }) });
    const d = await r.json(); tokens[k] = d.token; users[k] = d.user;
  }
  chn = (await q("SELECT id FROM branches WHERE code = 'CHN-01'").get()).id;
  blr = (await q("SELECT id FROM branches WHERE code = 'BLR-01'").get()).id;
});
after(() => new Promise(r => { server.close(r); server.closeAllConnections(); }));

test('marking a lead Do Not Call puts its number on the central list, and reopening the lead does not take it off', async () => {
  const l = (await lead());
  assert.equal((await isSuppressed(l.phone)), false);
  assert.equal((await req('super', `/leads/${l.id}`, { method: 'PATCH', body: { status: 'dnd' } })).status, 200);
  const row = (await q('SELECT * FROM suppression_list WHERE phone = ?').get(l.phone));
  assert.equal(row.source, 'lead_dnd'); assert.equal(row.lead_id, l.id); assert.equal(row.removed_at, null);
  assert.equal((await req('super', `/leads/${l.id}`, { method: 'PATCH', body: { status: 'contacted' } })).status, 200);
  assert.equal((await isSuppressed(l.phone)), true, 'still blocked until a Super Admin removes it');
});

test('manual dialling is blocked for a number marked Do Not Call in another branch, and the attempt is audited without the full number', async () => {
  const phone = phoneNo();
  (await lead({ branch: blr, status: 'dnd', phone }));
  const here = (await lead({ branch: chn, phone }));
  const sup = users.super;
  await assert.rejects(() => prepareOutbound(sup, buildScope(sup), { leadId: here.id }), e => e.status === 409 && e.code === 'DND_BLOCKED');
  await assert.rejects(() => prepareOutbound(sup, buildScope(sup), { phone }), e => e.code === 'DND_BLOCKED' || e.code === 'LEAD_DND');
  const a = (await lastAudit('compliance.dnd_blocked'));
  assert.equal(JSON.parse(a.detail).path, 'manual');
  assert.ok(!a.detail.includes(phone) && !String(a.entity_id).includes(phone), 'the audit log masks the number');
  const open = (await lead({ branch: chn }));
  assert.equal((await prepareOutbound(sup, buildScope(sup), { leadId: open.id })).customerPhone, open.phone, 'other numbers still dial');
});

test('the providers refuse Do Not Call numbers too: Twilio and both Exotel call types, before any network request', async () => {
  const phone = phoneNo();
  (await lead({ status: 'dnd', phone }));
  await assert.rejects(createOutboundCall(phone, 'sess-x'), e => e.code === 'DND_BLOCKED');
  const telephony = await import('../src/repositories/telephonyConfigRepository.js');
  (await telephony.updateTelephonyConfig(users.super.id, { provider: 'exotel', credentials: { accountSid: 'acme1', apiKey: 'key-abcdef123456', apiToken: 'tok-secret-777', subdomain: 'api.in.exotel.com' } }));
  let hits = 0;
  exotel._setFetch(async () => { hits++; return new Response('{}', { status: 500 }); });
  const api = (await exotel.ariaExotelClient());
  await assert.rejects(() => api.connect({ from: '+919999900001', to: phone, callerId: '+914400000000' }), e => e.code === 'DND_BLOCKED');
  await assert.rejects(() => api.connectStream({ from: phone, callerId: '+914400000000', streamUrl: 'wss://x' }), e => e.code === 'DND_BLOCKED');
  assert.equal(hits, 0);
  (await telephony.updateTelephonyConfig(users.super.id, { provider: 'simulator' }));
});

test('anyone can add a number; the list is branch-scoped; only a Super Admin can remove one, with a reason', async () => {
  const l = (await lead({ branch: chn }));
  const add = await req('chnAdmin', '/compliance/suppression', { method: 'POST', body: { leadId: l.id, reason: 'Asked on WhatsApp not to be called' } });
  assert.equal(add.status, 201); assert.equal(add.data.added, true);
  assert.equal((await req('chnAdmin', '/compliance/suppression', { method: 'POST', body: { phone: l.phone } })).data.alreadyListed, true);
  assert.equal(await isDoNotCall(l.phone), true, 'ARIA campaigns and callbacks read the same list');
  assert.equal((await req('priya', `/compliance/suppression/check?phone=${encodeURIComponent(l.phone)}`)).data.suppressed, true);
  assert.equal((await req('priya', '/compliance/suppression')).status, 403);
  assert.ok((await req('chnAdmin', '/compliance/suppression')).data.entries.some(e => e.phone === l.phone));
  assert.ok(!(await req('blrAdmin', '/compliance/suppression')).data.entries.some(e => e.phone === l.phone), 'another branch does not see it');

  assert.equal((await req('chnAdmin', '/compliance/suppression/remove', { method: 'POST', body: { phone: l.phone, reason: 'Customer agreed again' } })).status, 403);
  assert.equal((await req('super', '/compliance/suppression/remove', { method: 'POST', body: { phone: l.phone } })).status, 400);
  const ok = await req('super', '/compliance/suppression/remove', { method: 'POST', body: { phone: l.phone, reason: 'Customer signed a new consent form' } });
  assert.equal(ok.status, 200);
  assert.equal((await isSuppressed(l.phone)), false);
  assert.equal((await lastAudit('compliance.dnd_removed')).actor_id, users.super.id);

  const d = (await lead({ status: 'dnd' }));
  const still = await req('super', '/compliance/suppression/remove', { method: 'POST', body: { phone: d.phone, reason: 'Trying to remove it' } });
  assert.equal(still.status, 409); assert.equal(still.data.code, 'LEAD_STILL_DND');
});

test('consent: the latest record wins, withdrawing consent to calls blocks the number, and employees record it only from a lead they can see', async () => {
  const l = (await lead({ branch: chn, owner: users.priya.id }));
  const g = await req('priya', '/compliance/consents', { method: 'POST', body: { leadId: l.id, purpose: 'calls', status: 'granted', source: 'verbal_on_call', evidence: 'Said yes on the call' } });
  assert.equal(g.status, 201);
  let s = await req('priya', `/compliance/consents?leadId=${l.id}`);
  assert.equal(s.data.state.calls, 'granted'); assert.equal(s.data.history.length, 1);
  assert.equal((await req('priya', '/compliance/consents', { method: 'POST', body: { phone: l.phone, purpose: 'calls', status: 'granted', source: 'other' } })).status, 403);
  assert.equal((await req('priya', '/compliance/consents', { method: 'POST', body: { leadId: l.id, purpose: 'calls', status: 'granted', source: 'other', capturedAt: new Date(Date.now() + 86400000).toISOString() } })).status, 400);
  const blrLead = (await lead({ branch: blr }));
  assert.equal((await req('chnAdmin', '/compliance/consents', { method: 'POST', body: { leadId: blrLead.id, purpose: 'calls', status: 'granted', source: 'other' } })).status, 404);

  const w = await req('priya', '/compliance/consents', { method: 'POST', body: { leadId: l.id, purpose: 'calls', status: 'withdrawn', source: 'verbal_on_call' } });
  assert.equal(w.data.suppressed, true);
  s = await req('priya', `/compliance/consents?leadId=${l.id}`);
  assert.equal(s.data.state.calls, 'withdrawn');
  assert.equal((await suppressionFor(l.phone)).source, 'consent_withdrawn');
  assert.equal(JSON.parse((await lastAudit('compliance.consent_recorded')).detail).addedToDnd, true);
});

test('policy: Super Admin only, validated, audited; consent-only campaigns and the spoken recording notice follow it', async () => {
  assert.equal((await req('chnAdmin', '/compliance/policy')).status, 200);
  assert.equal((await req('chnAdmin', '/compliance/policy', { method: 'PUT', body: { consent: { requireForCampaigns: true } } })).status, 403);
  assert.equal((await req('super', '/compliance/policy', { method: 'PUT', body: { retention: { recordingDays: 2 } } })).status, 400);
  assert.equal((await req('super', '/compliance/policy', { method: 'PUT', body: { retention: { autoPurge: true } } })).status, 400, 'needs a number of days first');
  assert.equal((await req('super', '/compliance/policy', { method: 'PUT', body: { whatever: 1 } })).status, 400);

  const l = (await lead());
  assert.equal((await leadBlock({ leadId: l.id, phone: l.phone })), null);
  const on = await req('super', '/compliance/policy', { method: 'PUT', body: { consent: { requireForCampaigns: true }, recordingNotice: { enabled: true, text: 'This call is recorded for quality.' } } });
  assert.equal(on.status, 200); assert.deepEqual(on.data.changed.sort(), ['consent', 'recordingNotice']);
  assert.equal((await lastAudit('compliance.policy_updated')).actor_id, users.super.id);
  assert.equal((await leadBlock({ leadId: l.id, phone: l.phone })), 'No recorded consent to calls');
  await req('super', '/compliance/consents', { method: 'POST', body: { phone: l.phone, purpose: 'calls', status: 'granted', source: 'written' } });
  assert.equal((await leadBlock({ leadId: l.id, phone: l.phone })), null);
  assert.match(await generateOpeningGreeting({ customerName: 'Asha Rao' }), /^This call is recorded for quality\. Hi Asha, this is Aria/);

  await req('super', '/compliance/policy', { method: 'PUT', body: { consent: { requireForCampaigns: false }, recordingNotice: { enabled: false } } });
  assert.match(await generateOpeningGreeting({ customerName: 'Asha Rao' }), /^Hi Asha/);
});

test('retention: preview first, confirm to run; old audio is deleted, playback answers 410, scores stay', async () => {
  const l = (await lead());
  const callId = newId(); const old = new Date(Date.now() - 40 * 86400000).toISOString();
  (await q(`INSERT INTO calls (id, direction, mode, provider, central_number_used, customer_phone, lead_id, branch_id, status, answered_at, started_at, duration_sec)
    VALUES (?, 'outbound', 'human', 'simulator', '+914400000000', ?, ?, ?, 'completed', ?, ?, 60)`).run(callId, l.phone, l.id, chn, old, old));
  mkdirSync(recordingsDir(), { recursive: true });
  const file = path.join(recordingsDir(), `${callId}.webm`); writeFileSync(file, Buffer.alloc(2048));
  (await q(`INSERT INTO call_recordings (id, call_id, branch_id, storage_key, mime_type, size_bytes, duration_sec, transcript, qa_status, qa_score, created_at)
    VALUES (?, ?, ?, ?, 'audio/webm', 2048, 60, 'Agent: hello', 'done', 77, ?)`).run(newId(), callId, chn, `${callId}.webm`, old));

  assert.equal((await req('chnAdmin', '/compliance/retention/preview')).status, 403);
  assert.equal((await req('super', '/compliance/retention/run', { method: 'POST', body: { confirm: true } })).status, 409, 'no retention period set yet');
  await req('super', '/compliance/policy', { method: 'PUT', body: { retention: { recordingDays: 30 } } });
  const p = await req('super', '/compliance/retention/preview');
  assert.ok(p.data.recordings >= 1 && p.data.bytes >= 2048);
  assert.ok(existsSync(file), 'preview removes nothing');
  assert.equal((await req('super', '/compliance/retention/run', { method: 'POST', body: {} })).status, 400);
  const run = await req('super', '/compliance/retention/run', { method: 'POST', body: { confirm: true } });
  assert.equal(run.status, 200); assert.ok(run.data.filesDeleted >= 1);
  assert.equal(existsSync(file), false);
  const r = (await q('SELECT purged_at, qa_score, transcript FROM call_recordings WHERE call_id = ?').get(callId));
  assert.ok(r.purged_at); assert.equal(r.qa_score, 77); assert.equal(r.transcript, 'Agent: hello', 'no transcript limit was set');
  const play = await req('super', `/calls/${callId}/recording`);
  assert.equal(play.status, 410); assert.equal(play.data.code, 'RECORDING_PURGED');
  assert.ok((await lastAudit('compliance.retention_run')));
  await req('super', '/compliance/policy', { method: 'PUT', body: { retention: { recordingDays: null } } });
});

test('alerts: repeated Do Not Call attempts raise a branch-scoped alert that admins can acknowledge', async () => {
  const actor = (await q("SELECT id FROM users WHERE email = 'priya@myconnect.demo'").get()).id;
  const ins = q(`INSERT INTO audit_events (id, actor_id, actor_role, branch_id, action, entity, entity_id, detail) VALUES (?, ?, 'employee', ?, 'compliance.dnd_blocked', 'phone', 'x', '{}')`);
  for (let i = 0; i < 3; i++) (await ins.run(newId(), actor, chn));
  const a = await req('chnAdmin', '/compliance/alerts');
  const alert = a.data.alerts.find(x => x.type === 'dnd_attempts');
  assert.ok(alert && !alert.acknowledged);
  assert.ok(!(await req('blrAdmin', '/compliance/alerts')).data.alerts.some(x => x.type === 'dnd_attempts'), 'other branches do not see it');
  assert.equal((await req('priya', '/compliance/alerts')).status, 403);
  assert.equal((await req('chnAdmin', '/compliance/alerts/ack', { method: 'POST', body: { key: 'nope' } })).status, 404);
  assert.equal((await req('chnAdmin', '/compliance/alerts/ack', { method: 'POST', body: { key: alert.key, note: 'Spoke to Priya' } })).status, 200);
  const after2 = (await req('super', '/compliance/alerts')).data.alerts.find(x => x.key === alert.key);
  assert.equal(after2.acknowledged.note, 'Spoke to Priya');
  const ov = await req('chnAdmin', '/compliance/overview');
  assert.equal(ov.status, 200); assert.equal(ov.data.canEdit, false); assert.ok(ov.data.suppressed >= 1);
});

test('ARIA review queue: do-not-call requests and unclear outcomes wait for a person; a review needs a note when action is needed', async () => {
  const l = (await lead());
  const id = newId();
  (await q(`INSERT INTO calls (id, direction, mode, provider, central_number_used, customer_phone, lead_id, branch_id, status, disposition, answered_at, started_at)
    VALUES (?, 'outbound', 'ai_campaign', 'exotel', '+914400000000', ?, ?, ?, 'completed', 'dnd_requested', ?, ?)`).run(id, l.phone, l.id, chn, new Date().toISOString(), new Date().toISOString()));
  const open = await req('chnAdmin', '/compliance/reviews');
  const item = open.data.calls.find(c => c.callId === id);
  assert.ok(item.reasons.some(r => /not to be called/.test(r)));
  assert.ok(!(await req('blrAdmin', '/compliance/reviews')).data.calls.some(c => c.callId === id));
  assert.equal((await req('priya', '/compliance/reviews')).status, 403);
  assert.equal((await req('chnAdmin', `/compliance/reviews/${id}`, { method: 'POST', body: { outcome: 'action_needed' } })).status, 400);
  assert.equal((await req('blrAdmin', `/compliance/reviews/${id}`, { method: 'POST', body: { outcome: 'ok' } })).status, 404);
  assert.equal((await req('chnAdmin', `/compliance/reviews/${id}`, { method: 'POST', body: { outcome: 'ok', note: 'Number is on the list' } })).status, 200);
  assert.ok(!(await req('chnAdmin', '/compliance/reviews')).data.calls.some(c => c.callId === id));
  assert.equal((await req('chnAdmin', '/compliance/reviews?status=reviewed')).data.calls.find(c => c.callId === id).review.outcome, 'ok');
});

test('access log and audit export: admins only, own branch only, spreadsheet-safe, and the export itself is audited', async () => {
  (await q(`INSERT INTO audit_events (id, actor_id, actor_role, branch_id, action, entity, entity_id, detail) VALUES (?, NULL, 'system', ?, 'recording.played', 'call', '=HYPERLINK("x")', '{}')`).run(newId(), chn));
  (await q(`INSERT INTO audit_events (id, actor_id, actor_role, branch_id, action, entity, entity_id, detail) VALUES (?, NULL, 'system', ?, 'recording.played', 'call', 'blr-only-event', '{}')`).run(newId(), blr));
  const log = await req('chnAdmin', '/compliance/access-log');
  assert.ok(log.data.events.every(e => log.data.actions.includes(e.action)));
  assert.ok(!log.data.events.some(e => e.entityId === 'blr-only-event'));
  assert.equal((await req('priya', '/compliance/audit.csv')).status, 403);
  const csv = await req('chnAdmin', '/compliance/audit.csv');
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.ok(!csv.data.includes('blr-only-event'));
  assert.ok(csv.data.includes(`"'=HYPERLINK(""x"")"`), 'formulas are neutralised');
  assert.equal((await lastAudit('audit.exported')).actor_id, users.chnAdmin.id);
  assert.equal((await req('chnAdmin', '/compliance/audit.csv?from=2020-01-01T00:00:00Z&to=2026-12-01T00:00:00Z')).status, 400, 'at most a year per export');
});

// Close the MySQL pool last, so the test process can exit.
after(async () => { const { closeDb } = await import('../src/db/index.js'); await closeDb(); });
