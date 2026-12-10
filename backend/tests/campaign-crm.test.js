// MY CONNECT — Phase 4: ARIA outbound campaigns built from CRM leads.
// Audience selection (scope, suppression, de-duplication), dial-time rules (calling hours, closed leads,
// retries), the kill switch, the interested-lead handover and outcome stats. No network, no real calls.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { useTestDatabase } from './helpers/testDb.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'myconnect-campaign-crm-'));
useTestDatabase('campaign-crm');
process.env.RECORDINGS_DIR = path.join(tmp, 'recordings');
process.env.FIREBASE_ENABLED = 'false';
process.env.LLM_API_KEY = ''; process.env.ELEVEN_API_KEY = '';
process.env.TWILIO_ACCOUNT_SID = ''; process.env.TWILIO_AUTH_TOKEN = ''; process.env.TWILIO_PHONE_NUMBER = '';
process.env.DEMO_MODE = 'true';
process.env.TELEPHONY_ENCRYPTION_KEY = 'test-key-0123456789abcdef';

const { bootstrap } = await import('../src/app.js');
const { getDb } = await import('../src/db/index.js');
const { DEMO_PASSWORD } = await import('../src/db/seed.js');
const { recordAriaCall } = await import('../src/aria/crmBridge.js');
const crm = await import('../src/aria/campaignCrm.js');
const { updateCampaign } = await import('../src/config/database.js');
const { getContacts, updateContact } = await import('../src/services/contactService.js');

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
const newCampaign = async (name, extra = {}) => (await req('super', '/campaign', { method: 'POST', body: { name, objective: 'Renewal check-in', dailyLimit: 20, ...extra } })).data.id;

before(async () => {
  const app = await bootstrap();
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [k, e] of Object.entries({ super: 'superadmin', chnAdmin: 'chennai.admin' })) {
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${e}@myconnect.demo`, password: DEMO_PASSWORD }) });
    tokens[k] = (await r.json()).token;
  }
});
after(async () => { await crm.setKillSwitch(false); await new Promise(r => { server.close(r); server.closeAllConnections(); }); });

test('campaign policy: calling hours and retry limits are validated; defaults follow the 9 am to 9 pm window', async () => {
  assert.deepEqual(crm.DEFAULT_POLICY, { callingStart: '09:00', callingEnd: '21:00', maxAttempts: 2, retryDelayMin: 60 });
  assert.throws(() => crm.cleanPolicy({ callingStart: '9am' }), /HH:MM/);
  assert.throws(() => crm.cleanPolicy({ maxAttempts: 9 }), /1 to 5/);
  assert.throws(() => crm.cleanPolicy({ retryDelayMin: 5 }), /15 to 1440/);
  const bad = await req('super', '/campaign', { method: 'POST', body: { name: 'Bad hours', callingStart: '20:00', callingEnd: '10:00' } });
  assert.equal(bad.status, 400);
  // 03:30 UTC is 09:00 IST: open. 16:00 UTC is 21:30 IST: closed.
  const p = crm.DEFAULT_POLICY;
  assert.equal(crm.withinCallingHours(p, 'IST (UTC+5:30)', new Date('2026-12-08T03:30:00Z')), true);
  assert.equal(crm.withinCallingHours(p, 'IST (UTC+5:30)', new Date('2026-12-08T16:00:00Z')), false);
});

test('only the Super Admin can build an ARIA campaign audience', async () => {
  const id = await newCampaign('Scope check');
  const r = await req('chnAdmin', `/campaign/${id}/leads`, { method: 'POST', body: { dryRun: true } });
  assert.equal(r.status, 403);
});

let chennaiCampaign;
test('CRM leads join a campaign once, with their lead id; closed and Do Not Call leads are left out', async () => {
  const chn = (await q("SELECT id FROM branches WHERE code = 'CHN-01'").get()).id;
  const dndLead = (await q("SELECT id, phone FROM leads WHERE branch_id = ? AND status NOT IN ('converted','lost','dnd') LIMIT 1").get(chn));
  (await q("UPDATE leads SET status = 'dnd' WHERE id = ?").run(dndLead.id));
  chennaiCampaign = await newCampaign('Chennai renewals', { maxAttempts: 3, retryDelayMin: 30 });

  const preview = await req('super', `/campaign/${chennaiCampaign}/leads`, { method: 'POST', body: { branchId: chn, statuses: ['new', 'contacted', 'interested', 'follow_up', 'dnd'], dryRun: true } });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.added, 0, 'a preview adds nothing');
  assert.ok(preview.data.eligible > 0);
  assert.ok(preview.data.skipped.dnd >= 1, 'the DND lead is suppressed');
  assert.equal((await getContacts(chennaiCampaign)).length, 0);

  const added = await req('super', `/campaign/${chennaiCampaign}/leads`, { method: 'POST', body: { branchId: chn } });
  assert.equal(added.data.added, preview.data.eligible);
  const contacts = await getContacts(chennaiCampaign);
  assert.ok(contacts.every(c => c.leadId && c.branchId === chn), 'every contact points at its CRM lead');
  assert.ok(!contacts.some(c => c.leadId === dndLead.id));
  const phones = contacts.map(c => c.phone);
  assert.equal(new Set(phones).size, phones.length, 'no duplicate numbers');

  const again = await req('super', `/campaign/${chennaiCampaign}/leads`, { method: 'POST', body: { branchId: chn } });
  assert.equal(again.data.added, 0);
  assert.equal(again.data.skipped.duplicate, contacts.length, 'adding the same leads twice changes nothing');

  const detail = await req('super', `/campaign/${chennaiCampaign}`);
  assert.equal(detail.data.fromCrm, contacts.length);
  assert.equal(detail.data.policy.maxAttempts, 3);
});

test('a lead already queued in another running campaign is not added again', async () => {
  await updateCampaign(chennaiCampaign, { status: 'paused' });
  const other = await newCampaign('Overlapping campaign');
  const chn = (await q("SELECT id FROM branches WHERE code = 'CHN-01'").get()).id;
  const r = await req('super', `/campaign/${other}/leads`, { method: 'POST', body: { branchId: chn, dryRun: true } });
  assert.equal(r.data.eligible, 0);
  assert.ok(r.data.skipped.otherCampaign > 0);
});

test('dial-time checks: a lead closed after it was queued is skipped; retries wait for their gap', async () => {
  const [first] = await getContacts(chennaiCampaign);
  assert.equal((await crm.leadBlock(first)), null);
  (await q("UPDATE leads SET status = 'converted' WHERE id = ?").run(first.leadId));
  assert.match((await crm.leadBlock(first)), /already converted/);
  (await q("UPDATE leads SET status = 'dnd' WHERE id = ?").run(first.leadId));
  assert.equal((await crm.leadBlock(first)), 'Do Not Call');

  assert.equal(crm.due({}), true);
  assert.equal(crm.due({ nextAttemptAt: new Date(Date.now() + 60000).toISOString() }), false);
});

test('retries: busy and no-answer are re-queued up to the attempt limit; answered calls never are', async () => {
  const policy = { ...crm.DEFAULT_POLICY, maxAttempts: 2, retryDelayMin: 30 };
  const r = await crm.retryDecision({ attempts: 1 }, 'busy', policy);
  assert.equal(r.status, 'pending');
  assert.ok(Date.parse(r.nextAttemptAt) - Date.now() > 29 * 60000);
  assert.ok(await crm.retryDecision({ attempts: 1 }, 'no-answer', policy));
  assert.equal(await crm.retryDecision({ attempts: 2 }, 'busy', policy), null, 'attempt limit reached');
  assert.equal(await crm.retryDecision({ attempts: 1 }, 'completed', policy), null);
  assert.equal(await crm.retryDecision({ attempts: 1 }, 'failed', policy), null);

  const [, second] = await getContacts(chennaiCampaign);
  await updateContact(second.id, { status: 'no-answer', attempts: 1 });
  await crm.scheduleRetry(second.id, chennaiCampaign, 'no-answer');
  const after = (await getContacts(chennaiCampaign)).find(c => c.id === second.id);
  assert.equal(after.status, 'pending');
  assert.equal(after.lastOutcome, 'no-answer');
  assert.equal(crm.due(after), false, 'waits 30 minutes (the campaign setting)');
});

test('interested customer: ARIA hands over to a person with a follow-up and summary; outcomes count it', async () => {
  const [, , third] = await getContacts(chennaiCampaign);
  const before = (await q("SELECT COUNT(*) n FROM follow_ups WHERE lead_id = ? AND status = 'pending'").get(third.leadId)).n;
  (await q("UPDATE follow_ups SET status = 'canceled' WHERE lead_id = ? AND status = 'pending'").run(third.leadId));
  const r = (await recordAriaCall({
    sessionId: 'phase4-handover', channel: 'phone', provider: 'exotel', status: 'completed', durationSec: 95,
    answeredAt: new Date().toISOString(), customerPhone: third.phone, leadId: third.leadId,
    campaignId: chennaiCampaign, campaignName: 'Chennai renewals', intent: 'Interested', sentiment: 'Positive',
    summary: { summary: 'Wants the annual plan for 12 seats.', nextAction: 'Send a quote' },
    transcript: [{ role: 'user', content: 'Yes, send me the annual plan quote.' }],
  }));
  assert.equal(r.disposition, 'interested');
  const f = (await q("SELECT * FROM follow_ups WHERE lead_id = ? AND status = 'pending'").get(third.leadId));
  assert.ok(f, `handover follow-up created (had ${before} before)`);
  assert.match(f.purpose, /ARIA handover: interested\. Wants the annual plan/);
  assert.equal(f.call_id, r.callId);
  const dueIn = Date.parse(f.scheduled_at) - Date.now();
  assert.ok(dueIn > 0 && dueIn <= 60 * 60000, 'due within the hour');

  (await recordAriaCall({ sessionId: 'phase4-busy', channel: 'phone', provider: 'exotel', status: 'busy', customerPhone: third.phone, leadId: third.leadId, campaignId: chennaiCampaign }));
  const o = (await crm.campaignOutcomes(chennaiCampaign));
  assert.equal(o.calls, 2);
  assert.equal(o.answered, 1);
  assert.equal(o.byDisposition.interested, 1);
  assert.equal(o.byDisposition.busy, 1);
  assert.equal(o.handovers, 1);
  assert.equal(o.connectRate, 50);
  assert.equal(o.avgTalkSec, 95);
});

test('kill switch: pauses running campaigns and blocks starting new ones until it is turned off', async () => {
  await updateCampaign(chennaiCampaign, { status: 'active' });
  const on = await req('super', '/campaign/kill-switch', { method: 'PUT', body: { on: true } });
  assert.equal(on.status, 200);
  assert.equal(on.data.on, true);
  assert.ok(on.data.paused >= 1);
  assert.equal((await req('super', `/campaign/${chennaiCampaign}`)).data.status, 'paused');
  const start = await req('super', `/campaign/${chennaiCampaign}/start`, { method: 'POST' });
  assert.equal(start.status, 423);
  assert.equal((await req('chnAdmin', '/campaign/kill-switch', { method: 'PUT', body: { on: false } })).status, 403);
  const off = await req('super', '/campaign/kill-switch', { method: 'PUT', body: { on: false } });
  assert.equal(off.data.on, false);
  assert.equal((await req('super', '/campaign/kill-switch')).data.on, false);
});

// Close the MySQL pool last, so the test process can exit.
after(async () => { const { closeDb } = await import('../src/db/index.js'); await closeDb(); });
