// MY CONNECT — reports and exports (CSV, Excel, PDF), scoped by role and branch.
// Run: node --test tests/reports.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { useTestDatabase } from './helpers/testDb.js';

useTestDatabase('reports');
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

let server, base;
const tokens = {}; const users = {};
const q = sql => getDb().prepare(sql);

async function req(who, route, { method = 'GET', body } = {}) {
  const headers = { Authorization: `Bearer ${tokens[who]}` };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + route, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await res.arrayBuffer());
  let data; try { data = JSON.parse(buf.toString()); } catch { data = buf; }
  return { status: res.status, data, headers: res.headers, buf };
}
const range = '&from=2026-10-31T18:30:00.000Z&to=2026-12-31T18:30:00.000Z'; // IST midnights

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

test('each role sees the reports meant for it', async () => {
  const keys = async who => (await req(who, '/reports')).data.reports.map(r => r.key);
  assert.ok((await keys('super')).includes('branches'));
  assert.ok(!(await keys('chnAdmin')).includes('branches'));
  assert.deepEqual((await keys('priya')).sort(), ['agents', 'calls', 'followups', 'leads', 'outcomes', 'quality']);
  assert.equal((await req('priya', `/reports/branches?x=1${range}`)).status, 403);
  assert.equal((await req('chnAdmin', `/reports/nope?x=1${range}`)).status, 404);
});

test('reports never cross the branch (Rule 10)', async () => {
  const chnNames = new Set((await q(`SELECT name FROM users WHERE branch_id = ?`).all(users.chnAdmin.branchId)).map(r => r.name));
  const agents = (await req('chnAdmin', `/reports/agents?x=1${range}`)).data;
  assert.ok(agents.rows.length > 0);
  assert.ok(agents.rows.every(r => chnNames.has(r.name)));
  const blr = (await req('blrAdmin', `/reports/agents?x=1${range}`)).data;
  assert.ok(blr.rows.every(r => !chnNames.has(r.name)));

  const leads = (await req('blrAdmin', `/reports/leads?x=1${range}`)).data;
  const blrLeads = (await q('SELECT COUNT(*) AS n FROM leads WHERE branch_id = ?').get(users.blrAdmin.branchId)).n;
  assert.equal(leads.totalRows, blrLeads);

  // Team leader: own team only. Employee: own rows only, and no employee columns.
  const tl = (await req('chnTl', `/reports/agents?x=1${range}`)).data;
  const teamNames = new Set((await q('SELECT name FROM users WHERE team_id = ?').all(users.chnTl.teamId)).map(r => r.name));
  assert.ok(tl.rows.every(r => teamNames.has(r.name)));
  const mine = (await req('priya', `/reports/calls?x=1${range}`)).data;
  assert.ok(!mine.columns.some(c => c.key === 'employee'));
  assert.equal(mine.totalRows, (await q(`SELECT COUNT(*) AS n FROM calls WHERE employee_id = ? AND started_at >= '2026-10-31T18:30:00.000Z' AND started_at < '2026-12-31T18:30:00.000Z'`).get(users.priya.id)).n);
  const myAgents = (await req('priya', `/reports/agents?x=1${range}`)).data;
  assert.deepEqual(myAgents.rows.map(r => r.name), [users.priya.name]);
});

test('CSV export: UTF-8 with BOM, a header row, and formula injection neutralised', async () => {
  const branchId = users.chnAdmin.branchId;
  const created = await req('chnAdmin', '/leads', { method: 'POST', body: { name: '=HYPERLINK("http://evil.test","Click")', phone: '+919811100001', branchId } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const r = await req('chnAdmin', `/reports/leads?format=csv${range}`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/csv/);
  assert.match(r.headers.get('content-disposition'), /attachment; filename="myconnect-leads-\d{4}-\d{2}-\d{2}\.csv"/);
  const text = r.buf.toString('utf8');
  assert.equal(text.charCodeAt(0), 0xFEFF);
  assert.ok(text.slice(1).startsWith('Lead,Company,Phone'));
  assert.ok(text.includes(`"'=HYPERLINK(""http://evil.test"",""Click"")"`), 'formula cell is prefixed so spreadsheets show it as text');
  assert.ok(!/(^|,)=HYPERLINK/m.test(text));
  assert.ok((await q(`SELECT 1 FROM audit_events WHERE action = 'report.exported' AND actor_id = ?`).get(users.chnAdmin.id)));
});

test('Excel export opens with title, summary, typed cells and filters', async () => {
  const r = await req('chnAdmin', `/reports/agents?format=xlsx${range}`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /myconnect-agents-2026-11-01-to-2026-12-31\.xlsx/);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(r.buf);
  const ws = wb.worksheets[0];
  assert.equal(ws.getCell('A1').value, 'Agent performance');
  assert.match(String(ws.getCell('A2').value), /Chennai HQ/);
  assert.equal(ws.getCell('A4').value, 'Name');
  const callsCol = ws.getRow(4).values.indexOf('Calls');
  assert.equal(typeof ws.getRow(5).getCell(callsCol).value, 'number');
  assert.ok(ws.autoFilter);
});

test('PDF export is a real multi-page PDF for long reports', async () => {
  const r = await req('super', `/reports/calls?format=pdf${range}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.equal(r.buf.subarray(0, 5).toString(), '%PDF-');
  const pages = (r.buf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
  assert.ok(pages >= 2, `expected several pages, got ${pages}`);
  const small = await req('priya', `/reports/outcomes?format=pdf${range}`);
  assert.equal((small.buf.toString('latin1').match(/\/Type \/Page\b/g) || []).length, 1, 'footer must not spill onto a blank page');
});

test('bad formats and ranges are rejected', async () => {
  assert.equal((await req('chnAdmin', `/reports/agents?format=docx${range}`)).status, 400);
  assert.equal((await req('chnAdmin', '/reports/agents?from=2026-12-10T00:00:00Z&to=2026-12-01T00:00:00Z')).status, 400);
});

// ── Dashboard: previous period, trend buckets, activity, follow-up queue, QA ─────
const week = '&from=2026-11-24T18:30:00.000Z&to=2026-12-01T18:30:00.000Z';

test('dashboard compares with the previous period of the same length, in scope', async () => {
  const d = (await req('chnAdmin', `/dashboard?x=1${week}`)).data;
  assert.equal(d.previous.range.to, d.range.from);
  assert.equal(new Date(d.previous.range.to) - new Date(d.previous.range.from), new Date(d.range.to) - new Date(d.range.from));
  const n = async (from, to, where, ...p) => (await q(`SELECT COUNT(*) AS n FROM calls WHERE ${where} AND started_at >= ? AND started_at < ?`).get(...p, from, to)).n;
  assert.equal(d.previous.calls.total, (await n(d.previous.range.from, d.previous.range.to, 'branch_id = ?', users.chnAdmin.branchId)));
  assert.equal(d.calls.total, (await n(d.range.from, d.range.to, 'branch_id = ?', users.chnAdmin.branchId)));
  assert.deepEqual(d.targets, { answerRate: 80, qaScore: 75, followUpsDone: 90 });

  // An employee's previous period counts only their own calls.
  const mine = (await req('priya', `/dashboard?x=1${week}`)).data;
  assert.equal(mine.previous.calls.total, (await n(mine.previous.range.from, mine.previous.range.to, 'employee_id = ?', users.priya.id)));
  assert.equal(mine.performance, undefined);
});

test('dashboard trend groups by day, week or month', async () => {
  const days = (await req('chnAdmin', '/dashboard?trend=day')).data;
  assert.equal(days.trendBucket, 'day');
  assert.ok(days.trend.length > 0 && days.trend.length <= 14);
  assert.ok(days.trend.every(t => typeof t.conversions === 'number'));
  const weeks = (await req('chnAdmin', '/dashboard?trend=week')).data;
  assert.ok(weeks.trend.length > 0 && weeks.trend.length <= 12);
  assert.ok(weeks.trend.every(t => new Date(t.day + 'T00:00:00Z').getUTCDay() === 1), 'weeks start on Monday');
  const months = (await req('super', '/dashboard?trend=month')).data;
  assert.ok(months.trend.length > 0 && months.trend.length <= 12);
  assert.ok(months.trend.every(t => t.day.endsWith('-01')));
  // Buckets add up to the same calls whichever way they are grouped, within the shared window.
  const sum = rows => rows.reduce((s, r) => s + r.total, 0);
  assert.ok(sum(weeks.trend) >= sum(days.trend));
  assert.equal((await req('chnAdmin', '/dashboard?trend=year')).status, 400);
});

test('dashboard activity and follow-up queue stay in scope (Rule 10)', async () => {
  const chn = users.chnAdmin.branchId;
  const blr = (await req('blrAdmin', '/dashboard')).data;
  const callBranch = async id => (await q('SELECT branch_id FROM calls WHERE id = ?').get(id)).branch_id;
  const fuRow = id => q('SELECT branch_id, employee_id, status, scheduled_at FROM follow_ups WHERE id = ?').get(id);
  assert.ok(blr.activity.length > 0);
  for (const a of blr.activity) {
    const branch = a.kind === 'call' ? (await callBranch(a.call.id)) : (await fuRow(a.followUp.id)).branch_id;
    assert.equal(branch, users.blrAdmin.branchId);
    assert.notEqual(branch, chn);
  }
  assert.ok(blr.activity.every((a, i, all) => i === 0 || all[i - 1].at >= a.at), 'newest first');

  const mine = (await req('priya', '/dashboard')).data;
  for (const a of mine.activity) {
    if (a.kind === 'call') assert.equal((await q('SELECT employee_id FROM calls WHERE id = ?').get(a.call.id)).employee_id, users.priya.id);
    else assert.equal((await fuRow(a.followUp.id)).employee_id, users.priya.id);
  }
  for (const f of mine.followUpQueue) {
    const row = (await fuRow(f.id));
    assert.equal(row.employee_id, users.priya.id);
    assert.equal(row.status, 'pending');
    assert.equal(f.isOverdue, row.scheduled_at < new Date().toISOString());
  }
  const queue = (await req('chnAdmin', '/dashboard')).data.followUpQueue;
  assert.ok((await Promise.all(queue.map(async f => (await fuRow(f.id)).branch_id === chn))).every(Boolean));
  assert.ok(queue.every((f, i, all) => i === 0 || all[i - 1].scheduledAt <= f.scheduledAt), 'oldest due first');
});

test('agent board carries each agent\'s average QA score', async () => {
  const d = (await req('chnAdmin', `/dashboard?x=1${range}`)).data;
  const avg = async id => (await q(`SELECT AVG(r.qa_score) AS a FROM call_recordings r JOIN calls c ON c.id = r.call_id
    WHERE c.employee_id = ? AND r.qa_status = 'done' AND c.started_at >= '2026-10-31T18:30:00.000Z' AND c.started_at < '2026-12-31T18:30:00.000Z'`).get(id)).a;
  for (const r of d.performance) {
    const a = (await avg(r.id));
    assert.equal(r.qaAvg, a == null ? null : Math.round(a), r.name);
  }
  assert.ok(d.performance.some(r => r.qaAvg != null), 'the demo seed has reviewed calls in Chennai');
  const scored = (await q(`SELECT AVG(r.qa_score) AS a FROM call_recordings r JOIN calls c ON c.id = r.call_id
    WHERE c.branch_id = ? AND r.qa_status = 'done' AND c.started_at >= '2026-10-31T18:30:00.000Z' AND c.started_at < '2026-12-31T18:30:00.000Z'`).get(users.chnAdmin.branchId)).a;
  assert.equal(d.calls.qaAvg, scored == null ? null : Math.round(scored));
});

// ── Dashboard widgets: CRM and ERP ──────────────────────────────────────────
const leadRow = id => q('SELECT * FROM leads WHERE id = ?').get(id);

test('lead funnel: stages shrink, rates are stage to stage, lost reasons from dispositions', async () => {
  for (const win of ['30d', '90d', 'year']) {
    const f = (await req('chnAdmin', `/dashboard/funnel?window=${win}`)).data;
    assert.equal(f.window, win);
    assert.deepEqual(f.stages.map(s => s.key), ['new', 'contacted', 'interested', 'follow_up', 'converted']);
    f.stages.forEach((s, i) => {
      if (i === 0) return assert.equal(s.fromPrevious, null);
      assert.ok(s.count <= f.stages[i - 1].count, `${s.key} is a subset of the stage before`);
      assert.equal(s.fromPrevious, f.stages[i - 1].count ? Math.round((s.count / f.stages[i - 1].count) * 1000) / 10 : 0);
    });
    const cohort = (await q('SELECT COUNT(*) AS n FROM leads WHERE branch_id = ? AND created_at >= ? AND created_at < ?').get(users.chnAdmin.branchId, f.from, f.to)).n;
    assert.equal(f.stages[0].count, cohort);
    assert.deepEqual(f.lostReasons.map(r => r.reason), ['not_interested', 'wrong_number', 'dnd_requested']);
    const lost = (await q(`SELECT COUNT(*) AS n FROM calls WHERE branch_id = ? AND disposition = 'not_interested' AND started_at >= ? AND started_at < ?`).get(users.chnAdmin.branchId, f.from, f.to)).n;
    assert.equal(f.lostReasons[0].count, lost);
  }
  const mine = (await req('priya', '/dashboard/funnel?window=year')).data;
  const myCohort = (await q('SELECT COUNT(*) AS n FROM leads WHERE assigned_to = ? AND created_at >= ?').get(users.priya.id, mine.from)).n;
  assert.equal(mine.stages[0].count, myCohort);
  assert.equal((await req('chnAdmin', '/dashboard/funnel?window=7d')).status, 400);
});

test('monthly goal: derived until an admin sets it, then scoped and audited', async () => {
  const d = (await req('chnAdmin', '/dashboard')).data.goal;
  assert.ok(d.target >= 5);
  assert.ok(['derived', 'set'].includes(d.targetSource));
  assert.equal(d.forecast, Math.round((d.achieved / d.daysElapsed) * d.daysInMonth));
  assert.equal(d.weeks.reduce((s, w) => s + w.conversions, 0), d.achieved);

  assert.equal((await req('chnAdmin', '/dashboard/target', { method: 'PUT', body: { monthlyConversions: 40 } })).status, 200);
  const after = (await req('chnAdmin', '/dashboard')).data.goal;
  assert.equal(after.target, 40);
  assert.equal(after.targetSource, 'set');
  assert.ok((await q(`SELECT 1 FROM audit_events WHERE action = 'target.updated' AND actor_id = ?`).get(users.chnAdmin.id)));
  // A branch admin cannot set another branch; team leaders and employees cannot set any.
  assert.equal((await req('chnAdmin', '/dashboard/target', { method: 'PUT', body: { branchId: users.blrAdmin.branchId, monthlyConversions: 9 } })).status, 403);
  assert.equal((await req('chnTl', '/dashboard/target', { method: 'PUT', body: { monthlyConversions: 9 } })).status, 403);
  assert.equal((await req('priya', '/dashboard/target', { method: 'PUT', body: { monthlyConversions: 9 } })).status, 403);
  assert.equal((await req('super', '/dashboard/target', { method: 'PUT', body: { branchId: users.blrAdmin.branchId, monthlyConversions: 0 } })).status, 400);
  // An employee carries a share of the branch goal.
  const mine = (await req('priya', '/dashboard')).data.goal;
  assert.equal(mine.share, 'person');
  assert.ok(mine.target >= 1 && mine.target < 40);
});

test('going cold: open hot or warm leads, quiet for N days, none booked ahead, in scope', async () => {
  const d = (await req('chnAdmin', '/dashboard?coldDays=5')).data.coldLeads;
  assert.equal(d.days, 5);
  assert.ok(d.items.length <= 8 && d.items.length <= d.total);
  const cutoff = Date.now() - 5 * 86400000;
  for (const l of d.items) {
    const r = (await leadRow(l.id));
    assert.equal(r.branch_id, users.chnAdmin.branchId);
    assert.ok(['hot', 'warm'].includes(r.priority));
    assert.ok(['new', 'contacted', 'interested', 'follow_up'].includes(r.status));
    assert.ok(new Date(r.last_call_at || r.created_at).getTime() < cutoff);
    assert.ok(l.daysSince >= 5);
  }
  // Snoozing books a follow-up seven days out, which takes the lead off the list.
  if (d.items.length) {
    const lead = d.items[0];
    const at = new Date(Date.now() + 7 * 86400000).toISOString();
    assert.equal((await req('chnAdmin', '/follow-ups', { method: 'POST', body: { leadId: lead.id, scheduledAt: at, purpose: 'Snoozed: going cold' } })).status, 201);
    const again = (await req('chnAdmin', '/dashboard?coldDays=5')).data.coldLeads;
    assert.ok(!again.items.some(l => l.id === lead.id));
    assert.equal(again.total, d.total - 1);
  }
  const mine = (await req('priya', '/dashboard?coldDays=1')).data.coldLeads;
  assert.ok((await Promise.all(mine.items.map(async l => (await leadRow(l.id)).assigned_to === users.priya.id))).every(Boolean));
});

test('lead sources: counts, shares and conversion per source, in scope', async () => {
  const d = (await req('blrAdmin', '/dashboard')).data.sources;
  const total = (await q('SELECT COUNT(*) AS n FROM leads WHERE branch_id = ?').get(users.blrAdmin.branchId)).n;
  assert.equal(d.total, total);
  assert.equal(d.sources.reduce((s, x) => s + x.count, 0), total);
  for (const s of d.sources) {
    const n = (await q('SELECT COUNT(*) AS n, SUM(status = \'converted\') AS c FROM leads WHERE branch_id = ? AND source = ?').get(users.blrAdmin.branchId, s.source));
    assert.equal(s.count, n.n);
    assert.equal(s.converted, n.c || 0);
  }
  assert.ok(['excel_import', 'csv_import', 'inbound_call', 'manual'].every(k => d.sources.some(s => s.source === k)));
});

test('this week\'s follow-ups run Monday to Sunday with done and overdue states', async () => {
  const d = (await req('chnAdmin', '/dashboard')).data.week;
  assert.equal(d.days.length, 7);
  assert.equal(new Date(d.days[0] + 'T00:00:00Z').getUTCDay(), 1, 'starts on Monday');
  for (const f of d.items) {
    const r = (await q('SELECT * FROM follow_ups WHERE id = ?').get(f.id));
    assert.equal(r.branch_id, users.chnAdmin.branchId);
    assert.ok(r.scheduled_at >= d.from && r.scheduled_at < d.to);
    assert.notEqual(r.status, 'canceled');
    assert.equal(f.state, r.status === 'completed' ? 'done' : (r.status === 'missed' || r.scheduled_at < new Date().toISOString()) ? 'overdue' : 'pending');
    assert.ok(d.days.includes(f.day));
  }
  const mine = (await req('priya', '/dashboard')).data.week;
  assert.ok((await Promise.all(mine.items.map(async f => (await q('SELECT employee_id FROM follow_ups WHERE id = ?').get(f.id)).employee_id === users.priya.id))).every(Boolean));
});

test('team workload: per-agent load and the unassigned queue, for branch admins and team leaders only', async () => {
  const d = (await req('chnAdmin', '/dashboard')).data.workload;
  const chn = users.chnAdmin.branchId;
  assert.ok(d.agents.length > 0);
  for (const a of d.agents) {
    assert.equal((await q('SELECT branch_id FROM users WHERE id = ?').get(a.id)).branch_id, chn);
    assert.equal(a.openLeads, (await q(`SELECT COUNT(*) AS n FROM leads WHERE assigned_to = ? AND status IN ('new','contacted','interested','follow_up')`).get(a.id)).n);
  }
  assert.equal(d.unassignedTotal, (await q(`SELECT COUNT(*) AS n FROM leads WHERE branch_id = ? AND assigned_to IS NULL AND status IN ('new','contacted','interested','follow_up')`).get(chn)).n);
  assert.ok((await Promise.all(d.unassigned.map(async l => { const r = await leadRow(l.id); return r.branch_id === chn && !r.assigned_to; }))).every(Boolean));
  assert.equal((await req('super', '/dashboard')).data.workload, undefined);
  assert.equal((await req('priya', '/dashboard')).data.workload, undefined);
  const tl = (await req('chnTl', '/dashboard')).data.workload;
  assert.ok((await Promise.all(tl.agents.map(async a => (await q('SELECT team_id FROM users WHERE id = ?').get(a.id)).team_id === users.chnTl.teamId))).every(Boolean));

  // Auto-assign: each unassigned lead goes to whoever holds the fewest open leads.
  if (d.unassignedTotal) {
    const r = await req('chnAdmin', '/leads/distribute', { method: 'POST', body: { strategy: 'least_loaded', branchId: chn } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal((await req('chnAdmin', '/dashboard')).data.workload.unassignedTotal, 0);
  }
});

test('calls per hour: office hours by agent, matching the call log', async () => {
  const d = (await req('chnAdmin', `/dashboard?x=1${range}`)).data.heatmap;
  assert.deepEqual(d.hours, [9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
  const inHours = d.rows.reduce((s, r) => s + r.total, 0);
  const all = (await q(`SELECT COUNT(*) AS n FROM calls WHERE branch_id = ? AND employee_id IS NOT NULL AND started_at >= '2026-10-31T18:30:00.000Z' AND started_at < '2026-12-31T18:30:00.000Z'`).get(users.chnAdmin.branchId)).n;
  assert.equal(inHours + d.outsideHours, all);
  assert.equal(d.max, Math.max(0, ...d.rows.flatMap(r => r.counts)));
  const mine = (await req('priya', `/dashboard?x=1${range}`)).data.heatmap;
  assert.deepEqual(mine.rows.map(r => r.id), [users.priya.id]);
});

test('customer mood: by branch for the organisation, by team for a branch, shares add up', async () => {
  const org = (await req('super', `/dashboard?x=1${range}`)).data.mood;
  assert.equal(org.by, 'branch');
  const branch = (await req('chnAdmin', `/dashboard?x=1${range}`)).data.mood;
  assert.equal(branch.by, 'team');
  for (const r of [...org.rows, ...branch.rows]) {
    assert.equal(r.positive + r.neutral + r.negative, r.calls);
    assert.ok(Math.abs(r.positiveShare + r.neutralShare + r.negativeShare - 100) < 0.5);
  }
  const chnTeams = new Set((await q('SELECT id FROM teams WHERE branch_id = ?').all(users.chnAdmin.branchId)).map(t => t.id));
  assert.ok(branch.rows.every(r => r.id === null || chnTeams.has(r.id)));
  assert.equal((await req('priya', `/dashboard?x=1${range}`)).data.mood.by, 'self');
});

test('changing a lead\'s status from the board is scoped, audited and on the timeline', async () => {
  const mine = (await q(`SELECT id FROM leads WHERE assigned_to = ? AND status = 'contacted' LIMIT 1`).get(users.priya.id))
    || (await q(`SELECT id FROM leads WHERE assigned_to = ? AND status IN ('new','interested','follow_up') LIMIT 1`).get(users.priya.id));
  const r = await req('priya', `/leads/${mine.id}`, { method: 'PATCH', body: { status: 'interested' } });
  assert.equal(r.status, 200);
  assert.ok((await q(`SELECT 1 FROM audit_events WHERE action = 'lead.status_changed' AND entity_id = ?`).get(mine.id)));
  const other = (await q('SELECT id FROM leads WHERE branch_id = ? LIMIT 1').get(users.blrAdmin.branchId));
  assert.equal((await req('priya', `/leads/${other.id}`, { method: 'PATCH', body: { status: 'interested' } })).status, 404);
});

// Close the MySQL pool last, so the test process can exit.
after(async () => { const { closeDb } = await import('../src/db/index.js'); await closeDb(); });
