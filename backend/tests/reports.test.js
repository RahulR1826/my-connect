// MY CONNECT — reports and exports (CSV, Excel, PDF), scoped by role and branch.
// Run: node --test tests/reports.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';

process.env.DATABASE_PATH = path.join(mkdtempSync(path.join(os.tmpdir(), 'myconnect-reports-')), 'test.db');
process.env.FIREBASE_ENABLED = 'false';
process.env.LLM_API_KEY = ''; process.env.ELEVEN_API_KEY = '';
process.env.TWILIO_ACCOUNT_SID = ''; process.env.TWILIO_AUTH_TOKEN = ''; process.env.TWILIO_PHONE_NUMBER = '';
process.env.DEMO_MODE = 'true';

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
after(() => new Promise(r => server.close(r)));

test('each role sees the reports meant for it', async () => {
  const keys = async who => (await req(who, '/reports')).data.reports.map(r => r.key);
  assert.ok((await keys('super')).includes('branches'));
  assert.ok(!(await keys('chnAdmin')).includes('branches'));
  assert.deepEqual((await keys('priya')).sort(), ['agents', 'calls', 'followups', 'leads', 'outcomes', 'quality']);
  assert.equal((await req('priya', `/reports/branches?x=1${range}`)).status, 403);
  assert.equal((await req('chnAdmin', `/reports/nope?x=1${range}`)).status, 404);
});

test('reports never cross the branch (Rule 10)', async () => {
  const chnNames = new Set(q(`SELECT name FROM users WHERE branch_id = ?`).all(users.chnAdmin.branchId).map(r => r.name));
  const agents = (await req('chnAdmin', `/reports/agents?x=1${range}`)).data;
  assert.ok(agents.rows.length > 0);
  assert.ok(agents.rows.every(r => chnNames.has(r.name)));
  const blr = (await req('blrAdmin', `/reports/agents?x=1${range}`)).data;
  assert.ok(blr.rows.every(r => !chnNames.has(r.name)));

  const leads = (await req('blrAdmin', `/reports/leads?x=1${range}`)).data;
  const blrLeads = q('SELECT COUNT(*) AS n FROM leads WHERE branch_id = ?').get(users.blrAdmin.branchId).n;
  assert.equal(leads.totalRows, blrLeads);

  // Team leader: own team only. Employee: own rows only, and no employee columns.
  const tl = (await req('chnTl', `/reports/agents?x=1${range}`)).data;
  const teamNames = new Set(q('SELECT name FROM users WHERE team_id = ?').all(users.chnTl.teamId).map(r => r.name));
  assert.ok(tl.rows.every(r => teamNames.has(r.name)));
  const mine = (await req('priya', `/reports/calls?x=1${range}`)).data;
  assert.ok(!mine.columns.some(c => c.key === 'employee'));
  assert.equal(mine.totalRows, q(`SELECT COUNT(*) AS n FROM calls WHERE employee_id = ? AND started_at >= '2026-10-31T18:30:00.000Z' AND started_at < '2026-12-31T18:30:00.000Z'`).get(users.priya.id).n);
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
  assert.ok(q(`SELECT 1 FROM audit_events WHERE action = 'report.exported' AND actor_id = ?`).get(users.chnAdmin.id));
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
