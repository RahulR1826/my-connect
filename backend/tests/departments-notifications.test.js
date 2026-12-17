// Departments (problem statement: "branches, departments, employees") and the notification inbox.
// Checks who may create and change departments, that branch isolation holds for them, the People and
// Reports department filters, and that each person's inbox is their own, filled once per event.
// Run: node --test tests/departments-notifications.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDb.js';

useTestDatabase('departments');
Object.assign(process.env, {
  SEED_SAMPLE_DATA: 'true', FIREBASE_ENABLED: 'false', NGROK_ENABLED: 'false', LLM_API_KEY: '', ELEVEN_API_KEY: '',
  DEMO_RECORDINGS: 'false', TELEPHONY_ENCRYPTION_KEY: 'test-key-0123456789abcdef', NODE_ENV: 'test',
});
const { bootstrap } = await import('../src/app.js');
const { getDb, newId } = await import('../src/db/index.js');
const { DEMO_PASSWORD } = await import('../src/db/seed.js');
const { sweepNotifications } = await import('../src/services/notificationService.js');

let server, base;
const tokens = {};
const ids = {};
before(async () => {
  const app = await bootstrap();
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  for (const who of ['superadmin', 'chennai.admin', 'bengaluru.admin', 'chennai.tl', 'priya', 'arjun', 'divya']) {
    const r = await call('POST', '/auth/login', { body: { email: `${who}@myconnect.demo`, password: DEMO_PASSWORD } });
    assert.equal(r.status, 200, `sign in ${who}`);
    tokens[who] = r.data.token;
    ids[who] = r.data.user.id;
  }
});
after(async () => {
  await new Promise(r => { server.close(r); server.closeAllConnections(); });
  const { closeDb } = await import('../src/db/index.js'); await closeDb();
});

async function call(method, path, { body, token } = {}) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
}
const as = who => ({
  get: p => call('GET', p, { token: tokens[who] }),
  post: (p, body) => call('POST', p, { token: tokens[who], body }),
  patch: (p, body) => call('PATCH', p, { token: tokens[who], body }),
});

const dept = {};

test('the Super Admin creates organisation-wide departments; names are unique', async () => {
  const r = await as('superadmin').post('/departments', { name: 'Sales', description: 'Outbound selling' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.department.scope, 'organisation');
  assert.equal(r.data.department.branchId, null);
  dept.sales = r.data.department.id;
  assert.equal((await as('superadmin').post('/departments', { name: 'sales' })).status, 409, 'case-insensitive duplicate');
  dept.support = (await as('superadmin').post('/departments', { name: 'Customer support' })).data.department.id;
});

test('a Branch Admin adds departments only to their own branch, and cannot change organisation-wide ones', async () => {
  const r = await as('chennai.admin').post('/departments', { name: 'Collections' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.department.scope, 'branch');
  dept.chennaiCollections = r.data.department.id;
  const blr = (await getDb().prepare("SELECT id FROM branches WHERE code = 'BLR-01'").get()).id;
  assert.equal((await as('chennai.admin').post('/departments', { name: 'Elsewhere', branchId: blr })).status, 403);
  assert.equal((await as('chennai.admin').post('/departments', { name: 'Sales' })).status, 409, 'cannot shadow an organisation-wide name');
  assert.equal((await as('chennai.admin').patch(`/departments/${dept.sales}`, { name: 'Chennai sales' })).status, 403);
  assert.equal((await as('chennai.tl').post('/departments', { name: 'Team made' })).status, 403, 'team leaders cannot create');
  assert.equal((await as('priya').post('/departments', { name: 'Mine' })).status, 403, 'employees cannot create');
});

test('branch isolation: other branches neither see nor use a branch department', async () => {
  const list = await as('bengaluru.admin').get('/departments');
  assert.equal(list.status, 200);
  const names = list.data.departments.map(d => d.name);
  assert.ok(names.includes('Sales') && names.includes('Customer support'));
  assert.ok(!names.includes('Collections'), 'Chennai department hidden from Bengaluru');
  assert.equal((await as('bengaluru.admin').patch(`/departments/${dept.chennaiCollections}`, { name: 'Taken' })).status, 404);
  const rohan = (await getDb().prepare("SELECT id FROM users WHERE email = 'rohan@myconnect.demo'").get()).id;
  const r = await as('bengaluru.admin').patch(`/users/${rohan}`, { departmentId: dept.chennaiCollections });
  assert.equal(r.status, 400, 'a Bengaluru person cannot join a Chennai department');
  const all = await as('superadmin').get('/departments');
  assert.ok(all.data.departments.some(d => d.name === 'Collections' && d.branchName), 'Super Admin sees every branch');
});

test('people join departments; the People list filters by department; nobody changes their own', async () => {
  assert.equal((await as('chennai.admin').patch(`/users/${ids.priya}`, { departmentId: dept.sales })).status, 200);
  const r = await as('chennai.admin').patch(`/users/${ids.arjun}`, { departmentId: dept.chennaiCollections });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.departmentName, 'Collections');
  const sales = await as('chennai.admin').get(`/users?departmentId=${dept.sales}`);
  assert.deepEqual(sales.data.users.map(u => u.id), [ids.priya]);
  const none = await as('chennai.admin').get('/users?departmentId=none');
  assert.ok(!none.data.users.some(u => u.id === ids.priya || u.id === ids.arjun));
  assert.equal((await as('chennai.admin').patch(`/users/${ids['chennai.admin']}`, { departmentId: dept.sales })).status, 403, 'not your own department');
  // Counts outside the Super Admin only include the viewer's branch.
  const blr = (await as('bengaluru.admin').get('/departments')).data.departments.find(d => d.id === dept.sales);
  assert.equal(blr.memberCount, 0);
  const org = (await as('superadmin').get('/departments')).data.departments.find(d => d.id === dept.sales);
  assert.equal(org.memberCount, 1);
});

test('a new person can be created straight into a department', async () => {
  const r = await as('chennai.admin').post('/users', { name: 'Test Dept Person', email: 'dept.person@example.com', role: 'employee', departmentId: dept.support });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.user.departmentName, 'Customer support');
  const bad = await as('bengaluru.admin').post('/users', { name: 'Wrong Dept', email: 'wrong.dept@example.com', role: 'employee', departmentId: dept.chennaiCollections });
  assert.equal(bad.status, 400);
});

test('a department with people cannot be closed; once empty it can, and nobody can join it', async () => {
  const busy = await as('chennai.admin').patch(`/departments/${dept.chennaiCollections}`, { status: 'inactive' });
  assert.equal(busy.status, 409);
  assert.match(busy.data.error?.message || busy.data.message || JSON.stringify(busy.data), /Move the 1 person/);
  assert.equal((await as('chennai.admin').patch(`/users/${ids.arjun}`, { departmentId: null })).status, 200);
  assert.equal((await as('chennai.admin').patch(`/departments/${dept.chennaiCollections}`, { status: 'inactive' })).status, 200);
  assert.equal((await as('chennai.admin').patch(`/users/${ids.arjun}`, { departmentId: dept.chennaiCollections })).status, 400);
  const active = (await as('chennai.admin').get('/departments')).data.departments.map(d => d.id);
  assert.ok(!active.includes(dept.chennaiCollections));
  const withClosed = (await as('chennai.admin').get('/departments?includeInactive=true')).data.departments.map(d => d.id);
  assert.ok(withClosed.includes(dept.chennaiCollections));
});

test('reports filter by department inside the branch, and refuse departments the viewer cannot see', async () => {
  const list = await as('chennai.admin').get('/reports');
  assert.equal(list.data.reports.find(r => r.key === 'agents').byDepartment, true);
  assert.equal((await as('priya').get('/reports')).data.reports.find(r => r.key === 'agents').byDepartment, false);
  const r = await as('chennai.admin').get(`/reports/agents?departmentId=${dept.sales}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.rows.map(x => x.name), ['Priya Raman']);
  assert.equal(r.data.rows[0].department, 'Sales');
  assert.ok(r.data.columns.some(c => c.key === 'department'));
  assert.match(r.data.subtitle, /Sales department/);
  for (const key of ['calls', 'outcomes', 'leads', 'followups', 'quality']) {
    const k = await as('chennai.admin').get(`/reports/${key}?departmentId=${dept.sales}`);
    assert.equal(k.status, 200, `${key}: ${JSON.stringify(k.data)}`);
  }
  // Every lead row in the filtered pipeline belongs to Priya.
  const leads = await as('chennai.admin').get(`/reports/leads?departmentId=${dept.sales}`);
  assert.ok(leads.data.rows.every(x => x.owner === 'Priya Raman'));
  const unfiltered = await as('chennai.admin').get('/reports/agents');
  assert.ok(unfiltered.data.rows.length > 1, 'no filter, everyone');
  // Bengaluru cannot read a Chennai-only department; employees cannot filter; branch comparison has no department view.
  const sa = await as('superadmin').post('/departments', { name: 'Chennai only', branchId: (await getDb().prepare("SELECT id FROM branches WHERE code = 'CHN-01'").get()).id });
  assert.equal((await as('bengaluru.admin').get(`/reports/agents?departmentId=${sa.data.department.id}`)).status, 404);
  assert.equal((await as('priya').get(`/reports/agents?departmentId=${dept.sales}`)).status, 403);
  assert.equal((await as('superadmin').get(`/reports/branches?departmentId=${dept.sales}`)).status, 400);
  const csv = await fetch(`${base}/reports/agents?format=csv&departmentId=${dept.sales}`, { headers: { Authorization: `Bearer ${tokens['chennai.admin']}` } });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-disposition'), /myconnect-agents-sales-/);
});

test('assigning leads puts a notification in the assignee\'s inbox, and only theirs', async () => {
  const lead = await getDb().prepare("SELECT l.id FROM leads l JOIN branches b ON b.id = l.branch_id WHERE b.code = 'CHN-01' AND l.status = 'new' LIMIT 1").get();
  // A brand-new (unowned) lead is counted in "new leads for you"; a customer moved from someone else gets its own handover note.
  await getDb().prepare('UPDATE leads SET assigned_to = NULL WHERE id = ?').run(lead.id);
  const before = (await as('priya').get('/notifications')).data;
  const r = await as('chennai.admin').post('/leads/assign', { leadIds: [lead.id], assigneeId: ids.priya });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const after = (await as('priya').get('/notifications')).data;
  assert.equal(after.unread, before.unread + 1);
  const n = after.notifications[0];
  assert.equal(n.kind, 'leads_assigned');
  assert.equal(n.link, '/leads');
  assert.equal(n.read, false);
  // Someone else cannot read or mark Priya's notification.
  assert.ok(!(await as('arjun').get('/notifications')).data.notifications.some(x => x.id === n.id));
  await as('arjun').post(`/notifications/${n.id}/read`);
  assert.equal((await as('priya').get('/notifications')).data.notifications.find(x => x.id === n.id).read, false);
  const marked = await as('priya').post(`/notifications/${n.id}/read`);
  assert.equal(marked.data.unread, before.unread);
});

test('the sweep adds follow-ups coming due and missed calls once each', async () => {
  const db = getDb();
  const chn = (await db.prepare("SELECT id FROM branches WHERE code = 'CHN-01'").get()).id;
  const lead = await db.prepare("SELECT id, name FROM leads WHERE branch_id = ? AND status <> 'dnd' LIMIT 1").get(chn);
  const fu = newId();
  await db.prepare(`INSERT INTO follow_ups (id, lead_id, branch_id, employee_id, scheduled_at, purpose, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'Confirm the quotation', 'pending', ?)`).run(fu, lead.id, chn, ids.arjun, new Date(Date.now() + 5 * 60000).toISOString(), new Date().toISOString());
  const missedMine = newId(), missedNobody = newId();
  const ins = db.prepare(`INSERT INTO calls (id, direction, mode, provider, central_number_used, customer_phone, lead_id, branch_id, employee_id, status, started_at)
    VALUES (?, 'inbound', 'human', 'exotel', '+919000000001', ?, ?, ?, ?, 'missed', ?)`);
  await ins.run(missedMine, '+919811111111', lead.id, chn, ids.divya, new Date(Date.now() - 10 * 60000).toISOString());
  await ins.run(missedNobody, '+919822222222', null, chn, null, new Date(Date.now() - 5 * 60000).toISOString());

  const added = await sweepNotifications();
  assert.ok(added >= 3, `added ${added}`);
  assert.equal(await sweepNotifications(), 0, 'running again adds nothing');

  const arjun = (await as('arjun').get('/notifications')).data.notifications;
  const due = arjun.find(n => n.kind === 'follow_up_due' && n.title === `Follow-up due: ${lead.name}`);
  assert.ok(due, 'follow-up due for Arjun');
  assert.equal(due.link, `/leads/${lead.id}`);
  assert.equal(due.body, 'Confirm the quotation');
  const divya = (await as('divya').get('/notifications')).data.notifications;
  assert.ok(divya.some(n => n.kind === 'missed_call' && n.title === `Missed call from ${lead.name}`));
  const admin = (await as('chennai.admin').get('/notifications')).data.notifications;
  assert.ok(admin.some(n => n.kind === 'missed_call' && n.title === 'Missed call from +919822222222' && n.link === '/calls'), 'nobody rung: branch admin told');
  const blrAdmin = (await as('bengaluru.admin').get('/notifications')).data.notifications;
  assert.ok(!blrAdmin.some(n => n.title === 'Missed call from +919822222222'), 'other branches are not told');
});

test('mark all read empties the unread count; the inbox needs a sign-in', async () => {
  const r = await as('arjun').post('/notifications/read-all');
  assert.equal(r.status, 200);
  assert.equal((await as('arjun').get('/notifications')).data.unread, 0);
  assert.equal((await call('GET', '/notifications')).status, 401);
});
