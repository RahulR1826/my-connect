// MY CONNECT — ARIA (AI calls) recorded in the same CRM as human calls. Phase 3 exit gate:
// an ARIA conversation creates/updates the correct lead and interaction, with no duplicate CRM records.
// No network: the LLM key is empty, so summaries fall back to the built-in heuristic.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { useTestDatabase } from './helpers/testDb.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'myconnect-aria-'));
useTestDatabase('aria');
process.env.RECORDINGS_DIR = path.join(tmp, 'recordings');
process.env.FIREBASE_ENABLED = 'false';
process.env.LLM_API_KEY = ''; process.env.ELEVEN_API_KEY = '';
process.env.TWILIO_ACCOUNT_SID = ''; process.env.TWILIO_AUTH_TOKEN = ''; process.env.TWILIO_PHONE_NUMBER = '';
process.env.DEMO_MODE = 'true';
process.env.TELEPHONY_ENCRYPTION_KEY = 'test-key-0123456789abcdef';

const { bootstrap } = await import('../src/app.js');
const { getDb } = await import('../src/db/index.js');
const { DEMO_PASSWORD } = await import('../src/db/seed.js');
const { recordAriaCall, dispositionForIntent } = await import('../src/aria/crmBridge.js');
const { isDoNotCall } = await import('../src/services/contactService.js');

let server, base;
const tokens = {};
const q = sql => getDb().prepare(sql);
async function req(who, route, { method = 'GET', body } = {}) {
  const headers = { Authorization: `Bearer ${tokens[who]}` };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + route, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data; try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}

before(async () => {
  const app = await bootstrap();
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [k, e] of Object.entries({ super: 'superadmin', chnAdmin: 'chennai.admin', blrAdmin: 'bengaluru.admin' })) {
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${e}@myconnect.demo`, password: DEMO_PASSWORD }) });
    tokens[k] = (await r.json()).token;
  }
});
after(() => new Promise(r => { server.close(r); server.closeAllConnections(); }));

const talk = [
  { role: 'assistant', content: 'Hi, this is Aria, the AI assistant for MY CONNECT. Is now a good time?' },
  { role: 'user', content: 'Yes, tell me about the annual plan.' },
];
const counts = async phone => ({
  leads: (await q('SELECT COUNT(*) n FROM leads WHERE phone = ?').get(phone)).n,
  calls: (await q("SELECT COUNT(*) n FROM calls WHERE customer_phone = ? AND mode = 'ai_campaign'").get(phone)).n,
  timeline: (await q("SELECT COUNT(*) n FROM lead_interactions i JOIN leads l ON l.id = i.lead_id WHERE l.phone = ? AND i.type = 'ai_call'").get(phone)).n,
});

test('intent maps to a disposition; ARIA never closes a sale and needs a confirmed time for a callback', () => {
  assert.equal(dispositionForIntent('Interested'), 'interested');
  assert.equal(dispositionForIntent('Meeting Requested'), 'interested');
  assert.equal(dispositionForIntent('Do Not Call'), 'dnd_requested');
  assert.equal(dispositionForIntent('Callback Requested'), 'information_shared');
  assert.equal(dispositionForIntent('Callback Requested', { callbackDueAt: '2030-01-01T05:30:00Z' }), 'callback_requested');
  assert.equal(dispositionForIntent('Unknown'), null);
  assert.ok(!['converted'].includes(dispositionForIntent('Interested')));
});

test('an ARIA call to an existing lead updates that lead, once, even if finalised twice', async () => {
  const lead = (await q("SELECT * FROM leads WHERE status = 'new' ORDER BY created_at LIMIT 1").get());
  const before = (await counts(lead.phone));
  const input = { sessionId: 'sess-existing', channel: 'phone', status: 'completed', durationSec: 42, customerPhone: lead.phone,
    customerName: 'Someone Else', intent: 'Interested', sentiment: 'Positive', campaignName: 'Annual plan', transcript: talk,
    summary: { summary: 'Asked about the annual plan.', nextAction: 'Send pricing' } };
  const r1 = (await recordAriaCall(input));
  const r2 = (await recordAriaCall(input));
  assert.equal(r1.leadId, lead.id);
  assert.equal(r1.leadCreated, false);
  assert.equal(r2.duplicate, true);
  assert.equal(r2.callId, r1.callId);
  const after = (await counts(lead.phone));
  assert.equal(after.leads, before.leads, 'no duplicate lead');
  assert.equal(after.calls, before.calls + 1, 'exactly one call row');
  assert.equal(after.timeline, before.timeline + 1, 'exactly one timeline entry');

  const call = (await q('SELECT * FROM calls WHERE id = ?').get(r1.callId));
  assert.equal(call.provider, 'twilio');
  assert.equal(call.mode, 'ai_campaign');
  assert.equal(call.status, 'completed');
  assert.equal(call.disposition, 'interested');
  assert.equal(call.disposition_status, 'done');
  assert.equal(call.branch_id, lead.branch_id);
  assert.equal(call.employee_id, null);
  assert.equal(call.ai_sentiment, 'positive');
  assert.match(call.ai_summary, /annual plan/);
  assert.equal(JSON.parse(call.ai_transcript).length, 2);
  assert.equal((await q('SELECT status, name FROM leads WHERE id = ?').get(lead.id)).status, 'interested');
  assert.equal((await q('SELECT name FROM leads WHERE id = ?').get(lead.id)).name, lead.name, 'the lead name is not overwritten');
});

test('an unknown number becomes one new AI-campaign lead in the default branch', async () => {
  const phone = '+919000011122';
  const r = (await recordAriaCall({ sessionId: 'sess-new', channel: 'web', status: 'completed', customerPhone: '9000011122', customerName: 'Anita Rao',
    customerCompany: 'Rao Traders', intent: 'Needs More Information', transcript: talk, summary: { summary: 'Wants a brochure.' } }));
  assert.equal(r.leadCreated, true);
  const lead = (await q('SELECT * FROM leads WHERE id = ?').get(r.leadId));
  assert.equal(lead.phone, phone);
  assert.equal(lead.source, 'ai_campaign');
  assert.equal(lead.name, 'Anita Rao');
  assert.equal(lead.status, 'contacted');
  const oldest = (await q("SELECT id FROM branches WHERE status = 'active' ORDER BY created_at, code LIMIT 1").get());
  assert.equal(lead.branch_id, oldest.id);
  assert.equal((await q('SELECT provider FROM calls WHERE id = ?').get(r.callId)).provider, 'simulator');
  // A second ARIA session to the same number reuses the lead.
  const again = (await recordAriaCall({ sessionId: 'sess-new-2', channel: 'web', status: 'completed', customerPhone: phone, intent: 'Interested', transcript: talk }));
  assert.equal(again.leadId, r.leadId);
  assert.equal((await counts(phone)).leads, 1);
});

test('a confirmed callback becomes a follow-up for the lead owner', async () => {
  const lead = (await q("SELECT * FROM leads WHERE assigned_to IS NOT NULL AND status IN ('new','contacted') LIMIT 1").get());
  const due = new Date(Date.now() + 86400000).toISOString();
  const r = (await recordAriaCall({ sessionId: 'sess-cb', channel: 'phone', status: 'completed', customerPhone: lead.phone, leadId: lead.id,
    intent: 'Callback Requested', callbackDueAt: due, callbackReason: 'pricing', transcript: talk }));
  assert.equal(r.disposition, 'callback_requested');
  const f = (await q('SELECT * FROM follow_ups WHERE call_id = ?').get(r.callId));
  assert.ok(f);
  assert.equal(f.scheduled_at, due);
  assert.equal(f.employee_id, lead.assigned_to);
  assert.equal((await q('SELECT status, next_follow_up_at FROM leads WHERE id = ?').get(lead.id)).status, 'follow_up');
});

test('Do Not Call closes the lead, cancels follow-ups and blocks future ARIA calls', async () => {
  const lead = (await q("SELECT l.* FROM leads l WHERE status NOT IN ('dnd','converted','lost') AND EXISTS (SELECT 1 FROM follow_ups f WHERE f.lead_id = l.id AND f.status = 'pending') LIMIT 1").get());
  assert.ok(lead, 'seed has a lead with a pending follow-up');
  assert.equal(await isDoNotCall(lead.phone), false);
  (await recordAriaCall({ sessionId: 'sess-dnd', channel: 'phone', status: 'completed', customerPhone: lead.phone, intent: 'Do Not Call', transcript: [...talk, { role: 'user', content: 'Do not call me again.' }] }));
  assert.equal((await q('SELECT status FROM leads WHERE id = ?').get(lead.id)).status, 'dnd');
  assert.equal((await q("SELECT COUNT(*) n FROM follow_ups WHERE lead_id = ? AND status = 'pending'").get(lead.id)).n, 0);
  assert.equal(await isDoNotCall(lead.phone), true, 'the CRM DND list blocks ARIA');
});

test('unanswered and unclear calls: no invented outcome', async () => {
  const lead = (await q("SELECT * FROM leads WHERE status = 'new' ORDER BY created_at DESC LIMIT 1").get());
  const busy = (await recordAriaCall({ sessionId: 'sess-busy', channel: 'phone', status: 'busy', customerPhone: lead.phone, intent: 'Unknown', transcript: [] }));
  const c1 = (await q('SELECT * FROM calls WHERE id = ?').get(busy.callId));
  assert.equal(c1.status, 'busy'); assert.equal(c1.disposition, 'busy'); assert.equal(c1.answered_at, null);
  const silent = (await recordAriaCall({ sessionId: 'sess-silent', channel: 'phone', status: 'completed', customerPhone: lead.phone, intent: 'Unknown', transcript: [talk[0]] }));
  assert.equal((await q('SELECT status FROM calls WHERE id = ?').get(silent.callId)).status, 'missed');
  const unclear = (await recordAriaCall({ sessionId: 'sess-unclear', channel: 'phone', status: 'completed', customerPhone: lead.phone, intent: 'Unknown', transcript: talk }));
  const c3 = (await q('SELECT * FROM calls WHERE id = ?').get(unclear.callId));
  assert.equal(c3.disposition, null);
  assert.equal(c3.disposition_status, 'not_required');
  assert.match(c3.disposition_notes, /review/i);
  assert.equal((await recordAriaCall({ sessionId: 'sess-nophone', channel: 'web', customerPhone: '', transcript: talk })), null, 'no phone, no CRM record');
});

test('ARIA calls appear in the calls list with branch scoping', async () => {
  const chennai = (await q("SELECT id FROM branches WHERE code = 'CHN-01'").get()).id;
  const lead = (await q("SELECT * FROM leads WHERE branch_id = ? AND status NOT IN ('dnd') LIMIT 1").get(chennai));
  const r = (await recordAriaCall({ sessionId: 'sess-scope', channel: 'phone', status: 'completed', customerPhone: lead.phone, intent: 'Interested', transcript: talk }));
  const mine = await req('chnAdmin', '/calls?limit=200');
  assert.equal(mine.status, 200);
  const list = mine.data.calls || mine.data.items;
  const row = list.find(c => c.id === r.callId);
  assert.ok(row, 'Chennai admin sees the Chennai ARIA call');
  assert.equal(row.mode, 'ai_campaign');
  const other = await req('blrAdmin', '/calls?limit=200');
  assert.ok(!(other.data.calls || other.data.items).some(c => c.id === r.callId), 'Bengaluru admin does not');
  const detail = await req('chnAdmin', `/leads/${lead.id}`);
  assert.ok(JSON.stringify(detail.data).includes('ai_call'));
});

test('the browser ARIA session writes to the CRM when it ends', async () => {
  const phone = '+919000033344';
  const start = await req('super', '/call/start', { method: 'POST', body: { customerInfo: { name: 'Web Tester', phone } } });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  const sessionId = start.data.sessionId;
  const end = await req('super', '/call/summary', { method: 'POST', body: { sessionId } });
  assert.equal(end.status, 200);
  await req('super', '/call/summary', { method: 'POST', body: { sessionId } });
  const rows = (await q("SELECT * FROM calls WHERE provider_call_id = ?").all(`aria:${sessionId}`));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'missed', 'no customer speech, so not counted as answered');
  assert.equal((await counts(phone)).leads, 1);
});

// Close the MySQL pool last, so the test process can exit.
after(async () => { const { closeDb } = await import('../src/db/index.js'); await closeDb(); });
