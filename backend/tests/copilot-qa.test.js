// MY CONNECT — Phase 6: AI call wrap-up copilot and advanced QA.
// The model is stubbed (no network). Checks: schema validation of model output, evidence and confidence stored,
// a suggestion never changes the CRM by itself, manual fallback when AI fails, rubric weights and the compliance
// cap, supervisor review with audit history, ARIA QA from its own transcript, and role limits on evidence.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { useTestDatabase } from './helpers/testDb.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'myconnect-copilot-'));
useTestDatabase('copilot-qa');
process.env.RECORDINGS_DIR = path.join(tmp, 'recordings');
process.env.FIREBASE_ENABLED = 'false';
process.env.LLM_API_KEY = ''; process.env.ELEVEN_API_KEY = '';
process.env.TWILIO_ACCOUNT_SID = ''; process.env.TWILIO_AUTH_TOKEN = ''; process.env.TWILIO_PHONE_NUMBER = '';
process.env.DEMO_MODE = 'true';
process.env.TELEPHONY_ENCRYPTION_KEY = 'test-key-0123456789abcdef';

const { bootstrap } = await import('../src/app.js');
const { getDb } = await import('../src/db/index.js');
const { DEMO_PASSWORD } = await import('../src/db/seed.js');
const ai = await import('../src/ai/callIntelligence.js');
const { recordAriaCall } = await import('../src/aria/crmBridge.js');

let server, base;
const tokens = {}; const users = {};
const q = sql => getDb().prepare(sql);
async function req(who, route, { method = 'GET', body, form } = {}) {
  const headers = { Authorization: `Bearer ${tokens[who]}` };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + route, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  let data; try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}

const TRANSCRIPT = 'Hello, this is Priya from MY CONNECT. Yes I am interested in the annual plan for twelve seats. '
  + 'The price is a bit high for us. Please call me back on Friday morning and send the quotation.';
const inTwoDays = () => new Date(Date.now() + 2 * 86400000).toISOString();
const RESULT = (over = {}) => ({
  summary: 'Customer wants the annual plan for twelve seats, finds the price high, and asked for a call back on Friday with a quotation.',
  sentiment: 'positive',
  checks: {
    greeting: { result: 'pass', note: 'Introduced self and company.', evidence: 'this is Priya from MY CONNECT', confidence: 0.95 },
    need: { result: 'pass', note: 'Found the seat count.', evidence: 'annual plan for twelve seats', confidence: 0.9 },
    explanation: { result: 'pass', note: 'Explained the plan.', evidence: '', confidence: 0.6 },
    objections: { result: 'fail', note: 'Price concern was not answered.', evidence: 'The price is a bit high for us', confidence: 0.8 },
    next_step: { result: 'pass', note: 'Agreed a Friday call back.', evidence: 'call me back on Friday morning', confidence: 0.85 },
    close: { result: 'pass', note: 'Polite close.', evidence: 'Thank you so much, have a great day', confidence: 'very' },
    compliance: { result: 'pass', note: 'No pressure.', confidence: 2 },
  },
  coaching: 'Answer the price concern with the per-seat value before moving to the next step.',
  copilot: {
    disposition: 'callback_requested', intent: 'Annual plan, 12 seats', objections: ['Price is high', 'Wants a written quotation'],
    nextAction: 'Send the quotation and call back on Friday.',
    followUp: { recommended: true, at: inTwoDays(), purpose: 'Discuss the quotation' }, confidence: 0.82,
    evidence: ['Please call me back on Friday morning', 'I never said this'],
  },
  ...over,
});
let mode = { result: RESULT() };
ai._setProviders({
  transcribe: async () => TRANSCRIPT,
  complete: async () => { if (mode.fail) throw new Error('model timeout'); return typeof mode.result === 'string' ? mode.result : JSON.stringify(mode.result); },
});

async function uploadFor(callId) {
  const form = new FormData();
  form.append('audio', new Blob([Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(2044, 1)])], { type: 'audio/webm' }), 'call.webm');
  return req('priya', `/calls/${callId}/recording`, { method: 'POST', form });
}
/** One of Priya's answered calls, reopened as "awaiting disposition" (as if it just ended), with no recording yet. */
async function freshCall() {
  const id = (await q(`SELECT c.id FROM calls c LEFT JOIN call_recordings r ON r.call_id = c.id JOIN leads l ON l.id = c.lead_id
    WHERE c.employee_id = ? AND c.answered_at IS NOT NULL AND r.id IS NULL
    ORDER BY l.status IN ('new','contacted','interested','follow_up') DESC, c.started_at DESC LIMIT 1`).get(users.priya.id)).id;
  (await q("UPDATE leads SET status = 'contacted' WHERE id = (SELECT lead_id FROM calls WHERE id = ?) AND status IN ('converted','lost','dnd')").run(id));
  (await q("UPDATE calls SET disposition = NULL, disposition_notes = NULL, disposition_status = 'awaiting_disposition' WHERE id = ?").run(id));
  return id;
}
const closeOut = id => q("UPDATE calls SET disposition_status = 'done', disposition = 'information_shared' WHERE id = ? AND disposition_status = 'awaiting_disposition'").run(id);

before(async () => {
  const app = await bootstrap();
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [k, e] of Object.entries({ super: 'superadmin', chnAdmin: 'chennai.admin', blrAdmin: 'bengaluru.admin', chnTl: 'chennai.tl', priya: 'priya' })) {
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${e}@myconnect.demo`, password: DEMO_PASSWORD }) });
    const d = await r.json(); tokens[k] = d.token; users[k] = d.user;
  }
});
after(() => new Promise(r => { server.close(r); server.closeAllConnections(); }));

test('model output is validated: evidence is checked against the transcript, confidence is clamped, bad copilot values are dropped', () => {
  const r = ai.parseAnalysis(JSON.stringify(RESULT()), { transcript: TRANSCRIPT, copilot: true });
  const check = k => r.checks.find(c => c.key === k);
  assert.equal(check('greeting').evidenceVerified, true);
  assert.equal(check('close').evidenceVerified, false, 'a quote that is not in the transcript is marked unverified');
  assert.equal(check('close').confidence, null, 'a non-numeric confidence is dropped');
  assert.equal(check('compliance').confidence, 1, 'confidence is clamped to 0..1');
  assert.equal(check('greeting').confidence, 0.95);
  // 10 + 20 + 20 + 0 + 20 + 5 + 10 = 85 of 100
  assert.equal(r.score, 85);
  assert.equal(r.copilot.disposition, 'callback_requested');
  assert.deepEqual(r.copilot.evidence.map(e => e.verified), [true, false]);
  assert.ok(r.copilot.followUp.at, 'a sensible future follow-up time is kept');

  const odd = ai.parseCopilot({ disposition: 'delete_the_lead', confidence: 0.9 });
  assert.equal(odd, null, 'an unknown disposition makes the whole suggestion unusable');
  assert.equal(ai.parseCopilot({ disposition: 'no_answer' }), null, 'only connected outcomes can be suggested for an answered call');
  const past = ai.parseCopilot({ disposition: 'interested', followUp: { recommended: true, at: '2020-01-01T10:00:00+05:30' } });
  assert.equal(past.followUp.at, null, 'a follow-up time in the past is not offered');
  const lost = ai.parseCopilot({ disposition: 'not_interested', followUp: { recommended: true, at: inTwoDays() } });
  assert.equal(lost.followUp, null, 'no follow-up is suggested for a lead that would close');
  assert.throws(() => ai.parseAnalysis('[1,2]'), /object/);
});

test('scoring weights and the compliance cap are unchanged', () => {
  assert.deepEqual(ai.QA_CHECKS.map(c => [c.key, c.weight]), [['greeting', 10], ['need', 20], ['explanation', 20], ['objections', 15], ['next_step', 20], ['close', 5], ['compliance', 10]]);
  const all = r => ai.QA_CHECKS.map(c => ({ key: c.key, result: r }));
  assert.equal(ai.scoreChecks(all('pass')), 100);
  assert.equal(ai.scoreChecks(all('na')), null, 'nothing applicable is "not scored", never zero');
  assert.equal(ai.scoreChecks(all('pass').map(c => (c.key === 'compliance' ? { ...c, result: 'fail' } : c))), 40);
});

let copilotCall;
test('the copilot suggests, the employee decides: no suggestion reaches the CRM until the employee saves', async () => {
  mode = { result: RESULT() };
  copilotCall = (await freshCall());
  const leadBefore = (await q('SELECT l.status FROM calls c JOIN leads l ON l.id = c.lead_id WHERE c.id = ?').get(copilotCall)).status;
  assert.equal((await req('priya', `/calls/${copilotCall}/copilot`)).data.status, 'none', 'nothing before the recording');
  assert.equal((await uploadFor(copilotCall)).status, 201);
  await ai.analysisIdle();

  const s = await req('priya', `/calls/${copilotCall}/copilot`);
  assert.equal(s.status, 200);
  assert.equal(s.data.status, 'ready');
  assert.equal(s.data.suggestion.disposition, 'callback_requested');
  assert.equal(s.data.suggestion.leadStatusAfter, 'follow_up', 'the lead status that would follow comes from the CRM rule');
  assert.equal(s.data.suggestion.confidence, 0.82);
  assert.match(s.data.model, /^qa-v2\//);

  // The model's suggestion did not touch the call or the lead.
  const call = (await q('SELECT disposition, disposition_status FROM calls WHERE id = ?').get(copilotCall));
  assert.equal(call.disposition, null);
  assert.equal(call.disposition_status, 'awaiting_disposition');
  assert.equal((await q('SELECT l.status FROM calls c JOIN leads l ON l.id = c.lead_id WHERE c.id = ?').get(copilotCall)).status, leadBefore);

  // Other people cannot read the suggestion (it quotes the call); another branch cannot even see the call.
  assert.equal((await req('chnTl', `/calls/${copilotCall}/copilot`)).status, 403);
  assert.equal((await req('blrAdmin', `/calls/${copilotCall}/copilot`)).status, 404);

  // The employee changes the outcome. What they chose is saved; the decision is logged against the suggestion.
  const saved = await req('priya', `/calls/${copilotCall}/disposition`, { method: 'POST', body: { disposition: 'interested', notes: 'Wants a quote first.', copilotAction: 'dismissed' } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal((await q('SELECT disposition FROM calls WHERE id = ?').get(copilotCall)).disposition, 'interested');
  assert.equal(saved.data.copilot.disposition, 'changed');
  assert.equal(saved.data.copilot.action, 'dismissed');
  assert.equal(saved.data.copilot.followUp, 'rejected');
  const d = JSON.parse((await q('SELECT decision FROM call_copilot WHERE call_id = ?').get(copilotCall)).decision);
  assert.equal(d.suggested, 'callback_requested');
  assert.equal(d.saved, 'interested');

  assert.equal((await req('priya', `/calls/${copilotCall}/disposition`, { method: 'POST', body: { disposition: 'interested', copilotAction: 'auto-save' } })).status, 400);
});

test('accepting the suggestion still goes through the normal disposition rules', async () => {
  mode = { result: RESULT() };
  const id = (await freshCall());
  await uploadFor(id); await ai.analysisIdle();
  const s = (await req('priya', `/calls/${id}/copilot`)).data.suggestion;
  const noTime = await req('priya', `/calls/${id}/disposition`, { method: 'POST', body: { disposition: s.disposition, copilotAction: 'applied' } });
  assert.equal(noTime.status, 400, 'a callback still needs a time, even when the AI suggested it');
  const ok = await req('priya', `/calls/${id}/disposition`, { method: 'POST', body: { disposition: s.disposition, followUpAt: s.followUp.at, followUpPurpose: s.followUp.purpose, notes: s.nextAction, copilotAction: 'applied' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.deepEqual([ok.data.copilot.disposition, ok.data.copilot.followUp, ok.data.copilot.notesFromAi], ['accepted', 'accepted', true]);
  assert.ok(ok.data.followUpId);
});

test('when the model fails or returns junk, the manual form still works', async () => {
  mode = { fail: true };
  const a = (await freshCall());
  await uploadFor(a); await ai.analysisIdle();
  assert.equal((await req('priya', `/calls/${a}/copilot`)).data.status, 'failed');
  assert.equal((await q('SELECT qa_status FROM call_recordings WHERE call_id = ?').get(a)).qa_status, 'failed');
  const r = await req('priya', `/calls/${a}/disposition`, { method: 'POST', body: { disposition: 'information_shared' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.copilot, null);

  mode = { result: RESULT({ copilot: { disposition: 'launch_rockets' } }) };
  const b = (await freshCall());
  await uploadFor(b); await ai.analysisIdle();
  assert.equal((await req('priya', `/calls/${b}/copilot`)).data.status, 'failed', 'an invalid suggestion is not shown');
  assert.equal((await q('SELECT qa_status FROM call_recordings WHERE call_id = ?').get(b)).qa_status, 'done', 'the QA score is still kept');
  (await closeOut(b));
});

test('evidence quotes are transcript content: administrators only; scores and explanations for everyone in scope', async () => {
  const mine = await req('priya', `/calls/${copilotCall}/insights`);
  const g = mine.data.qa.checks.find(c => c.key === 'greeting');
  assert.equal(g.note, 'Introduced self and company.');
  assert.equal(g.confidence, 0.95);
  assert.ok(!('evidence' in g), 'the employee does not get transcript quotes in QA');
  assert.equal(mine.data.qa.review.status, 'unreviewed');
  assert.ok(!('evidence' in (await req('chnTl', `/calls/${copilotCall}/insights`)).data.qa.checks[0]));
  const admin = await req('chnAdmin', `/calls/${copilotCall}/insights`);
  assert.equal(admin.data.qa.checks[0].evidence, 'this is Priya from MY CONNECT');
  assert.equal(admin.data.qa.checks[0].evidenceVerified, true);
});

test('supervisor review: confirm or override, score recomputed by the rubric, history and audit kept', async () => {
  const before = (await q('SELECT qa_score, qa_ai_score FROM call_recordings WHERE call_id = ?').get(copilotCall));
  assert.equal(before.qa_score, 85);
  assert.equal((await req('priya', `/calls/${copilotCall}/qa`, { method: 'PUT', body: { checks: { objections: 'pass' }, reason: 'I did answer it' } })).status, 403);
  assert.equal((await req('chnTl', `/calls/${copilotCall}/qa`, { method: 'PUT', body: {} })).status, 403);
  assert.equal((await req('blrAdmin', `/calls/${copilotCall}/qa`, { method: 'PUT', body: {} })).status, 404);
  assert.equal((await req('chnAdmin', `/calls/${copilotCall}/qa`, { method: 'PUT', body: { checks: { objections: 'pass' } } })).status, 400, 'a change needs a reason');
  assert.equal((await req('chnAdmin', `/calls/${copilotCall}/qa`, { method: 'PUT', body: { checks: { objections: 'maybe' }, reason: 'xxxxx' } })).status, 400);
  assert.equal((await req('chnAdmin', `/calls/${copilotCall}/qa`, { method: 'PUT', body: { score: 100 } })).status, 400, 'a score cannot be typed in');

  const over = await req('chnAdmin', `/calls/${copilotCall}/qa`, { method: 'PUT', body: { checks: { objections: 'pass', compliance: 'fail' }, reason: 'Price was answered at 2:10; but a discount was promised.' } });
  assert.equal(over.status, 200, JSON.stringify(over.data));
  assert.equal(over.data.kind, 'overridden');
  assert.equal(over.data.score, 40, 'the compliance cap applies to overrides too');
  const row = (await q('SELECT qa_score, qa_ai_score, qa_review_status, qa_reviewed_by FROM call_recordings WHERE call_id = ?').get(copilotCall));
  assert.deepEqual([row.qa_score, row.qa_ai_score, row.qa_review_status, row.qa_reviewed_by], [40, 85, 'overridden', users.chnAdmin.id]);
  const objections = over.data.insights.qa.checks.find(c => c.key === 'objections');
  assert.equal(objections.aiResult, 'fail', 'what the AI said is kept next to the supervisor\'s result');

  const conf = await req('super', `/calls/${copilotCall}/qa`, { method: 'PUT', body: {} });
  assert.equal(conf.data.kind, 'confirmed');
  assert.equal(conf.data.reviewStatus, 'overridden', 'confirming keeps the overridden marker');

  const h = await req('chnAdmin', `/calls/${copilotCall}/qa/history`);
  assert.equal(h.data.history.length, 2);
  assert.equal(h.data.history[1].kind, 'overridden');
  assert.deepEqual(h.data.history[1].changes.map(c => [c.key, c.from, c.to]), [['objections', 'fail', 'pass'], ['compliance', 'pass', 'fail']]);
  assert.match(h.data.history[1].reason, /discount/);
  assert.ok((await q("SELECT 1 FROM audit_events WHERE action = 'qa.score_overridden' AND entity_id = ?").get(copilotCall)));
  assert.ok((await q("SELECT 1 FROM audit_events WHERE action = 'qa.score_confirmed' AND entity_id = ?").get(copilotCall)));
  assert.equal((await req('priya', `/calls/${copilotCall}/qa/history`)).status, 403);

  // Running the AI again replaces the score but keeps the history.
  mode = { result: RESULT() };
  await req('chnAdmin', `/calls/${copilotCall}/insights`, { method: 'POST', body: {} });
  await ai.analysisIdle();
  assert.equal((await q('SELECT qa_review_status FROM call_recordings WHERE call_id = ?').get(copilotCall)).qa_review_status, 'unreviewed');
  assert.equal((await q('SELECT COUNT(*) n FROM qa_score_changes WHERE call_id = ?').get(copilotCall)).n, 2);
});

test('ARIA calls get the same QA from ARIA\'s own transcript, with no copilot and no recording to play', async () => {
  mode = { result: RESULT({ copilot: undefined }) };
  const lead = (await q("SELECT l.id, l.phone FROM leads l JOIN branches b ON b.id = l.branch_id WHERE b.code = 'CHN-01' AND l.status IN ('new','contacted') LIMIT 1").get());
  const r = (await recordAriaCall({
    sessionId: 'phase6-aria', channel: 'phone', provider: 'twilio', status: 'completed', durationSec: 80, answeredAt: new Date().toISOString(),
    customerPhone: lead.phone, leadId: lead.id, intent: 'Interested', sentiment: 'Positive',
    summary: { summary: 'ARIA summary stays.', nextAction: 'Send pricing' },
    transcript: [{ role: 'assistant', content: 'Hello, this is ARIA from MY CONNECT.' }, { role: 'user', content: 'Yes I am interested, please send the pricing for twelve seats.' }],
  }));
  await ai.analysisIdle();
  const rec = (await q('SELECT source, qa_status, qa_score, transcript FROM call_recordings WHERE call_id = ?').get(r.callId));
  assert.equal(rec.source, 'transcript');
  assert.equal(rec.qa_status, 'done');
  assert.match(rec.transcript, /^Agent: Hello, this is ARIA/m);
  assert.match(rec.transcript, /^Customer: Yes I am interested/m);
  assert.match((await q('SELECT ai_summary FROM calls WHERE id = ?').get(r.callId)).ai_summary, /^ARIA summary stays/, 'ARIA\'s own summary is not overwritten');
  assert.equal((await q('SELECT 1 FROM call_copilot WHERE call_id = ?').get(r.callId)), undefined);
  const call = await req('chnAdmin', `/calls/${r.callId}`);
  assert.equal(call.data.call.recording, null, 'a transcript-only review is not offered as a recording');
  assert.equal(call.data.call.qa.status, 'done');
  assert.equal((await req('chnAdmin', `/calls/${r.callId}/recording`)).status, 404);
  assert.equal((await req('chnAdmin', `/calls/${r.callId}/insights`)).data.agent, 'aria');
});

test('quality report: people and ARIA, scoped, with not-scored calls counted apart and flagged calls listed', async () => {
  const ALL = 'from=2000-01-01T00:00:00Z';
  const human = await req('chnAdmin', `/qa/report?agent=human&${ALL}`);
  assert.equal(human.status, 200);
  const s = human.data.summary;
  assert.ok(s.scored >= 1);
  assert.equal(s.answered, s.scored + s.pending + s.notScored);
  assert.ok(human.data.checks.every(c => c.passRate === null || (c.passRate >= 0 && c.passRate <= 100)));
  assert.ok(human.data.groups.some(g => g.name === users.priya.name));
  assert.ok(human.data.copilot.suggested >= 2);
  assert.ok(human.data.copilot.accepted >= 1 && human.data.copilot.changed >= 1);
  assert.ok(!JSON.stringify(human.data).includes('this is Priya from MY CONNECT'), 'no transcript quotes in reports');

  const aria = await req('chnAdmin', `/qa/report?agent=aria&${ALL}`);
  assert.equal(aria.data.agent, 'aria');
  assert.ok(aria.data.summary.scored >= 1);
  assert.equal(aria.data.copilot, null);

  // Bengaluru sees none of Chennai's calls; an employee sees only their own.
  const blr = await req('blrAdmin', `/qa/report?agent=human&${ALL}`);
  assert.ok(!blr.data.groups.some(g => g.name === users.priya.name));
  const own = await req('priya', `/qa/report?agent=human&${ALL}`);
  assert.ok(own.data.groups.every(g => g.name === users.priya.name));
  assert.equal((await req('priya', '/qa/report?agent=robots')).status, 400);
});

// Close the MySQL pool last, so the test process can exit.
after(async () => { const { closeDb } = await import('../src/db/index.js'); await closeDb(); });
