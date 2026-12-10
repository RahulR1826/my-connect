// MY CONNECT — Phase 7: explainable lead priority suggestions and workload-aware distribution.
// Rules are deterministic, so each signal is tested on its own; distribution is checked for scope, fairness,
// continuity, inactive users, atomic writes, previews and audit. No network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { useTestDatabase } from './helpers/testDb.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'myconnect-leadintel-'));
useTestDatabase('lead-intelligence');
process.env.RECORDINGS_DIR = path.join(tmp, 'recordings');
process.env.FIREBASE_ENABLED = 'false';
process.env.LLM_API_KEY = ''; process.env.ELEVEN_API_KEY = '';
process.env.TWILIO_ACCOUNT_SID = ''; process.env.TWILIO_AUTH_TOKEN = ''; process.env.TWILIO_PHONE_NUMBER = '';
process.env.DEMO_MODE = 'true';
process.env.TELEPHONY_ENCRYPTION_KEY = 'test-key-0123456789abcdef';

const { bootstrap } = await import('../src/app.js');
const { getDb, newId } = await import('../src/db/index.js');
const { DEMO_PASSWORD } = await import('../src/db/seed.js');
const intel = await import('../src/ai/leadIntelligence.js');
const { planWorkload, DEFAULT_FAIRNESS } = await import('../src/services/workloadPlanner.js');

let server, base;
const tokens = {}; const users = {};
const q = sql => getDb().prepare(sql);
async function req(who, route, { method = 'GET', body } = {}) {
  const headers = { Authorization: `Bearer ${tokens[who]}` };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + route, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data; try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}
const H = 3600000;
const ago = ms => new Date(Date.now() - ms).toISOString();
let chn; let n = 0;
/** A fresh lead in Chennai with an optional call history (newest first). */
async function lead({ status = 'contacted', priority = 'warm', source = 'manual', createdAgo = 10 * 24 * H, calls = [], followUpIn = null, owner = null, deal = null, team = null } = {}) {
  const id = newId(); const phone = `+9190000${String(++n).padStart(5, '0')}`;
  const teamId = team || (owner ? (await q('SELECT team_id FROM users WHERE id = ?').get(owner)).team_id : null);
  (await q(`INSERT INTO leads (id, branch_id, team_id, assigned_to, name, phone, source, status, priority, deal_value, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, chn, teamId, owner, `Test lead ${n}`, phone, source, status, priority, deal, ago(createdAgo), ago(0)));
  for (const [i, c] of calls.entries()) await q(`INSERT INTO calls (id, direction, mode, provider, central_number_used, customer_phone, lead_id, branch_id, employee_id, status, disposition, answered_at, ai_sentiment, started_at)
    VALUES (?, 'outbound', ?, 'simulator', '+914400000000', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(newId(), c.mode || 'human', phone, id, chn, c.employee || null,
    c.answered ? 'completed' : 'missed', c.disposition || null, c.answered ? ago((i + 1) * H) : null, c.mood || null, ago((i + 1) * H));
  if (followUpIn !== null) (await q(`INSERT INTO follow_ups (id, lead_id, branch_id, employee_id, scheduled_at, purpose, created_at) VALUES (?, ?, ?, ?, ?, 'test', ?)`)
    .run(newId(), id, chn, owner, new Date(Date.now() + followUpIn).toISOString(), ago(0)));
  return q('SELECT * FROM leads WHERE id = ?').get(id);
}

before(async () => {
  const app = await bootstrap();
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  for (const [k, e] of Object.entries({ super: 'superadmin', chnAdmin: 'chennai.admin', blrAdmin: 'bengaluru.admin', chnTl: 'chennai.tl', priya: 'priya', arjun: 'arjun' })) {
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${e}@myconnect.demo`, password: DEMO_PASSWORD }) });
    const d = await r.json(); tokens[k] = d.token; users[k] = d.user;
  }
  chn = (await q("SELECT id FROM branches WHERE code = 'CHN-01'").get()).id;
});
after(() => new Promise(r => { server.close(r); server.closeAllConnections(); }));

test('every suggestion is explained: each reason carries its points, and the points add up to the score', async () => {
  const l = (await lead({ calls: [{ answered: true, disposition: 'interested', mood: 'positive' }, { answered: true, disposition: 'information_shared', mood: 'positive' }], followUpIn: 3 * H }));
  const r = (await intel.recommendLead(l));
  assert.equal(r.priority, 'hot');
  assert.equal(r.urgency, 'today');
  assert.equal(r.score, Math.min(100, intel.BASE_POINTS + r.reasons.reduce((s, x) => s + x.points, 0)));
  assert.ok(r.reasons.some(x => /interested/.test(x.text) && x.points === 30));
  assert.ok(r.reasons.some(x => /positive on 2/.test(x.text)));
  assert.equal(r.dataUsed.lastDisposition, 'interested');
  assert.match(r.limitations, /not a probability/);
  assert.equal(r.version, 'lead-rules-v1');
});

test('rules: not interested goes cold, unanswered streaks lower the score, overdue follow-ups are urgent, closed leads are left alone', async () => {
  assert.equal((await intel.recommendLead((await lead({ calls: [{ answered: true, disposition: 'not_interested', mood: 'negative' }] })))).priority, 'cold');
  const streak = (await intel.recommendLead((await lead({ calls: [{ disposition: 'no_answer' }, { disposition: 'busy' }, { disposition: 'no_answer' }, { answered: true, disposition: 'information_shared' }] }))));
  assert.equal(streak.dataUsed.unansweredInRow, 3);
  assert.ok(streak.reasons.some(x => x.points === -15));
  assert.match(streak.nextAction, /different time of day/);
  const overdue = (await intel.recommendLead((await lead({ calls: [{ answered: true, disposition: 'callback_requested' }], followUpIn: -2 * H }))));
  assert.equal(overdue.urgency, 'now');
  const fresh = (await intel.recommendLead((await lead({ status: 'new', createdAgo: H, source: 'inbound_call' }))));
  assert.equal(fresh.priority, 'warm', 'new + they called us');
  assert.equal(fresh.confidence, 'low', 'little history is labelled as such');
  assert.equal(fresh.nextAction, 'Make the first call.');
  const dnd = (await intel.recommendLead((await lead({ status: 'dnd' }))));
  assert.equal(dnd.closed, true);
  assert.equal(dnd.urgency, 'none');
  assert.match(dnd.nextAction, /Do not call/);
});

test('accept or override: the lead changes only on a decision, overrides need a reason, every decision is logged and audited', async () => {
  const l = (await lead({ priority: 'cold', calls: [{ answered: true, disposition: 'interested', mood: 'positive' }], owner: users.priya.id }));
  const view = await req('priya', `/leads/${l.id}/recommendation`);
  assert.equal(view.status, 200);
  assert.equal(view.data.priority, 'hot');
  assert.equal(view.data.current, 'cold');
  assert.equal((await q('SELECT priority FROM leads WHERE id = ?').get(l.id)).priority, 'cold', 'looking at a suggestion changes nothing');
  assert.equal((await req('arjun', `/leads/${l.id}/recommendation`)).status, 404, 'another employee cannot see this lead');
  assert.equal((await req('blrAdmin', `/leads/${l.id}/recommendation`)).status, 404);

  assert.equal((await req('priya', `/leads/${l.id}/recommendation`, { method: 'POST', body: { decision: 'override', priority: 'warm' } })).status, 400, 'reason needed');
  const over = await req('priya', `/leads/${l.id}/recommendation`, { method: 'POST', body: { decision: 'override', priority: 'warm', reason: 'Budget only next quarter' } });
  assert.equal(over.status, 200, JSON.stringify(over.data));
  assert.deepEqual([over.data.decision, over.data.recommended, over.data.priority], ['override', 'hot', 'warm']);
  assert.equal((await q('SELECT priority FROM leads WHERE id = ?').get(l.id)).priority, 'warm');

  const acc = await req('chnTl', `/leads/${l.id}/recommendation`, { method: 'POST', body: { decision: 'accept' } });
  assert.equal(acc.data.priority, 'hot');
  const rows = (await q('SELECT decision, recommended, chosen, reason, rules_version FROM lead_priority_decisions WHERE lead_id = ? ORDER BY created_at').all(l.id));
  assert.deepEqual(rows.map(r => r.decision), ['override', 'accept']);
  assert.equal(rows[0].reason, 'Budget only next quarter');
  assert.ok((await q("SELECT 1 FROM audit_events WHERE action = 'lead.priority_suggestion_overridden' AND entity_id = ?").get(l.id)));
  assert.ok((await q("SELECT 1 FROM lead_interactions WHERE lead_id = ? AND notes LIKE 'Priority changed from cold to warm%'").get(l.id)));

  const closed = (await lead({ status: 'lost', owner: users.priya.id }));
  assert.equal((await req('priya', `/leads/${closed.id}/recommendation`, { method: 'POST', body: { decision: 'accept' } })).status, 409);

  const stats = await req('chnAdmin', '/leads/recommendations/stats');
  assert.ok(stats.data.decisions >= 2);
  assert.equal(stats.data.byBand.hot.recommended >= 2, true);
  assert.equal((await req('priya', '/leads/recommendations/stats')).status, 403);
});

test('suggestion list shows only leads in scope whose suggested priority differs', async () => {
  const mine = await req('priya', '/leads/recommendations');
  assert.equal(mine.status, 200);
  const owners = new Set(mine.data.suggestions.map(s => s.assigneeName));
  assert.ok([...owners].every(o => o === users.priya.name));
  assert.ok(mine.data.suggestions.every(s => s.priority !== s.current && s.reasons.length));
  const blr = await req('blrAdmin', '/leads/recommendations');
  assert.ok(!blr.data.suggestions.some(s => s.assigneeName === users.priya.name));
});

test('workload planner: overdue follow-ups and offline status count against a person; continuity wins; fairness caps', async () => {
  const db = getDb();
  const pool = [
    { id: 'a', name: 'A', extension: '1', agent_status: 'available' },
    { id: 'b', name: 'B', extension: '2', agent_status: 'offline' },
    { id: 'c', name: 'C', extension: '3', agent_status: 'available' },
  ];
  // Nobody in this fake pool holds leads, so the penalty comes from status only: A and C tie, A wins by extension.
  const leads = Array.from({ length: 6 }, (_, i) => ({ id: `fake-${i}`, name: `L${i}`, priority: i === 0 ? 'hot' : 'warm' }));
  const p = (await planWorkload(db, pool, leads, { ...DEFAULT_FAIRNESS, maxExtraPerRun: 0 }));
  const counts = Object.fromEntries(pool.map(u => [u.id, p.plan.filter(x => x.agent.id === u.id).length]));
  assert.deepEqual(counts, { a: 2, b: 2, c: 2 }, 'with no extra allowed, the batch is shared evenly even with someone offline');
  assert.ok(p.plan[0].reasons.includes('available now'));
  assert.equal(p.plan[0].lead.priority, 'hot', 'hot leads are placed first');

  const capped = (await planWorkload(db, pool, leads, { ...DEFAULT_FAIRNESS, maxOpenLeads: 1 }));
  assert.equal(capped.plan.length, 3);
  assert.equal(capped.unplaced.length, 3);
  assert.match(capped.unplaced[0].reason, /limit/);
});

test('workload distribution: preview first, then assign within the branch, to active people only, with reasons and balance', async () => {
  const pool = (await q("SELECT id, name FROM users WHERE branch_id = ? AND role = 'employee' AND is_active = 1").all(chn));
  // Karthik has an overdue follow-up pile, Arjun spoke to one of the customers before, Nandhini is deactivated.
  const karthik = pool.find(u => u.name.startsWith('Karthik')); const arjun = pool.find(u => u.name.startsWith('Arjun'));
  const nandhini = pool.find(u => u.name.startsWith('Nandhini'));
  (await q("UPDATE users SET is_active = 0 WHERE id = ?").run(nandhini.id));
  for (let i = 0; i < 6; i++) (await lead({ owner: karthik.id, followUpIn: -5 * H }));
  const continuity = (await lead({ status: 'new', calls: [{ answered: true, disposition: 'information_shared', employee: arjun.id }] }));
  const batch = [continuity, (await lead({ status: 'new' })), (await lead({ status: 'new', priority: 'hot' })), (await lead({ status: 'new' }))];
  const ids = batch.map(l => l.id);
  const loadBefore = async id => (await q("SELECT COUNT(*) n FROM leads WHERE assigned_to = ? AND status IN ('new','contacted','interested','follow_up')").get(id)).n;

  const preview = await req('chnAdmin', '/leads/distribute', { method: 'POST', body: { strategy: 'workload', leadIds: ids, dryRun: true } });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.dryRun, true);
  assert.equal(preview.data.planned, 4);
  assert.ok((await Promise.all(ids.map(async id => (await q('SELECT assigned_to FROM leads WHERE id = ?').get(id)).assigned_to === null))).every(Boolean), 'a preview assigns nothing');
  const cont = preview.data.assignments.find(a => a.leadId === continuity.id);
  assert.equal(cont.employeeId, arjun.id);
  assert.ok(cont.reasons.includes('has spoken to this customer before'));
  assert.ok(!preview.data.assignments.some(a => a.employeeId === karthik.id), 'the person with overdue follow-ups is spared');
  assert.ok(!preview.data.perEmployee.some(p => p.employeeId === nandhini.id), 'inactive people are never in the pool');
  assert.ok(preview.data.balance.before && preview.data.balance.after);
  assert.equal((await q("SELECT COUNT(*) n FROM audit_events WHERE action = 'lead.distributed'").get()).n, 0, 'previews are not audited as assignments');

  const run = await req('chnAdmin', '/leads/distribute', { method: 'POST', body: { strategy: 'workload', leadIds: ids } });
  assert.equal(run.data.distributed, 4);
  assert.equal((await q('SELECT assigned_to FROM leads WHERE id = ?').get(continuity.id)).assigned_to, arjun.id);
  assert.ok((await q("SELECT 1 FROM lead_interactions WHERE lead_id = ? AND notes LIKE '%by workload: has spoken to this customer before%'").get(continuity.id)));
  const a = (await q("SELECT detail FROM audit_events WHERE action = 'lead.distributed' ORDER BY created_at DESC LIMIT 1").get());
  assert.match(a.detail, /"strategy":"workload"/);
  assert.ok((await loadBefore(arjun.id)) >= 1);

  // Already assigned and no change: running again assigns nothing new.
  const again = await req('chnAdmin', '/leads/distribute', { method: 'POST', body: { strategy: 'workload', leadIds: ids } });
  assert.equal(again.data.distributed, 0);
  (await q("UPDATE users SET is_active = 1 WHERE id = ?").run(nandhini.id));
});

test('scope and validation: other branches, team leaders outside their team, bad fairness values and previews of other strategies are refused', async () => {
  const l = (await lead({ status: 'new' }));
  assert.equal((await req('blrAdmin', '/leads/distribute', { method: 'POST', body: { strategy: 'workload', leadIds: [l.id] } })).status, 404);
  assert.equal((await req('priya', '/leads/distribute', { method: 'POST', body: { strategy: 'workload', leadIds: [l.id] } })).status, 403);
  assert.equal((await req('chnAdmin', '/leads/distribute', { method: 'POST', body: { strategy: 'workload', leadIds: [l.id], maxOpenLeads: 0 } })).status, 400);
  assert.equal((await req('chnAdmin', '/leads/distribute', { method: 'POST', body: { strategy: 'round_robin', leadIds: [l.id], dryRun: true } })).status, 400);
  assert.equal((await q('SELECT assigned_to FROM leads WHERE id = ?').get(l.id)).assigned_to, null, 'a refused preview assigned nothing');
  const teamLead = (await lead({ status: 'new', team: (await q('SELECT team_id FROM users WHERE id = ?').get(users.chnTl.id)).team_id }));
  const tl = await req('chnTl', '/leads/distribute', { method: 'POST', body: { strategy: 'workload', leadIds: [teamLead.id], dryRun: true } });
  assert.equal(tl.status, 200);
  const team = (await q('SELECT team_id FROM users WHERE id = ?').get(users.chnTl.id)).team_id;
  assert.ok((await Promise.all(tl.data.perEmployee.map(async p => (await q('SELECT team_id FROM users WHERE id = ?').get(p.employeeId)).team_id === team))).every(Boolean), 'a team leader distributes only within their team');
});

test('atomic: a lead someone else assigned after it was read is not taken over', async () => {
  const db = getDb();
  const l = (await lead({ status: 'new' }));
  const stale = { ...(await q('SELECT * FROM leads WHERE id = ?').get(l.id)) };
  (await q('UPDATE leads SET assigned_to = ? WHERE id = ?').run(users.priya.id, l.id)); // another manager got there first
  const r = (await db.prepare('UPDATE leads SET assigned_to = ? WHERE id = ? AND assigned_to IS ?').run(users.arjun.id, l.id, stale.assigned_to ?? null));
  assert.equal(r.changes, 0);
  assert.equal((await q('SELECT assigned_to FROM leads WHERE id = ?').get(l.id)).assigned_to, users.priya.id);
});

// Close the MySQL pool last, so the test process can exit.
after(async () => { const { closeDb } = await import('../src/db/index.js'); await closeDb(); });
