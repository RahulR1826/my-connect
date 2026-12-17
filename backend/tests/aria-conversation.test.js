// ARIA on a live call (fixes from the first real Twilio call, 17 Dec): the model's own reply is spoken for normal
// conversation; "repeat that", "can you hear me?" and a bare "Aria" are answered instantly; a callback is only
// proposed when the caller talked about one; a read-back time is confirmed by "please confirm" instead of looping;
// a confirmed team callback becomes a follow-up on the lead with a bell notification; Twilio recordings are fetched.
// The model and Twilio are stubbed: no network. Run: node --test tests/aria-conversation.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { useTestDatabase } from './helpers/testDb.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'myconnect-ariaconv-'));
useTestDatabase('ariaconv');
Object.assign(process.env, {
  SEED_SAMPLE_DATA: 'true', FIREBASE_ENABLED: 'false', NGROK_ENABLED: 'false', LLM_API_KEY: '', ELEVEN_API_KEY: '',
  DEMO_RECORDINGS: 'false', TELEPHONY_ENCRYPTION_KEY: 'test-key-0123456789abcdef', NODE_ENV: 'test',
  RECORDINGS_DIR: path.join(tmp, 'recordings'),
});
const axios = (await import('axios')).default;
const { bootstrap } = await import('../src/app.js');
const { getDb, newId, nowIso } = await import('../src/db/index.js');
const { config } = await import('../src/config/env.js');
const mem = await import('../src/services/memoryService.js');
const conv = await import('../src/services/conversationService.js');
const { isAffirmative, isNameOnly } = await import('../src/services/confirmationService.js');
const { recordAriaCall } = await import('../src/aria/crmBridge.js');
const rec = await import('../src/aria/twilioRecordings.js');

// The model: each test sets what it answers. Anything else over HTTP fails loudly.
let modelAnswer = null, modelCalls = 0;
const stubModel = async request => {
  if (request.url.startsWith('https://llm.test/')) {
    modelCalls++;
    return { data: { choices: [{ message: { content: modelAnswer } }] }, status: 200, headers: {}, config: request };
  }
  throw new Error('Unexpected network call in test: ' + request.url);
};
axios.defaults.adapter = stubModel;
const answer = (reply, extras = {}) => JSON.stringify({ reply, intent: 'Needs More Information', sentiment: 'Neutral', conversationStage: 'PRODUCT_EXPLANATION', objection: null, nextAction: 'Answer', callbackRequested: false, shouldEndCall: false, confidence: 0.9, knowledgeGap: null, callback: null, ...extras });

let server;
before(async () => {
  const app = await bootstrap();
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  Object.assign(config.llm, { provider: 'openai', apiKey: 'test-key', baseUrl: 'https://llm.test/v1', model: 'test-model' });
});
after(async () => {
  config.llm.apiKey = '';
  await new Promise(r => { server.close(r); server.closeAllConnections(); });
  // ARIA calls start background work (AI review, customer brief); let it finish before the database closes.
  await new Promise(r => setTimeout(r, 1500));
  const { closeDb } = await import('../src/db/index.js'); await closeDb();
});

let n = 0;
function session(extra = {}) {
  const id = `conv-${++n}-${Date.now()}`;
  const ctx = { customerName: 'Rahul', customerPhone: `+9198765${String(43210 + n).padStart(5, '0')}`, agentName: 'Aria', campaignName: 'MY CONNECT', timezone: 'Asia/Kolkata', ...extra };
  mem.initSession(id, ctx);
  return { id, ctx };
}
async function say(id, text) {
  const r = await conv.processCustomerMessage(id, text, mem.getHistory(id), mem.getSessionContext(id), 'phone');
  mem.appendMessage(id, 'user', text); mem.appendMessage(id, 'assistant', r.reply);
  return r;
}

test('"yes" in the forms callers use: please confirm, yes please, a name around it', () => {
  for (const s of ['please confirm', 'Yes please', 'Arya please confirm', 'ok Arya', 'confirm it', 'that is fine', 'sure, go ahead', 'perfect thanks'])
    assert.equal(isAffirmative(s), true, s);
  for (const s of ['please call me later', 'no', 'what does it cost', 'Arya', 'confirm the price first please?'])
    assert.equal(isAffirmative(s), false, s);
  assert.equal(isNameOnly('Arya'), true);
  assert.equal(isNameOnly('hello Aria'), true);
  assert.equal(isNameOnly('Arya can you hear me'), false);
});

test('"repeat that", "can you hear me?" and a bare name are answered instantly, without the model', async () => {
  const { id } = session();
  mem.appendMessage(id, 'assistant', 'MY CONNECT gives every branch one central number. How do you handle calls today?');
  const before = modelCalls;
  const heard = await say(id, 'Arya can you hear me?');
  assert.equal(heard.responseMode, 'housekeeping');
  assert.match(heard.reply, /^Yes, I can hear you clearly\. How do you handle calls today\?$/);
  const again = await say(id, 'please repeat what you said');
  // "Repeat" means the last real answer, not the hearing check in between.
  assert.equal(again.reply, 'Sure. MY CONNECT gives every branch one central number. How do you handle calls today?');
  const name = await say(id, 'Arya');
  assert.match(name.reply, /^Yes, I'm here\. How do you handle calls today\?$/);
  assert.equal(modelCalls, before, 'no model round trip');
  assert.equal(mem.getSessionMetadata(id).pendingTeamFollowUp, undefined);
});

test('a callback the caller never asked for is dropped and the model\'s answer is spoken', async () => {
  const { id } = session();
  modelAnswer = answer('We offer one central number for all branches, with every call saved to the CRM. How many branches do you have?',
    { intent: 'Callback Requested', callback: { action: 'propose', localDateTime: null, timeZone: null, timeIsExplicit: false, reason: 'offer' } });
  const r = await say(id, 'So what are you offering now?');
  assert.equal(r.responseMode, 'llm');
  assert.match(r.reply, /central number for all branches/);
  assert.doesNotMatch(r.reply, /date and time/);
  assert.equal(r.intent, 'Needs More Information');
  assert.equal(mem.getSessionMetadata(id).pendingCallback, undefined);
  // A real request still goes through the callback flow.
  modelAnswer = answer('Sure.', { intent: 'Callback Requested', callback: { action: 'propose', localDateTime: null, timeZone: null, timeIsExplicit: false, reason: 'busy' } });
  const busy = await say(id, "I'm busy, call me back tomorrow");
  assert.equal(busy.responseMode, 'callback');
  assert.match(busy.reply, /exact date and time/);
});

test('"can you hear me?" flagged as a missing fact is not turned into a team callback offer', async () => {
  const { id } = session();
  modelAnswer = answer('Yes, loud and clear. Shall I tell you how MY CONNECT works?', { knowledgeGap: 'Whether the customer can hear' });
  const r = await say(id, 'hello is this call about MY CONNECT, who is calling?');
  assert.equal(r.responseMode, 'llm');
  assert.doesNotMatch(r.reply, /confirmed details/);
  assert.equal(mem.getSessionMetadata(id).pendingTeamFollowUp, undefined);
  // A real missing business fact still gets the honest team offer.
  modelAnswer = answer('I am not sure.', { knowledgeGap: 'What is the annual price?' });
  const price = await say(id, 'What is the annual price?');
  assert.match(price.reply, /confirmed details.*someone from our team/);
});

test('calls without a campaign speak for MY CONNECT with its real product facts', async () => {
  const greeting = await conv.generateOpeningGreeting({ customerName: 'Rahul Kumar', campaignName: 'MY CONNECT', recorded: true });
  assert.match(greeting, /^This call may be recorded for quality and training\. Hi Rahul, this is Aria, the AI assistant for MY CONNECT\./);
  assert.doesNotMatch(greeting, /NexusCall/);
  const { id } = session();
  let prompt = '';
  axios.defaults.adapter = async request => { prompt = request.data; modelCalls++; return { data: { choices: [{ message: { content: answer('One central number for every branch.') } }] }, status: 200, headers: {}, config: request }; };
  await say(id, 'What does MY CONNECT do?');
  assert.match(prompt, /central incoming number/);
  assert.match(prompt, /professional telecaller/);
  assert.doesNotMatch(prompt, /NexusCall/);
  axios.defaults.adapter = stubModel;
});

test('a read-back callback time is confirmed by "please confirm", and unclear replies repeat the read-back', async () => {
  const { id } = session();
  modelAnswer = answer('I am not sure.', { knowledgeGap: 'What is the annual price?' });
  await say(id, 'What is the annual price?');
  assert.match((await say(id, 'ok Arya')).reply, /date and exact time.*team/);
  const proposal = await say(id, 'Tomorrow at 11 AM');
  assert.match(proposal.reply, /Should I note .*11:00 am.* team member/);
  // The 17 Dec loop: an unclear reply used to go back to "what time?". Now it repeats the read-back.
  const unclear = await say(id, 'hmm okay so');
  assert.match(unclear.reply, /Just to confirm, should I note .*11:00 am/);
  assert.doesNotMatch(unclear.reply, /What exact date and time/);
  const yes = await say(id, 'please confirm');
  assert.match(yes.reply, /recorded your request.*team member/);
  assert.ok(mem.getSessionMetadata(id).teamFollowUpId);
});

test('a confirmed team callback becomes a follow-up on the lead and rings the branch admins\' bell', async () => {
  const db = getDb();
  const branch = await db.prepare("SELECT id FROM branches WHERE code = 'CHN-01'").get();
  const leadId = newId(), phone = '+919811122233';
  await db.prepare(`INSERT INTO leads (id, branch_id, name, phone, source, status, priority, created_at, updated_at) VALUES (?, ?, 'Callback Lead', ?, 'manual', 'contacted', 'warm', ?, ?)`)
    .run(leadId, branch.id, phone, nowIso(), nowIso());
  const dueAt = new Date(Date.now() + 86400000).toISOString();
  const r = await recordAriaCall({ sessionId: `team-${Date.now()}`, channel: 'phone', provider: 'twilio', status: 'completed', durationSec: 95, customerPhone: phone, leadId, intent: 'Needs More Information',
    transcript: [{ role: 'assistant', content: 'Hi' }, { role: 'user', content: 'Call me tomorrow at 11' }], answeredAt: nowIso(),
    teamFollowUp: { dueAt, preferredTime: 'Friday 11:00 am', question: 'What is the annual price?' } });
  assert.equal(r.disposition, 'callback_requested');
  const fu = await db.prepare('SELECT * FROM follow_ups WHERE lead_id = ? AND call_id = ?').get(leadId, r.callId);
  assert.ok(fu, 'follow-up created');
  assert.equal(fu.scheduled_at, dueAt);
  assert.match(fu.purpose, /Team callback the customer requested with ARIA \(preferred: Friday 11:00 am\)\. Customer asked: What is the annual price\?/);
  assert.equal((await db.prepare('SELECT status FROM leads WHERE id = ?').get(leadId)).status, 'follow_up');
  const admins = (await db.prepare("SELECT id FROM users WHERE branch_id = ? AND role = 'branch_admin' AND is_active = 1").all(branch.id)).map(u => u.id);
  assert.ok(admins.length);
  for (const userId of admins) {
    const note = await db.prepare("SELECT * FROM notifications WHERE user_id = ? AND kind = 'callback_request'").get(userId);
    assert.ok(note, 'branch admin notified');
    assert.equal(note.link, `/leads/${leadId}`);
  }
  // Recording the same session again creates nothing new.
  const again = await recordAriaCall({ sessionId: `team-x`, channel: 'phone', provider: 'twilio', status: 'completed', customerPhone: phone, leadId, transcript: [] });
  assert.notEqual(again.callId, r.callId);
});

test('ARIA\'s Twilio recordings: only Twilio URLs, fetched, stored and marked available', async () => {
  assert.equal(rec.twilioRecordingUrl('https://evil.example/Recordings/RE1'), null);
  // Fake IDs built at runtime so secret scanners do not mistake them for real Twilio keys.
  const fakeSid = p => p + '0123456789abcdef'.repeat(2);
  const path = `/2010-04-01/Accounts/${fakeSid('AC')}/Recordings/${fakeSid('RE')}`;
  assert.equal(rec.twilioRecordingUrl('http://api.twilio.com' + path), null);
  const good = 'https://api.twilio.com' + path;
  assert.equal(rec.twilioRecordingUrl(good), good + '.mp3');

  const sessionId = `rec-${Date.now()}`;
  const r = await recordAriaCall({ sessionId, channel: 'phone', provider: 'twilio', status: 'completed', durationSec: 40, customerPhone: '+919822233344', intent: 'Interested',
    transcript: [{ role: 'assistant', content: 'Hi' }, { role: 'user', content: 'Tell me more' }], answeredAt: nowIso() });
  const db = getDb();
  assert.equal((await db.prepare('SELECT recording_status FROM calls WHERE id = ?').get(r.callId)).recording_status, 'none');
  // Twilio's recording callback arrives after the call row exists.
  assert.equal(await rec.markTwilioRecording(sessionId, good), true);
  assert.equal((await db.prepare('SELECT recording_status FROM calls WHERE id = ?').get(r.callId)).recording_status, 'pending');
  let asked = null;
  rec._setTwilioDownload(async url => { asked = url; return Buffer.from('ID3 fake mp3 bytes'); });
  assert.equal(await rec.processTwilioRecordings(), 1);
  assert.equal(asked, good + '.mp3');
  const row = await db.prepare('SELECT c.recording_status, r.storage_key, r.mime_type, r.source FROM calls c JOIN call_recordings r ON r.call_id = c.id WHERE c.id = ?').get(r.callId);
  assert.equal(row.recording_status, 'available');
  assert.equal(row.mime_type, 'audio/mpeg');
  assert.notEqual(row.source, 'transcript');
  // Failures retry later instead of giving up at once.
  const s2 = `rec2-${Date.now()}`;
  const r2 = await recordAriaCall({ sessionId: s2, channel: 'phone', provider: 'twilio', status: 'completed', customerPhone: '+919822233355', intent: 'Interested', transcript: [{ role: 'user', content: 'hi' }], answeredAt: nowIso() });
  await rec.markTwilioRecording(s2, good);
  rec._setTwilioDownload(async () => { throw Object.assign(new Error('nf'), { response: { status: 404 } }); });
  await rec.processTwilioRecordings();
  const failed = await db.prepare('SELECT recording_status, recording_attempts, recording_error FROM calls WHERE id = ?').get(r2.callId);
  assert.equal(failed.recording_status, 'pending');
  assert.equal(failed.recording_attempts, 1);
  assert.match(failed.recording_error, /404/);
});

test('the calls list says "Not recorded" for ARIA calls instead of pretending an upload is coming', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../../frontend/src/mc/pages/Calls.jsx', import.meta.url), 'utf8');
  assert.match(src, /c\.mode\?\.startsWith\('ai_'\)\) return 'Not recorded'/);
  assert.match(src, /recordingStatus === 'pending'\) return 'Fetching…'/);
});
