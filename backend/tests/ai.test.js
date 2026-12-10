// MY CONNECT — AI call summary and QA scoring after a recording is saved.
// Providers are stubbed: no network. Run: node --test tests/ai.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { useTestDatabase } from './helpers/testDb.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'myconnect-ai-'));
useTestDatabase('ai');
process.env.RECORDINGS_DIR = path.join(tmp, 'recordings');
process.env.FIREBASE_ENABLED = 'false';
process.env.LLM_API_KEY = ''; process.env.ELEVEN_API_KEY = '';
process.env.TWILIO_ACCOUNT_SID = ''; process.env.TWILIO_AUTH_TOKEN = ''; process.env.TWILIO_PHONE_NUMBER = '';
process.env.DEMO_MODE = 'true';
// These suites reconfigure telephony as the demo Super Admin; the public-demo lock has its own test.
process.env.DEMO_ALLOW_TELEPHONY_CHANGES = 'true';
process.env.TELEPHONY_ENCRYPTION_KEY = 'test-key-0123456789abcdef';

const { bootstrap } = await import('../src/app.js');
const { getDb } = await import('../src/db/index.js');
const { DEMO_PASSWORD } = await import('../src/db/seed.js');
const ai = await import('../src/ai/callIntelligence.js');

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

const GOOD = {
  summary: 'Customer asked about the annual plan. Agent explained pricing and agreed to call back on Friday at 11 am.',
  sentiment: 'Positive',
  checks: {
    greeting: { result: 'pass', note: 'Introduced self and company.' },
    need: { result: 'pass', note: 'Asked about team size.' },
    explanation: { result: 'pass', note: 'Clear pricing.' },
    objections: { result: 'na', note: 'No objections raised.' },
    next_step: { result: 'fail', note: 'Callback time was vague.' },
    close: { result: 'pass', note: 'Thanked the customer.' },
    compliance: { result: 'pass', note: 'No pressure.' },
  },
  coaching: 'Confirm the exact callback time before ending the call.',
};
const TRANSCRIPT = 'Hello, this is Priya from MY CONNECT. I wanted to tell you about our annual plan and the pricing for your team.';
const calls = { transcribe: 0, complete: 0 };
const stub = (over = {}) => ai._setProviders({
  transcribe: async () => { calls.transcribe++; return over.transcript ?? TRANSCRIPT; },
  complete: async () => { calls.complete++; if (over.fail) throw new Error('boom'); return JSON.stringify(over.result ?? GOOD); },
});

async function uploadFor(callId) {
  const form = new FormData();
  form.append('audio', new Blob([Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(2044, 1)])], { type: 'audio/webm' }), 'call.webm');
  return req('priya', `/calls/${callId}/recording`, { method: 'POST', form });
}
async function answeredCallOf(userId) {
  return (await q(`SELECT c.id FROM calls c LEFT JOIN call_recordings r ON r.call_id = c.id
    WHERE c.employee_id = ? AND c.answered_at IS NOT NULL AND r.id IS NULL ORDER BY c.started_at DESC LIMIT 1`).get(userId)).id;
}

before(async () => {
  const app = await bootstrap();
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [k, e] of Object.entries({ super: 'superadmin', chnAdmin: 'chennai.admin', blrAdmin: 'bengaluru.admin', chnTl: 'chennai.tl', priya: 'priya' })) {
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${e}@myconnect.demo`, password: DEMO_PASSWORD }) });
    const d = await r.json();
    tokens[k] = d.token; users[k] = d.user;
  }
});
after(() => new Promise(r => { server.close(r); server.closeAllConnections(); }));

test('score comes from the rubric weights, not the model', () => {
  const r = ai.parseAnalysis(JSON.stringify(GOOD));
  // Scored: greeting 10 + need 20 + explanation 20 + next_step 20 + close 5 + compliance 10 = 85; earned 65.
  assert.equal(r.score, Math.round((65 / 85) * 100));
  assert.equal(r.sentiment, 'positive');
  assert.equal(r.checks.find(c => c.key === 'objections').result, 'na');

  const bad = ai.parseAnalysis(JSON.stringify({ ...GOOD, checks: { ...GOOD.checks, next_step: { result: 'pass' }, compliance: { result: 'fail', note: 'Promised a discount that does not exist.' } } }));
  assert.equal(bad.score, 40, 'a compliance failure caps the score');
  assert.throws(() => ai.parseAnalysis('not json'));
  assert.throws(() => ai.parseAnalysis('{"summary":""}'));
});

test('saving a recording queues the analysis; summary and QA land in the CRM', async () => {
  stub();
  const callId = (await answeredCallOf(users.priya.id));
  const up = await uploadFor(callId);
  assert.equal(up.status, 201, JSON.stringify(up.data));
  await ai.analysisIdle();

  const row = (await q('SELECT qa_status, qa_score, transcript FROM call_recordings WHERE call_id = ?').get(callId));
  assert.equal(row.qa_status, 'done');
  assert.equal(row.qa_score, 76);
  assert.equal(row.transcript, TRANSCRIPT);
  assert.equal((await q('SELECT ai_summary FROM calls WHERE id = ?').get(callId)).ai_summary, GOOD.summary);

  // The employee sees the summary and feedback on their own call, never the transcript (Rule 6).
  const mine = await req('priya', `/calls/${callId}/insights`);
  assert.equal(mine.status, 200);
  assert.equal(mine.data.qa.score, 76);
  assert.equal(mine.data.qa.coaching, GOOD.coaching);
  assert.ok(!('transcript' in mine.data));
  const list = await req('priya', '/calls?pageSize=100');
  assert.equal(list.data.items.find(c => c.id === callId).qa.score, 76);

  // Team leader: feedback but no transcript. Branch admin: transcript, audited.
  const tl = await req('chnTl', `/calls/${callId}/insights`);
  assert.equal(tl.status, 200);
  assert.ok(!('transcript' in tl.data));
  const admin = await req('chnAdmin', `/calls/${callId}/insights`);
  assert.equal(admin.data.transcript, TRANSCRIPT);
  assert.ok((await q(`SELECT 1 FROM audit_events WHERE action = 'transcript.viewed' AND actor_id = ? AND entity_id = ?`).get(users.chnAdmin.id, callId)));

  // Another branch cannot see it at all (Rule 10).
  assert.equal((await req('blrAdmin', `/calls/${callId}/insights`)).status, 404);
});

test('silence is not scored, AI switched off is skipped, and admins can run it again', async () => {
  stub({ transcript: 'Thank you.' });
  const silent = (await answeredCallOf(users.priya.id));
  await uploadFor(silent);
  await ai.analysisIdle();
  const s = (await q('SELECT qa_status, qa_score FROM call_recordings WHERE call_id = ?').get(silent));
  assert.equal(s.qa_status, 'skipped');
  assert.equal(s.qa_score, null);

  ai._setProviders({ transcribe: async () => { throw Object.assign(new Error('off'), { code: 'NOT_CONFIGURED' }); } });
  const off = (await answeredCallOf(users.priya.id));
  await uploadFor(off);
  await ai.analysisIdle();
  assert.equal((await q('SELECT qa_status FROM call_recordings WHERE call_id = ?').get(off)).qa_status, 'skipped');

  // Only administrators may re-run.
  assert.equal((await req('priya', `/calls/${off}/insights`, { method: 'POST', body: {} })).status, 403);
  stub();
  const again = await req('chnAdmin', `/calls/${off}/insights`, { method: 'POST', body: {} });
  assert.equal(again.status, 202);
  await ai.analysisIdle();
  assert.equal((await q('SELECT qa_status FROM call_recordings WHERE call_id = ?').get(off)).qa_status, 'done');
  assert.ok((await q(`SELECT 1 FROM audit_events WHERE action = 'call.reanalysed' AND entity_id = ?`).get(off)));
});

test('a model failure marks the call failed without breaking the queue', async () => {
  stub({ fail: true });
  const bad = (await answeredCallOf(users.priya.id));
  await uploadFor(bad);
  await ai.analysisIdle();
  assert.equal((await q('SELECT qa_status FROM call_recordings WHERE call_id = ?').get(bad)).qa_status, 'failed');

  stub();
  const next = (await answeredCallOf(users.priya.id));
  await uploadFor(next);
  await ai.analysisIdle();
  assert.equal((await q('SELECT qa_status FROM call_recordings WHERE call_id = ?').get(next)).qa_status, 'done');
});

test('the call quality report lists scored calls, scoped like every report', async () => {
  const range = `&from=${new Date(Date.now() - 300 * 86400000).toISOString()}&to=${new Date(Date.now() + 86400000).toISOString()}`;
  const mine = await req('priya', `/reports/quality?x=1${range}`);
  assert.equal(mine.status, 200);
  const scored = (await q(`SELECT COUNT(*) AS n FROM call_recordings WHERE employee_id = ? AND qa_status = 'done'`).get(users.priya.id)).n;
  assert.equal(mine.data.rows.length, scored);
  assert.ok(mine.data.rows.some(r => r.score === 76));
  assert.ok(!mine.data.columns.some(c => c.key === 'employee'));
  const blr = (await req('blrAdmin', `/reports/quality?x=1${range}`)).data;
  const blrNames = new Set((await q('SELECT name FROM users WHERE branch_id = ?').all(users.blrAdmin.branchId)).map(r => r.name));
  assert.ok(blr.rows.length >= 1 && blr.rows.every(r => blrNames.has(r.employee)));
});

test('a fresh demo database comes with recorded, AI-reviewed calls in every branch', async () => {
  const rows = (await q(`SELECT r.storage_key, r.qa_status, r.qa_score, c.branch_id, c.duration_sec, r.duration_sec AS rec_sec FROM call_recordings r JOIN calls c ON c.id = r.call_id WHERE r.storage_key LIKE 'demo-%'`).all());
  assert.equal(rows.length, 5);
  assert.ok(rows.every(r => r.qa_status === 'done' && r.qa_score !== null && r.duration_sec === r.rec_sec));
  assert.equal(new Set(rows.map(r => r.branch_id)).size, 3);
  assert.ok(rows.some(r => r.qa_score < 60), 'one deliberately poor call for the demo');

  // Bengaluru's admin sees only the Bengaluru review, and can play it.
  const vault = await req('blrAdmin', '/recordings?pageSize=100');
  const demo = vault.data.items.filter(c => c.recording?.qaStatus === 'done');
  assert.equal(demo.length, 1);
  const res = await fetch(`${base}/calls/${demo[0].id}/recording`, { headers: { Authorization: `Bearer ${tokens.blrAdmin}` } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /audio\/wav/);

  // Seeding again changes nothing.
  const { seedDemoRecordings } = await import('../src/db/seedRecordings.js');
  assert.equal((await seedDemoRecordings()), 0);
  assert.equal((await q(`SELECT COUNT(*) AS n FROM call_recordings WHERE storage_key LIKE 'demo-%'`).get()).n, 5);
});

// Close the MySQL pool last, so the test process can exit.
after(async () => { const { closeDb } = await import('../src/db/index.js'); await closeDb(); });
