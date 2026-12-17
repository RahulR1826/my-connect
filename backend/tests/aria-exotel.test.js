// ARIA over Exotel AgentStream: outbound Connect Voice AI request, the bidirectional WebSocket protocol
// (start, media, mark, clear, stop), turn-taking, barge-in, hang-up and the CRM record. No network:
// Exotel's HTTP API is a fake fetch; speech-to-text, text-to-speech and the ARIA brain are stubs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { useTestDatabase } from './helpers/testDb.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'myconnect-aria-exotel-'));
useTestDatabase('aria-exotel');
process.env.RECORDINGS_DIR = path.join(tmp, 'recordings');
process.env.FIREBASE_ENABLED = 'false';
process.env.LLM_API_KEY = '';
process.env.ELEVEN_API_KEY = 'sk_test_only'; process.env.ELEVEN_VOICE_ID = 'voice-test';
process.env.TWILIO_ACCOUNT_SID = ''; process.env.TWILIO_AUTH_TOKEN = ''; process.env.TWILIO_PHONE_NUMBER = '';
process.env.DEMO_MODE = 'true';
process.env.DEMO_ALLOW_TELEPHONY_CHANGES = 'true';
process.env.TELEPHONY_ENCRYPTION_KEY = 'test-key-0123456789abcdef';
process.env.PUBLIC_URL = 'https://myconnect.example.test';
process.env.EXOTEL_ACCOUNT_SID = 'acct-test'; process.env.EXOTEL_API_KEY = 'key-test'; process.env.EXOTEL_API_TOKEN = 'token-test';
process.env.EXOTEL_WEBHOOK_TOKEN = 'aria-webhook-token-0123456789';
process.env.LIVE_CALL_ALLOWLIST = '+919811112222,+919822223333,+919833334444';
process.env.NODE_ENV = 'test';

const { bootstrap } = await import('../src/app.js');
const { getDb } = await import('../src/db/index.js');
const exotel = await import('../src/telephony/exotel/service.js');
const { updateTelephonyConfig } = await import('../src/repositories/telephonyConfigRepository.js');
const { attachAriaStream, chunkPcm, ariaTransport } = await import('../src/aria/exotelTransport.js');
const { placePhoneCall } = await import('../src/services/phoneCallService.js');
const { getSessionMetadata } = await import('../src/services/memoryService.js');

const TOKEN = process.env.EXOTEL_WEBHOOK_TOKEN;
const q = sql => getDb().prepare(sql);
const sent = [];
exotel._setFetch(async (url, init = {}) => {
  const u = new URL(url);
  const form = init.body ? Object.fromEntries(new URLSearchParams(String(init.body))) : null;
  sent.push({ method: init.method || 'GET', path: u.pathname, form });
  const json = body => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  if (u.pathname.endsWith('/Calls/connect.json')) return json({ Call: { Sid: `CA${sent.length}`, Status: 'queued' } });
  if (u.pathname.endsWith('/ActiveLegs.json')) return json({ ActiveLegs: [{ Sid: 'leg-1' }] });
  if (/\/Legs\/[^/]+\.json$/.test(u.pathname)) return json({ ok: true });
  return new Response('{}', { status: 500 });
});

// Stubbed speech and brain.
const heard = []; let replies = [];
const deps = {
  stt: async () => heard.shift() || '',
  tts: async (text, rate) => Buffer.alloc(Math.round(rate * 2 * (text.length > 40 ? 1.2 : 0.5)), 0),
  think: async () => replies.shift() || { reply: 'Okay.', intent: 'Unknown', shouldEndCall: false },
};

let server, port;
before(async () => {
  const app = await bootstrap();
  server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  port = server.address().port;
  attachAriaStream(server, { deps });
  const admin = (await q("SELECT id FROM users WHERE role = 'super_admin' LIMIT 1").get());
  (await updateTelephonyConfig(admin.id, { provider: 'exotel' }));
});
// Close every stream socket first: an upgraded socket left open by a failed test would keep server.close() waiting.
const openSockets = new Set();
after(() => new Promise(r => { for (const ws of openSockets) ws.terminate(); server.close(r); server.closeAllConnections(); }));

const LOUD = (() => { const b = Buffer.alloc(3200); for (let i = 0; i < 1600; i++) b.writeInt16LE(i % 2 ? 9000 : -9000, i * 2); return b; })();
const QUIET = Buffer.alloc(3200);

function openStream({ auth = TOKEN } = {}) {
  const headers = auth ? { Authorization: `Basic ${Buffer.from(`aria:${auth}`).toString('base64')}` } : {};
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/telephony/exotel/stream?sample-rate=16000`, { headers });
  openSockets.add(ws); ws.on('close', () => openSockets.delete(ws));
  const inbox = [];
  ws.on('message', d => inbox.push(JSON.parse(String(d))));
  // 10 s: when every test file runs at once the machine is busy, and 3 s was not always enough.
  const waitFor = (pred, ms = 10000) => new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = () => { const i = inbox.findIndex(pred); if (i >= 0) return resolve(inbox.splice(0, i + 1).pop()); if (Date.now() - t0 > ms) return reject(new Error('timed out waiting for a stream message')); setTimeout(tick, 10); };
    tick();
  });
  const send = obj => ws.send(JSON.stringify(obj));
  const media = buf => send({ event: 'media', stream_sid: 'MZ1', media: { chunk: 1, timestamp: '0', payload: buf.toString('base64') } });
  return { ws, inbox, waitFor, send, media, opened: new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); }) };
}
const start = (s, sessionId, callSid = 'CA-live') => s.send({ event: 'start', sequence_number: 1, stream_sid: 'MZ1',
  start: { stream_sid: 'MZ1', call_sid: callSid, account_sid: 'acct-test', from: '+919811112222', to: '+914440002000', custom_parameters: { s: sessionId }, media_format: { encoding: 'raw', sample_rate: '16000', bit_rate: '128' } } });

test('ARIA uses Exotel when Exotel is the live provider', async () => {
  assert.equal((await ariaTransport()), 'exotel');
});

test('audio chunks follow Exotel rules: at least 3200 bytes and a multiple of 320', () => {
  for (const rate of [8000, 16000, 24000]) {
    for (const c of chunkPcm(Buffer.alloc(12345), rate)) { assert.ok(c.length >= 3200); assert.equal(c.length % 320, 0); }
  }
});

let firstSession;
test('outbound ARIA call asks Exotel to ring the customer and stream to our wss endpoint', async () => {
  const r = await placePhoneCall({ phone: '+919811112222', customerInfo: { name: 'Asha' } });
  const req = sent.filter(x => x.path.endsWith('/Calls/connect.json')).pop();
  assert.equal(req.form.From, '+919811112222');
  assert.equal(req.form.StreamType, 'bidirectional');
  assert.equal(req.form.CustomField, `aria:${r.sessionId}`);
  assert.ok(req.form.CallerId, 'central outgoing number is the caller id');
  const u = new URL(req.form.StreamUrl.replace(/^wss:/, 'https:'));
  assert.equal(u.pathname, `/api/telephony/exotel/stream/${TOKEN}`, 'token in the path: Exotel may drop query parameters');
  assert.equal(u.searchParams.get('sample-rate'), '16000');
  assert.equal(u.searchParams.get('s'), r.sessionId);
  assert.equal(u.username, '', 'no credentials in the URL');
  assert.equal(getSessionMetadata(r.sessionId).transport, 'exotel');
  firstSession = r.sessionId;
});

test('demo mode refuses ARIA calls to numbers that are not on the allowlist', async () => {
  await assert.rejects(placePhoneCall({ phone: '+919700000000', customerInfo: { name: 'Stranger' } }), /approved test numbers/i);
});

test('the stream refuses a connection without the secret token', async () => {
  const s = openStream({ auth: 'wrong-token' });
  await assert.rejects(s.opened);
});

test('the stream accepts the token as the last path segment (Exotel Voicebot drops query parameters)', async () => {
  const open = path => new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`); openSockets.add(ws); ws.on('close', () => openSockets.delete(ws));
    ws.on('open', () => { ws.close(); resolve(true); }); ws.on('error', reject); ws.on('unexpected-response', () => reject(new Error('refused')));
  });
  assert.equal(await open(`/api/telephony/exotel/stream/${TOKEN}`), true);
  assert.equal(await open(`/api/telephony/exotel/stream/${TOKEN}?sample-rate=16000`), true);
  await assert.rejects(open('/api/telephony/exotel/stream/wrong-token'));
  await assert.rejects(open('/api/telephony/exotel/stream'));
});

test('a full ARIA conversation over the stream: greet, listen, answer, hang up, record in the CRM', async () => {
  const { sessionId } = await placePhoneCall({ phone: '+919822223333', customerInfo: { name: 'Bala' } });
  const s = openStream(); await s.opened;
  s.send({ event: 'connected' });
  start(s, sessionId, 'CA-full');

  // Greeting: media chunks, then a mark.
  const firstMedia = await s.waitFor(m => m.event === 'media');
  assert.equal(firstMedia.stream_sid, 'MZ1');
  assert.ok(Buffer.from(firstMedia.media.payload, 'base64').length >= 3200);
  const mark1 = await s.waitFor(m => m.event === 'mark');
  s.send({ event: 'mark', stream_sid: 'MZ1', mark: { name: mark1.mark.name } }); // played

  // The customer speaks for 300 ms, then is silent: one utterance.
  heard.push('Yes, I am interested in the annual plan.');
  replies.push({ reply: 'Wonderful, our team will follow up with you.', intent: 'Interested', sentiment: 'Positive', shouldEndCall: true });
  for (let i = 0; i < 3; i++) s.media(LOUD);
  for (let i = 0; i < 10; i++) s.media(QUIET);

  const mark2 = await s.waitFor(m => m.event === 'mark');
  const closed = new Promise(r => s.ws.once('close', r));
  s.send({ event: 'mark', stream_sid: 'MZ1', mark: { name: mark2.mark.name } }); // reply played: ARIA ends the call
  await closed;
  await new Promise(r => setTimeout(r, 150));

  assert.ok(sent.some(x => x.path.endsWith('/Calls/CA-full/ActiveLegs.json')), 'asked Exotel for the live legs');
  assert.ok(sent.some(x => x.method === 'PUT' && x.form?.Action === 'hangup'), 'hung up the call');
  const row = (await q('SELECT * FROM calls WHERE provider_call_id = ?').get(`aria:${sessionId}`));
  assert.ok(row, 'one CRM call');
  assert.equal(row.provider, 'exotel');
  assert.equal(row.mode, 'ai_campaign');
  assert.equal(row.status, 'completed');
  assert.equal(row.disposition, 'interested');
  const transcript = JSON.parse(row.ai_transcript);
  assert.ok(transcript.some(m => m.role === 'user' && /annual plan/.test(m.content)));
  assert.equal((await q('SELECT status FROM leads WHERE id = ?').get(row.lead_id)).status, 'interested');
});

test('barge-in: the customer talks over ARIA and the queued audio is cleared', async () => {
  const { sessionId } = await placePhoneCall({ phone: '+919833334444', customerInfo: { name: 'Chitra' } });
  const s = openStream(); await s.opened;
  start(s, sessionId, 'CA-barge');
  await s.waitFor(m => m.event === 'mark'); // greeting queued, not yet played
  for (let i = 0; i < 4; i++) s.media(LOUD);
  const clear = await s.waitFor(m => m.event === 'clear');
  assert.equal(clear.stream_sid, 'MZ1');
  s.send({ event: 'stop', stream_sid: 'MZ1', stop: { call_sid: 'CA-barge', reason: 'callended' } });
  await new Promise(r => setTimeout(r, 150));
  assert.ok((await q('SELECT id FROM calls WHERE provider_call_id = ?').get(`aria:${sessionId}`)), 'the caller hanging up still records the call');
});

test('an unanswered ARIA call is closed by the Exotel status callback', async () => {
  const sessionId = firstSession; // placed earlier, never answered
  const res = await fetch(`http://127.0.0.1:${port}/api/telephony/exotel/status?t=${TOKEN}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ CallSid: 'CA-busy', Status: 'busy', EventType: 'terminal', CustomField: `aria:${sessionId}` }),
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).aria, true);
  const row = (await q('SELECT * FROM calls WHERE provider_call_id = ?').get(`aria:${sessionId}`));
  assert.equal(row.status, 'busy');
  assert.equal(row.disposition, 'busy');
  assert.equal(getSessionMetadata(sessionId).finalized, true);
});

// Close the MySQL pool last, so the test process can exit.
after(async () => { const { closeDb } = await import('../src/db/index.js'); await closeDb(); });
