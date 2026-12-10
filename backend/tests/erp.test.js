// MY CONNECT — business-rule and branch-isolation tests.
// Runs against an isolated temporary database seeded with the demo organisation.
// Run: node --test tests/erp.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { useTestDatabase } from './helpers/testDb.js';

useTestDatabase('erp');
process.env.FIREBASE_ENABLED = 'false';
process.env.LLM_API_KEY = ''; process.env.ELEVEN_API_KEY = '';
process.env.TWILIO_ACCOUNT_SID = ''; process.env.TWILIO_AUTH_TOKEN = ''; process.env.TWILIO_PHONE_NUMBER = '';
process.env.DEMO_MODE = 'true';
// These suites reconfigure telephony as the demo Super Admin; the public-demo lock has its own test.
process.env.DEMO_ALLOW_TELEPHONY_CHANGES = 'true';
process.env.TELEPHONY_ENCRYPTION_KEY = 'test-key-0123456789abcdef';

const { bootstrap } = await import('../src/app.js');
const { getDb } = await import('../src/db/index.js');
const { markMissedFollowUps } = await import('../src/repositories/followUpRepository.js');
const { DEMO_PASSWORD } = await import('../src/db/seed.js');

let server, base;
const tokens = {};
const ids = {};

async function call(method, route, { token, body, form, cookie } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (cookie) headers.Cookie = cookie;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(base + route, { method, headers, body: payload });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}
const as = who => ({
  get: route => call('GET', route, { token: tokens[who] }),
  post: (route, body) => call('POST', route, { token: tokens[who], body }),
  patch: (route, body) => call('PATCH', route, { token: tokens[who], body }),
  put: (route, body) => call('PUT', route, { token: tokens[who], body }),
  upload: (route, form) => call('POST', route, { token: tokens[who], form }),
});
async function login(email, password = DEMO_PASSWORD) {
  const r = await call('POST', '/auth/login', { body: { email, password } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
}
const q = sql => getDb().prepare(sql);

before(async () => {
  const app = await bootstrap();
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  const accounts = {
    super: 'superadmin', chnAdmin: 'chennai.admin', blrAdmin: 'bengaluru.admin', chnTl: 'chennai.tl',
    chnSupportTl: 'chennai.support.tl', priya: 'priya', arjun: 'arjun', karthik: 'karthik', rohan: 'rohan',
  };
  for (const [k, e] of Object.entries(accounts)) {
    const d = await login(`${e}@myconnect.demo`);
    tokens[k] = d.token;
    ids[k] = d.user;
  }
  ids.CHN = ids.chnAdmin.branchId;
  ids.BLR = ids.blrAdmin.branchId;
});

after(() => new Promise(r => { server.close(r); server.closeAllConnections(); }));

// ── Authentication ───────────────────────────────────────────────────────────
test('unauthenticated requests are rejected', async () => {
  assert.equal((await call('GET', '/leads')).status, 401);
  assert.equal((await call('GET', '/leads', { token: 'not-a-real-token' })).status, 401);
});

test('demo accounts cover all four roles', async () => {
  const r = await call('GET', '/auth/demo-accounts');
  assert.equal(r.data.enabled, true);
  assert.deepEqual(new Set(r.data.accounts.map(a => a.role)), new Set(['super_admin', 'branch_admin', 'team_leader', 'employee']));
});

test('wrong password fails without revealing which part was wrong', async () => {
  const a = await call('POST', '/auth/login', { body: { email: 'priya@myconnect.demo', password: 'wrong-password' } });
  const b = await call('POST', '/auth/login', { body: { email: 'nobody@myconnect.demo', password: 'wrong-password' } });
  assert.equal(a.status, 401); assert.equal(b.status, 401);
  assert.equal(a.data.error, b.data.error);
});

test('login sets an HttpOnly cookie that also authenticates, and never returns password hashes', async () => {
  const r = await call('POST', '/auth/login', { body: { email: 'arjun@myconnect.demo', password: DEMO_PASSWORD } });
  const setCookie = r.headers.get('set-cookie');
  assert.match(setCookie, /myconnect_session=/);
  assert.match(setCookie, /HttpOnly/i);
  assert.equal(r.data.user.passwordHash, undefined);
  assert.equal(r.data.user.password_hash, undefined);
  const me = await call('GET', '/auth/me', { cookie: setCookie.split(';')[0] });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.email, 'arjun@myconnect.demo');
});

// ── Rule 1: only the Super Admin manages the telephony provider ───────────────
test('Rule 1: only the Super Admin can read or change the telephony account', async () => {
  for (const who of ['chnAdmin', 'chnTl', 'priya']) {
    assert.equal((await as(who).get('/telephony-config')).status, 403, who);
    assert.equal((await as(who).put('/telephony-config', { provider: 'twilio' })).status, 403, who);
  }
  const r = await as('super').get('/telephony-config');
  assert.equal(r.status, 200);
  assert.equal(r.data.config.autoRecord, true);
});

test('Rule 1: provider secrets are encrypted at rest, masked when read back, and unbuilt providers are refused', async () => {
  // Plivo and Twilio are roadmap entries only: selecting one must not pretend calls will work.
  const plivo = await as('super').put('/telephony-config', { provider: 'plivo' });
  assert.equal(plivo.status, 400);
  assert.equal(plivo.data.code, 'PROVIDER_NOT_IMPLEMENTED');

  const put = await as('super').put('/telephony-config', { provider: 'exotel', credentials: { accountSid: 'acme1', apiKey: 'key-abcdef123456', apiToken: 'secret-token-9876', subdomain: 'api.in.exotel.com' } });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  assert.equal(put.data.config.credentials.apiToken, '••••9876');
  assert.ok(!JSON.stringify(put.data).includes('secret-token-9876'), 'the token never goes back to the browser');
  const stored = JSON.parse((await q("SELECT credentials_json FROM telephony_config").get()).credentials_json);
  assert.match(stored.apiToken, /^enc:v1:/, 'stored encrypted');
  assert.ok(!stored.apiToken.includes('secret-token-9876'));
  // Sending the masked value back keeps the stored secret.
  await as('super').put('/telephony-config', { credentials: { apiToken: '••••9876' } });
  assert.equal(JSON.parse((await q("SELECT credentials_json FROM telephony_config").get()).credentials_json).apiToken, stored.apiToken);
  await as('super').put('/telephony-config', { provider: 'simulator' });
});

// ── Rule 2: exactly two central numbers ──────────────────────────────────────
test('Rule 2: the organisation has exactly two central numbers', async () => {
  assert.equal((await q('SELECT COUNT(*) AS n FROM telephony_config').get()).n, 1);
  assert.equal((await as('super').put('/telephony-config', { additionalNumbers: ['+914440003000'] })).status, 400);
  assert.equal((await as('super').put('/telephony-config', { incomingNumber: '+914440009999', outgoingNumber: '+914440009999' })).status, 400);
  await assert.rejects(() => q("INSERT INTO telephony_config (id, incoming_number, outgoing_number) VALUES ('second', '+911', '+912')").run());
  const ok = await as('super').put('/telephony-config', { incomingNumber: '+914440001000', outgoingNumber: '+914440002000' });
  assert.equal(ok.status, 200);
  const numbers = await as('priya').get('/telephony-config/numbers');
  assert.deepEqual([numbers.data.numbers.incomingNumber, numbers.data.numbers.outgoingNumber], ['+914440001000', '+914440002000']);
});

// ── Rule 3: no branch-level telephony ────────────────────────────────────────
test('Rule 3: branches cannot hold telephony numbers or accounts', async () => {
  const cols = (await q("SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'branches'").all()).map(c => c.name);
  assert.ok(!cols.some(c => /number|phone|telephony|provider|sid|token/i.test(c)), cols.join(','));
  const r = await as('super').post('/branches', { name: 'Madurai', code: 'MDU-01', incomingNumber: '+914520000000' });
  assert.equal(r.status, 400);
  assert.equal((await as('chnAdmin').post('/branches', { name: 'Madurai', code: 'MDU-01' })).status, 403);
  const created = await as('super').post('/branches', { name: 'Madurai Branch', code: 'MDU-01', city: 'Madurai' });
  assert.equal(created.status, 201);
});

// ── Rule 4: individual logins and unique extensions ──────────────────────────
test('Rule 4: new employees get an auto-generated unique extension and their own login', async () => {
  const r = await as('chnAdmin').post('/users', { name: 'Test Employee', email: 'test.employee@myconnect.demo', role: 'employee', teamId: ids.priya.teamId });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const max = (await q('SELECT MAX(CAST(extension AS SIGNED)) AS m FROM users WHERE id <> ?').get(r.data.user.id)).m;
  assert.equal(Number(r.data.user.extension), max + 1);
  assert.equal(r.data.user.branchId, ids.CHN);
  assert.ok(r.data.temporaryPassword);
  const loginNew = await login('test.employee@myconnect.demo', r.data.temporaryPassword);
  assert.equal(loginNew.user.extension, r.data.user.extension);
  const exts = (await q('SELECT extension FROM users').all()).map(x => x.extension);
  assert.equal(new Set(exts).size, exts.length);
});

test('Rule 4: extensions cannot be chosen, emails cannot repeat', async () => {
  assert.equal((await as('chnAdmin').post('/users', { name: 'X', email: 'x1@myconnect.demo', role: 'employee', extension: '1001' })).status, 400);
  assert.equal((await as('chnAdmin').post('/users', { name: 'X', email: 'priya@myconnect.demo', role: 'employee' })).status, 409);
});

test('branch admins cannot create admins or users in another branch', async () => {
  assert.equal((await as('chnAdmin').post('/users', { name: 'X', email: 'x2@myconnect.demo', role: 'branch_admin' })).status, 403);
  const r = await as('chnAdmin').post('/users', { name: 'Sneaky', email: 'x3@myconnect.demo', role: 'employee', branchId: ids.BLR });
  assert.equal(r.status, 201);
  assert.equal(r.data.user.branchId, ids.CHN, 'branchId from a branch admin is ignored');
  assert.equal((await as('chnAdmin').post('/users', { name: 'Y', email: 'x4@myconnect.demo', role: 'employee', teamId: ids.rohan.teamId })).status, 400);
  assert.equal((await as('priya').post('/users', { name: 'Z', email: 'x5@myconnect.demo', role: 'employee' })).status, 403);
});

test('deactivated users are signed out and cannot sign in', async () => {
  const created = await as('chnAdmin').post('/users', { name: 'Leaving Soon', email: 'leaving@myconnect.demo', role: 'employee', password: 'Leaving@123' });
  const { token } = await login('leaving@myconnect.demo', 'Leaving@123');
  assert.equal((await as('chnAdmin').patch(`/users/${created.data.user.id}`, { isActive: false })).status, 200);
  assert.equal((await call('GET', '/auth/me', { token })).status, 401);
  assert.equal((await call('POST', '/auth/login', { body: { email: 'leaving@myconnect.demo', password: 'Leaving@123' } })).status, 401);
});

// ── Rule 10: branch-level isolation ──────────────────────────────────────────
const firstLead = (branchId, extra = '') => q(`SELECT * FROM leads WHERE branch_id = ? ${extra} LIMIT 1`).get(branchId);

test('Rule 10: a branch admin cannot read or change another branch\'s lead (404, not 403)', async () => {
  const blrLead = (await firstLead(ids.BLR));
  assert.equal((await as('chnAdmin').get(`/leads/${blrLead.id}`)).status, 404);
  assert.equal((await as('chnAdmin').patch(`/leads/${blrLead.id}`, { status: 'lost' })).status, 404);
  assert.equal((await as('chnAdmin').post(`/leads/${blrLead.id}/notes`, { notes: 'hi' })).status, 404);
  assert.equal((await as('chnAdmin').post('/leads/assign', { leadIds: [blrLead.id], assigneeId: ids.priya.id })).status, 404);
  assert.equal((await q('SELECT status FROM leads WHERE id = ?').get(blrLead.id)).status, blrLead.status);
});

test('Rule 10: lead lists only ever contain the caller\'s branch', async () => {
  const r = await as('chnAdmin').get('/leads?pageSize=200');
  assert.ok(r.data.items.length > 0);
  assert.ok(r.data.items.every(l => l.branchId === ids.CHN));
  assert.equal(r.data.total, (await q('SELECT COUNT(*) AS n FROM leads WHERE branch_id = ?').get(ids.CHN)).n);
});

test('Rule 10: employees see only their own leads', async () => {
  const r = await as('priya').get('/leads?pageSize=200');
  assert.ok(r.data.items.length > 0);
  assert.ok(r.data.items.every(l => l.assignedTo === ids.priya.id));
  const colleagues = (await firstLead(ids.CHN, `AND assigned_to = '${ids.arjun.id}'`));
  assert.equal((await as('priya').get(`/leads/${colleagues.id}`)).status, 404);
});

test('Rule 10: team leaders see their team\'s leads, not other teams\'', async () => {
  const r = await as('chnTl').get('/leads?pageSize=200');
  assert.ok(r.data.items.every(l => l.teamId === ids.chnTl.teamId || l.assignedTo === ids.chnTl.id));
  const supportLead = (await firstLead(ids.CHN, `AND team_id = '${ids.karthik.teamId}'`));
  assert.equal((await as('chnTl').get(`/leads/${supportLead.id}`)).status, 404);
});

test('Rule 10: users, branches, teams, follow-ups and audit are branch-scoped', async () => {
  assert.equal((await as('chnAdmin').get(`/users/${ids.rohan.id}`)).status, 404);
  assert.equal((await as('chnAdmin').get(`/branches/${ids.BLR}`)).status, 404);
  assert.ok((await as('chnAdmin').get('/users')).data.users.every(u => u.branchId === ids.CHN));
  assert.ok((await as('chnAdmin').get('/teams')).data.teams.every(t => t.branchId === ids.CHN));
  assert.equal((await as('priya').get('/users')).status, 403);
  assert.ok((await as('priya').get('/users/directory')).data.directory.every(u => u.branchId === ids.CHN || u.role === 'super_admin'));
  assert.ok((await as('priya').get('/follow-ups?pageSize=200')).data.items.every(f => f.employeeId === ids.priya.id));
  assert.ok((await as('chnAdmin').get('/follow-ups?pageSize=200')).data.items.every(f => f.branchId === ids.CHN));
  assert.ok((await as('chnAdmin').get('/audit')).data.events.every(e => e.branchId === ids.CHN));
});

test('Rule 10: the Super Admin sees every branch and can narrow to one', async () => {
  const all = await as('super').get('/leads?pageSize=1');
  assert.equal(all.data.total, (await q('SELECT COUNT(*) AS n FROM leads').get()).n);
  const blr = await as('super').get(`/leads?pageSize=200&branchId=${ids.BLR}`);
  assert.ok(blr.data.items.every(l => l.branchId === ids.BLR));
  assert.equal((await as('super').get(`/leads/${(await firstLead(ids.BLR)).id}`)).status, 200);
});

// ── CRM ──────────────────────────────────────────────────────────────────────
test('employees can create leads, which are assigned to themselves; duplicates in a branch are refused', async () => {
  const r = await as('priya').post('/leads', { name: 'Walk-in Customer', phone: '9876501234', company: 'Kumar Stores' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.lead.assignedTo, ids.priya.id);
  assert.equal(r.data.lead.phone, '+919876501234');
  assert.equal((await as('chnAdmin').post('/leads', { name: 'Dup', phone: '+91 98765 01234' })).status, 409);
  // The same phone may exist in another branch: branches keep separate databases of customers.
  assert.equal((await as('blrAdmin').post('/leads', { name: 'Same number elsewhere', phone: '9876501234' })).status, 201);
});

test('CSV import previews errors and duplicates, then imports and round-robins across a team', async () => {
  const existing = (await firstLead(ids.CHN)).phone;
  const csv = [
    'Customer Name,Mobile Number,Email,Company,City,Priority',
    'Asha Verma,9000011111,asha@example.com,Asha Foods,Chennai,hot',
    'Bala Murugan,9000011112,,Murugan Traders,Tambaram,warm',
    'Chitra Devi,9000011113,chitra@example,Devi Silks,Porur,cold',
    'Dinesh K,not-a-number,,,,',
    'Esther Paul,9000011112,,,,',
    `Existing Lead,${existing},,,,`,
    'Faisal Ahmed,9000011114,,Ahmed Motors,Velachery,high',
    'Geetha S,9000011115,,,,',
  ].join('\n');
  const form = () => { const f = new FormData(); f.append('file', new Blob([csv], { type: 'text/csv' }), 'leads.csv'); return f; };

  const preview = form(); preview.append('dryRun', 'true');
  const p = await as('chnAdmin').upload('/leads/import', preview);
  assert.equal(p.status, 200, JSON.stringify(p.data));
  assert.equal(p.data.valid, 4);
  assert.equal(p.data.errors.length, 3);      // bad email, bad phone, duplicate in file
  assert.equal(p.data.duplicates.length, 1);  // already in branch
  assert.equal((await q("SELECT COUNT(*) AS n FROM leads WHERE phone = '+919000011111'").get()).n, 0, 'dry run writes nothing');

  const commit = form(); commit.append('strategy', 'round_robin'); commit.append('teamId', ids.priya.teamId);
  const c = await as('chnAdmin').upload('/leads/import', commit);
  assert.equal(c.status, 201, JSON.stringify(c.data));
  assert.equal(c.data.imported, 4);
  assert.equal(c.data.assignment.distributed, 4);
  const owners = (await q(`SELECT assigned_to, team_id, source, priority FROM leads WHERE phone IN ('+919000011111','+919000011112','+919000011114','+919000011115')`).all());
  assert.ok(owners.every(o => o.team_id === ids.priya.teamId && o.source === 'csv_import'));
  const counts = Object.values(owners.reduce((m, o) => ({ ...m, [o.assigned_to]: (m[o.assigned_to] || 0) + 1 }), {}));
  assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, 'round-robin spreads leads evenly');
  assert.equal((await q("SELECT priority FROM leads WHERE phone = '+919000011114'").get()).priority, 'hot', '"high" maps to hot');
});

test('Excel (.xlsx) import works, including numeric phone cells', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Leads');
  ws.addRow(['Name', 'Phone', 'Company', 'Notes']);
  ws.addRow(['Hari Prasad', 9000022221, 'Prasad Electricals', 'Needs 10 licences']);
  ws.addRow(['Indu Mohan', '+91 90000 22222', 'Mohan Clinic', null]);
  const buf = await wb.xlsx.writeBuffer();
  const f = new FormData();
  f.append('file', new Blob([buf]), 'leads.xlsx');
  f.append('assignTo', ids.arjun.id);
  const r = await as('chnAdmin').upload('/leads/import', f);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.imported, 2);
  assert.equal(r.data.format, 'xlsx');
  const lead = (await q("SELECT * FROM leads WHERE phone = '+919000022221'").get());
  assert.equal(lead.assigned_to, ids.arjun.id);
  assert.equal(lead.source, 'excel_import');
});

test('imports are admin-only and reject unsupported files', async () => {
  const f = new FormData(); f.append('file', new Blob(['name,phone\nA,9000033333']), 'x.csv');
  assert.equal((await as('priya').upload('/leads/import', f)).status, 403);
  const bad = new FormData(); bad.append('file', new Blob(['hello']), 'notes.txt');
  assert.equal((await as('chnAdmin').upload('/leads/import', bad)).status, 400);
});

test('leads cannot be assigned across branches; team leaders assign only within their team', async () => {
  const chnLead = (await firstLead(ids.CHN, `AND team_id = '${ids.priya.teamId}'`));
  assert.equal((await as('chnAdmin').post('/leads/assign', { leadIds: [chnLead.id], assigneeId: ids.rohan.id })).status, 400);
  assert.equal((await as('chnTl').post('/leads/assign', { leadIds: [chnLead.id], assigneeId: ids.karthik.id })).status, 403);
  const ok = await as('chnTl').post('/leads/assign', { leadIds: [chnLead.id], assigneeId: ids.arjun.id });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal((await as('priya').post('/leads/assign', { leadIds: [chnLead.id], assigneeId: ids.priya.id })).status, 403);
  const detail = await as('chnAdmin').get(`/leads/${chnLead.id}`);
  assert.ok(detail.data.timeline.some(t => t.type === 'assignment'));
});

test('least-loaded distribution of unassigned branch leads', async () => {
  const before = (await q("SELECT COUNT(*) AS n FROM leads WHERE branch_id = ? AND assigned_to IS NULL AND status IN ('new','contacted','interested','follow_up')").get(ids.BLR)).n;
  assert.ok(before > 0);
  const r = await as('blrAdmin').post('/leads/distribute', { strategy: 'least_loaded' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.distributed, before);
  const loads = r.data.perEmployee.map(p => p.openLeads);
  assert.ok(Math.max(...loads) - Math.min(...loads) <= 1 || r.data.perEmployee.some(p => p.assigned === 0), 'loads are balanced');
});

test('follow-ups: schedule, complete, and keep the lead\'s next follow-up in sync', async () => {
  const lead = (await firstLead(ids.CHN, `AND assigned_to = '${ids.priya.id}' AND status IN ('new','contacted','interested','follow_up')`));
  const when = new Date(Date.now() + 2 * 3600000).toISOString();
  const r = await as('priya').post('/follow-ups', { leadId: lead.id, scheduledAt: when, purpose: 'Send quotation' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.followUp.employeeId, ids.priya.id);
  const next = (await q('SELECT next_follow_up_at FROM leads WHERE id = ?').get(lead.id)).next_follow_up_at;
  assert.ok(next <= when);
  const done = await as('priya').patch(`/follow-ups/${r.data.followUp.id}`, { status: 'completed', outcome: 'Quotation sent' });
  assert.equal(done.data.followUp.status, 'completed');
  assert.equal((await as('priya').patch(`/follow-ups/${r.data.followUp.id}`, { status: 'completed' })).status, 409);
  const other = (await firstLead(ids.CHN, `AND assigned_to = '${ids.arjun.id}'`));
  assert.equal((await as('priya').post('/follow-ups', { leadId: other.id, scheduledAt: when })).status, 404);
  assert.equal((await as('priya').post('/follow-ups', { leadId: lead.id, scheduledAt: '2020-01-01T00:00:00Z' })).status, 400);
});

test('closing a lead cancels its pending follow-ups', async () => {
  const lead = (await firstLead(ids.CHN, `AND assigned_to = '${ids.priya.id}' AND status IN ('new','contacted','interested','follow_up')`));
  await as('priya').post('/follow-ups', { leadId: lead.id, scheduledAt: new Date(Date.now() + 86400000).toISOString() });
  const r = await as('priya').patch(`/leads/${lead.id}`, { status: 'lost' });
  assert.equal(r.status, 200);
  assert.equal((await q("SELECT COUNT(*) AS n FROM follow_ups WHERE lead_id = ? AND status = 'pending'").get(lead.id)).n, 0);
  assert.equal(r.data.lead.nextFollowUpAt, null);
  const timeline = (await as('priya').get(`/leads/${lead.id}`)).data.timeline;
  assert.ok(timeline.some(t => t.type === 'status_change'));
});

test('follow-ups left pending for over 24 hours are marked missed', async () => {
  const lead = (await firstLead(ids.CHN, `AND assigned_to = '${ids.arjun.id}' AND status IN ('contacted','interested','follow_up')`));
  const id = 'stale-follow-up';
  (await q(`INSERT INTO follow_ups (id, lead_id, branch_id, team_id, employee_id, scheduled_at, status) VALUES (?, ?, ?, ?, ?, ?, 'pending')`)
    .run(id, lead.id, lead.branch_id, lead.team_id, lead.assigned_to, new Date(Date.now() - 30 * 3600000).toISOString()));
  assert.ok((await markMissedFollowUps()) >= 1);
  assert.equal((await q('SELECT status FROM follow_ups WHERE id = ?').get(id)).status, 'missed');
});

// ── Dashboards ───────────────────────────────────────────────────────────────
test('dashboards are scoped: each role sees only its own numbers', async () => {
  const from = new Date(Date.now() - 30 * 86400000).toISOString(), to = new Date(Date.now() + 60000).toISOString();
  const range = `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&tz=330`;
  const count = async (where, ...p) => (await q(`SELECT COUNT(*) AS n FROM calls WHERE started_at >= ? AND started_at < ? ${where}`).get(from, to, ...p)).n;

  const sup = await as('super').get('/dashboard' + range);
  assert.equal(sup.status, 200, JSON.stringify(sup.data));
  assert.equal(sup.data.calls.total, (await count('')));
  assert.ok(sup.data.branches.length >= 3);

  const chn = await as('chnAdmin').get('/dashboard' + range);
  assert.equal(chn.data.calls.total, (await count('AND branch_id = ?', ids.CHN)));
  assert.equal(chn.data.branches, undefined, 'branch admins get no org-wide comparison');
  assert.ok(chn.data.performance.every(p => p.branchName === 'Chennai HQ'));

  const tl = await as('chnTl').get('/dashboard' + range);
  assert.ok(tl.data.performance.every(p => p.teamName === 'Outbound Sales'));

  const emp = await as('priya').get('/dashboard' + range);
  assert.equal(emp.data.calls.total, (await count('AND employee_id = ?', ids.priya.id)));
  assert.equal(emp.data.performance, undefined);
  assert.ok(emp.data.recentCalls.every(c => c.employeeName === 'Priya Raman'));
  assert.equal(emp.data.pipeline.total, (await q('SELECT COUNT(*) AS n FROM leads WHERE assigned_to = ?').get(ids.priya.id)).n);
});

// ── Legacy AI engine is admin-only ───────────────────────────────────────────
test('the NexusCall AI campaign engine is restricted to the Super Admin', async () => {
  assert.equal((await as('priya').get('/campaign')).status, 403);
  assert.equal((await as('chnAdmin').get('/campaign')).status, 403);
  assert.equal((await as('super').get('/campaign')).status, 200);
});

test('every sensitive action is written to the audit trail', async () => {
  const actions = new Set((await q('SELECT action FROM audit_events').all()).map(r => r.action));
  for (const a of ['auth.login', 'auth.login_failed', 'telephony.config_updated', 'user.created', 'lead.imported', 'lead.assigned', 'lead.distributed']) {
    assert.ok(actions.has(a), `missing audit action ${a}`);
  }
});

// Close the MySQL pool last, so the test process can exit.
after(async () => { const { closeDb } = await import('../src/db/index.js'); await closeDb(); });
