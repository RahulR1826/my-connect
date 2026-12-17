// Customer memory: one running brief per customer, so whoever talks to them next (their own person, the person
// covering, or ARIA) never makes them repeat themselves. Also "On leave": the customer's calls go to the owner's
// team leader, the owner is never rung, and is told on return who called. The model is stubbed: no network.
// Run: node --test tests/customer-memory.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDb.js';

useTestDatabase('memory');
Object.assign(process.env, {
  SEED_SAMPLE_DATA: 'true', FIREBASE_ENABLED: 'false', NGROK_ENABLED: 'false', LLM_API_KEY: '', ELEVEN_API_KEY: '',
  DEMO_RECORDINGS: 'false', TELEPHONY_ENCRYPTION_KEY: 'test-key-0123456789abcdef', NODE_ENV: 'test',
});
const axios = (await import('axios')).default;
const { bootstrap } = await import('../src/app.js');
const { getDb, newId } = await import('../src/db/index.js');
const { DEMO_PASSWORD } = await import('../src/db/seed.js');
const { config } = await import('../src/config/env.js');
const brief = await import('../src/services/customerBriefService.js');
const leave = await import('../src/services/leaveService.js');
const mem = await import('../src/services/memoryService.js');
const conv = await import('../src/services/conversationService.js');

// The brief model: each test decides what it answers. Everything it was asked is kept.
const asked = [];
let answer = () => JSON.stringify({ wants: 'Demo for 3 branches', problems: 'Calls missed when staff are busy', promised: 'Sakas to send pricing after the demo' });
brief._setBriefProviders({ complete: async messages => { asked.push(JSON.parse(messages[1].content)); return answer(); } });
// ARIA's model (for the prompt check): capture the request.
let ariaRequest = null;
axios.defaults.adapter = async request => {
  if (request.url.startsWith('https://llm.test/')) {
    ariaRequest = JSON.parse(request.data);
    const content = JSON.stringify({ reply: 'Last time you asked about a demo for your branches. Is that still of interest?', intent: 'Needs More Information', sentiment: 'Neutral', conversationStage: 'PRODUCT_EXPLANATION', objection: null, nextAction: 'Continue', callbackRequested: false, shouldEndCall: false, confidence: 0.9, knowledgeGap: null, callback: null });
    return { data: { choices: [{ message: { content } }] }, status: 200, headers: {}, config: request };
  }
  throw new Error('Unexpected network call in test: ' + request.url);
};

let server, base;
const tokens = {}, ids = {};
const db = () => getDb();
const iso = msAgo => new Date(Date.now() - msAgo).toISOString();
let leadId, leadPhone, call1, call2;

before(async () => {
  const app = await bootstrap();
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  for (const who of ['superadmin', 'chennai.admin', 'chennai.tl', 'priya', 'arjun', 'karthik']) {
    const r = await call('POST', '/auth/login', { body: { email: `${who}@myconnect.demo`, password: DEMO_PASSWORD } });
    assert.equal(r.status, 200, `sign in ${who}`);
    tokens[who] = r.data.token; ids[who] = r.data.user.id;
  }
  Object.assign(config.llm, { provider: 'openai', apiKey: 'test-key', baseUrl: 'https://llm.test/v1', model: 'test-model' });
  // A customer of Priya's, with two earlier calls: one by Priya (outcome + notes, no summary yet), one by ARIA.
  const priya = await db().prepare('SELECT * FROM users WHERE id = ?').get(ids.priya);
  leadId = newId(); leadPhone = '+919700000001';
  await db().prepare(`INSERT INTO leads (id, branch_id, team_id, assigned_to, name, phone, company, source, status, priority, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'Rahul Memory', ?, 'Memory Motors', 'manual', 'contacted', 'warm', ?, ?)`).run(leadId, priya.branch_id, priya.team_id, priya.id, leadPhone, iso(3 * 86400000), iso(3 * 86400000));
  call1 = newId(); call2 = newId();
  await db().prepare(`INSERT INTO calls (id, direction, mode, provider, central_number_used, customer_phone, lead_id, branch_id, team_id, employee_id, status, disposition_status, disposition, disposition_notes, duration_sec, answered_at, started_at)
    VALUES (?, 'inbound', 'human', 'simulator', '+914440001000', ?, ?, ?, ?, ?, 'completed', 'done', 'callback_requested', 'Clutch noise; wants pickup on Friday', 95, ?, ?)`)
    .run(call1, leadPhone, leadId, priya.branch_id, priya.team_id, priya.id, iso(2 * 86400000), iso(2 * 86400000));
  await db().prepare(`INSERT INTO calls (id, direction, mode, provider, central_number_used, customer_phone, lead_id, branch_id, status, disposition_status, disposition, ai_summary, duration_sec, answered_at, started_at)
    VALUES (?, 'outbound', 'ai_campaign', 'twilio', '+914440004613', ?, ?, ?, 'completed', 'not_required', 'interested', 'Customer asked for a demo of MY CONNECT for his 3 branches. ARIA offered a team callback.', 70, ?, ?)`)
    .run(call2, leadPhone, leadId, priya.branch_id, iso(86400000), iso(86400000));
  await db().prepare(`INSERT INTO follow_ups (id, lead_id, branch_id, team_id, employee_id, scheduled_at, purpose, created_at) VALUES (?, ?, ?, ?, ?, ?, 'Share pricing after demo', ?)`)
    .run(newId(), leadId, priya.branch_id, priya.team_id, priya.id, new Date(Date.now() + 86400000).toISOString(), iso(0));
});
after(async () => {
  config.llm.apiKey = '';
  if (server) await new Promise(r => { server.close(r); server.closeAllConnections(); });
  const { closeDb } = await import('../src/db/index.js'); await closeDb();
});

async function call(method, path, { body, token } = {}) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await r.json(); } catch { /* empty */ }
  return { status: r.status, data };
}
const as = who => ({
  get: p => call('GET', p, { token: tokens[who] }),
  post: (p, body) => call('POST', p, { token: tokens[who], body }),
  put: (p, body) => call('PUT', p, { token: tokens[who], body }),
});

test('the brief is built from the calls and notes, and only new ones are sent to the model', async () => {
  await db().prepare(`INSERT INTO lead_interactions (id, lead_id, branch_id, employee_id, type, notes, created_at) VALUES (?, ?, (SELECT branch_id FROM leads WHERE id = ?), ?, 'note', 'Prefers calls after 4 PM', ?)`)
    .run(newId(), leadId, leadId, ids.priya, iso(3600000));
  asked.length = 0;
  assert.equal(await brief.updateBrief(leadId), 'updated');
  assert.equal(asked.length, 1);
  const input = asked[0];
  assert.equal(input.customer, 'Rahul Memory');
  assert.deepEqual(input.previousBrief, { wants: '', problems: '', promised: '' });
  assert.equal(input.newCalls.length, 2);
  assert.match(input.newCalls[0].employeeNotes, /Clutch noise/);
  assert.equal(input.newCalls[0].by, 'Priya Raman');
  assert.equal(input.newCalls[1].by, 'ARIA');
  assert.match(input.newCalls[1].summary, /demo of MY CONNECT/);
  assert.equal(input.newNotes.length, 1);
  assert.match(input.newNotes[0].note, /after 4 PM/);

  // Nothing new: no model call.
  assert.equal(await brief.updateBrief(leadId), 'unchanged');
  assert.equal(asked.length, 1);

  // Priya's call gets its AI summary later: only that call is sent again, with the previous brief.
  await db().prepare("UPDATE calls SET ai_summary = 'Customer reported clutch noise and asked for a pickup.' WHERE id = ?").run(call1);
  assert.equal(await brief.updateBrief(leadId), 'updated');
  assert.equal(asked.length, 2);
  assert.equal(asked[1].newCalls.length, 1);
  assert.match(asked[1].newCalls[0].summary, /clutch noise/);
  assert.equal(asked[1].previousBrief.wants, 'Demo for 3 branches');
  assert.equal(asked[1].newNotes.length, 0);
});

test('a failed or malformed model answer keeps the old brief, marks it pending, and a retry fixes it', async () => {
  const before = await db().prepare('SELECT ai_brief FROM leads WHERE id = ?').get(leadId);
  await db().prepare(`INSERT INTO lead_interactions (id, lead_id, branch_id, employee_id, type, notes, created_at) VALUES (?, ?, (SELECT branch_id FROM leads WHERE id = ?), ?, 'note', 'Asked about Bengaluru branch too', ?)`)
    .run(newId(), leadId, leadId, ids.priya, iso(1000));
  answer = () => JSON.stringify({ wants: 'only one field' });
  assert.equal(await brief.updateBrief(leadId), 'pending');
  answer = () => { throw new Error('rate limited'); };
  assert.equal(await brief.updateBrief(leadId), 'pending');
  const row = await db().prepare('SELECT ai_brief, ai_brief_pending FROM leads WHERE id = ?').get(leadId);
  assert.equal(row.ai_brief, before.ai_brief, 'old brief kept');
  assert.equal(row.ai_brief_pending, 1);
  assert.equal((await as('priya').get(`/leads/${leadId}/brief`)).data.brief.pending, true);
  answer = () => JSON.stringify({ wants: 'Demo for 3 branches; Bengaluru branch too', problems: 'Calls missed when staff are busy', promised: 'Sakas to send pricing after the demo' });
  assert.ok((await brief.retryPendingBriefs()) >= 1);
  const fixed = await db().prepare('SELECT ai_brief, ai_brief_pending FROM leads WHERE id = ?').get(leadId);
  assert.equal(fixed.ai_brief_pending, 0);
  assert.match(fixed.ai_brief, /Bengaluru branch too/);
});

test('the brief on screen: AI lines plus owner, follow-up and calls straight from the CRM', async () => {
  const r = await as('priya').get(`/leads/${leadId}/brief`);
  assert.equal(r.status, 200);
  const b = r.data.brief;
  assert.match(b.wants, /Demo for 3 branches/);
  assert.equal(b.problems, 'Calls missed when staff are busy');
  assert.equal(b.owner.name, 'Priya Raman');
  assert.equal(b.owner.onLeaveUntil, null);
  assert.equal(b.history.calls, 2);
  assert.equal(b.history.answered, 2);
  assert.equal(b.followUps.length, 1);
  assert.equal(b.followUps[0].purpose, 'Share pricing after demo');
  assert.equal(b.recentCalls[0].by, 'ARIA');
  assert.equal(b.recentCalls[0].outcome, 'Interested');
  assert.equal(b.pending, false);
  assert.ok(b.updatedAt);
});

test('who can read a brief: the lead\'s viewers, plus someone who just handled this customer\'s call; nobody else', async () => {
  assert.equal((await as('chennai.tl').get(`/leads/${leadId}/brief`)).status, 200, 'team leader');
  assert.equal((await as('chennai.admin').get(`/leads/${leadId}/brief`)).status, 200, 'branch admin');
  assert.equal((await as('karthik').get(`/leads/${leadId}/brief`)).status, 404, 'another employee');
  // Karthik covers a call with this customer: he may read the brief for 12 hours.
  await db().prepare(`INSERT INTO calls (id, direction, mode, provider, central_number_used, customer_phone, lead_id, branch_id, employee_id, status, started_at)
    VALUES (?, 'inbound', 'human', 'simulator', '+914440001000', ?, ?, (SELECT branch_id FROM leads WHERE id = ?), ?, 'ringing', ?)`).run(newId(), leadPhone, leadId, leadId, ids.karthik, iso(0));
  assert.equal((await as('karthik').get(`/leads/${leadId}/brief`)).status, 200, 'covering employee');
  assert.equal((await as('karthik').get(`/leads/${leadId}`)).status, 404, 'covering does not open the whole lead');
});

test('ARIA is given the brief and told to use it without treating it as business facts', async () => {
  const text = await brief.briefForAria({ phone: leadPhone });
  assert.match(text, /Wants: Demo for 3 branches/);
  assert.match(text, /Problems they told us: Calls missed/);
  assert.match(text, /What our team promised: Sakas to send pricing/);
  assert.match(text, /Open follow-up: .*Share pricing after demo/);
  assert.match(text, /usual contact at our company: Priya Raman/);
  assert.equal(await brief.briefForAria({ phone: '+919999999990' }), null, 'unknown caller');

  const id = `mem-${Date.now()}`;
  mem.initSession(id, { customerName: 'Rahul', customerPhone: leadPhone, agentName: 'Aria', campaignName: 'MY CONNECT', timezone: 'Asia/Kolkata', customerBrief: text });
  mem.appendMessage(id, 'assistant', 'Hi Rahul, this is Aria from MY CONNECT. Is now a good time?');
  ariaRequest = null;
  const r = await conv.processCustomerMessage(id, 'What did we discuss last time?', mem.getHistory(id), mem.getSessionContext(id), 'phone');
  assert.equal(r.responseMode, 'llm');
  const system = ariaRequest.messages[0].content;
  assert.match(system, /CUSTOMER HISTORY:/);
  assert.match(system, /NOT business facts/);
  assert.match(system, /"customerHistory":"Wants: Demo for 3 branches/);
  // Without a brief the history rule is not added.
  const id2 = `mem2-${Date.now()}`;
  mem.initSession(id2, { customerName: 'New', customerPhone: '+919999999991', agentName: 'Aria', campaignName: 'MY CONNECT', timezone: 'Asia/Kolkata' });
  await conv.processCustomerMessage(id2, 'What is MY CONNECT?', [], mem.getSessionContext(id2), 'phone');
  assert.doesNotMatch(ariaRequest.messages[0].content, /CUSTOMER HISTORY:/);
});

test('on leave: no calls, status locked, the team leader is the backup, and only sensible dates are accepted', async () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const day = n => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + n * 86400000));
  assert.equal((await as('priya').put('/auth/me/leave', { until: day(-2) })).status, 400, 'past');
  assert.equal((await as('priya').put('/auth/me/leave', { until: day(90) })).status, 400, 'too far');
  assert.equal((await as('priya').put('/auth/me/leave', { until: 'tomorrow' })).status, 400, 'not a date');
  const r = await as('priya').put('/auth/me/leave', { until: today });
  assert.equal(r.status, 200);
  assert.equal(r.data.backup, 'Meena Krishnan');
  assert.equal(r.data.agentStatus, 'offline');
  const me = await as('priya').get('/auth/me');
  assert.ok(me.data.user.leaveUntil, 'the app shows the leave');
  assert.equal((await as('priya').put('/auth/me/agent-status', { status: 'available' })).status, 409, 'cannot take calls while on leave');
  assert.equal((await as('priya').put('/auth/me/agent-status', { status: 'break' })).status, 200);
  const b = (await as('chennai.tl').get(`/leads/${leadId}/brief`)).data.brief;
  assert.ok(b.owner.onLeaveUntil, 'whoever covers sees the owner is on leave');
  const priya = await db().prepare('SELECT * FROM users WHERE id = ?').get(ids.priya);
  assert.equal(leave.onLeave(priya), true);
  assert.equal((await leave.backupFor(priya)).name, 'Meena Krishnan');
  // A team leader has no backup above them in the call queue: their calls go to the usual queue.
  const tl = await db().prepare('SELECT * FROM users WHERE id = ?').get(ids['chennai.tl']);
  assert.equal(await leave.backupFor(tl), null);
});

test('back from leave: one bell notification listing the customers who called meanwhile', async () => {
  // While Priya was away, Arjun took a call from her customer.
  await db().prepare(`INSERT INTO calls (id, direction, mode, provider, central_number_used, customer_phone, lead_id, branch_id, employee_id, status, answered_at, started_at)
    VALUES (?, 'inbound', 'human', 'simulator', '+914440001000', ?, ?, (SELECT branch_id FROM leads WHERE id = ?), ?, 'completed', ?, ?)`).run(newId(), leadPhone, leadId, leadId, ids.arjun, iso(0), iso(0));
  const r = await as('priya').put('/auth/me/leave', { until: null });
  assert.equal(r.status, 200);
  assert.ok(r.data.customersCalled >= 1);
  const notes = await db().prepare("SELECT * FROM notifications WHERE user_id = ? AND kind = 'welcome_back'").all(ids.priya);
  assert.equal(notes.length, 1);
  assert.match(notes[0].title, /While you were away, \d+ of your customers? called/);
  assert.match(notes[0].body, /Rahul Memory/);
  assert.equal((await as('priya').get('/auth/me')).data.user.leaveUntil, null);
  assert.equal((await as('priya').put('/auth/me/agent-status', { status: 'available' })).status, 200, 'calls again');
  await as('priya').put('/auth/me/agent-status', { status: 'offline' });
});

test('leave ends by itself after the last day, with the same welcome-back', async () => {
  await db().prepare('UPDATE users SET leave_from = ?, leave_until = ? WHERE id = ?').run(iso(2 * 86400000), iso(60000), ids.arjun);
  assert.equal(await leave.sweepLeave(), 1);
  const arjun = await db().prepare('SELECT leave_from, leave_until FROM users WHERE id = ?').get(ids.arjun);
  assert.equal(arjun.leave_until, null);
  assert.equal(arjun.leave_from, null);
  assert.equal(await leave.sweepLeave(), 0, 'nothing left to end');
});

test('handing a customer to someone else tells the new owner to read the brief', async () => {
  const r = await as('chennai.admin').post('/leads/assign', { leadIds: [leadId], assigneeId: ids.arjun });
  assert.equal(r.status, 200);
  assert.equal(r.data.assigned, 1);
  assert.deepEqual(r.data.handedOver.map(h => h.id), [leadId]);
  const n = await db().prepare("SELECT * FROM notifications WHERE user_id = ? AND kind = 'lead_handover'").all(ids.arjun);
  assert.equal(n.length, 1);
  assert.equal(n[0].title, 'Rahul Memory is now your customer');
  assert.equal(n[0].link, `/leads/${leadId}`);
  const counted = await db().prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND kind = 'leads_assigned'").get(ids.arjun);
  assert.equal(counted.n, 0, 'one bell per lead, not a second "new lead" note too');
  assert.equal((await as('arjun').get(`/leads/${leadId}/brief`)).data.brief.owner.name, 'Arjun Iyer');
});

test('"Update now" on the lead page folds in a new note straight away', async () => {
  await as('arjun').post(`/leads/${leadId}/notes`, { notes: 'Pickup done; clutch fixed' });
  answer = () => JSON.stringify({ wants: 'Demo for 3 branches; Bengaluru branch too', problems: 'Calls missed when staff are busy; clutch noise fixed', promised: 'Pricing after the demo' });
  const r = await as('arjun').post(`/leads/${leadId}/brief/refresh`);
  assert.equal(r.status, 200);
  assert.ok(['updated', 'unchanged'].includes(r.data.outcome)); // the queued update may have run first
  assert.match(r.data.brief.problems, /clutch noise fixed/);
  assert.equal((await as('karthik').post(`/leads/${leadId}/brief/refresh`)).status, 200, 'the covering employee from earlier may refresh too');
});
