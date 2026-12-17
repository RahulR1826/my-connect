// ARIA over Exotel (AgentStream, bidirectional "Voicebot" stream). The same ARIA conversation engine as the
// Twilio path (conversationService.processCustomerMessage); only the transport differs:
//   Twilio: Twilio does speech-to-text per turn (<Gather>) and reads our text back.
//   Exotel: Exotel streams raw call audio over a WebSocket; we detect turns, transcribe, think, synthesise and
//           stream the reply back, and clear queued audio when the customer talks over ARIA (barge-in).
// Protocol: developer.exotel.com/docs/agentstream/websocket-protocol (events connected/start/media/dtmf/mark/stop;
// we send media/mark/clear). Audio: signed 16-bit little-endian mono PCM, base64, 8/16/24 kHz,
// chunks of 3200 to 100000 bytes in multiples of 320.
import { WebSocketServer } from 'ws';
import { timingSafeEqual, randomUUID } from 'node:crypto';
import { processCustomerMessage, generateOpeningGreeting } from '../services/conversationService.js';
import { initSession, getSession, getHistory, appendMessage, getSessionContext, getSessionMetadata, updateSessionMetadata } from '../services/memoryService.js';
import { saveCallLog, updateCallLog } from '../config/database.js';
import { addDoNotCall, updateContact } from '../services/contactService.js';
import { transcribeAudio } from '../services/sttService.js';
import { synthesizePcm } from '../services/ttsService.js';
import { piperConfigured, groqSttConfigured, warmPiper } from '../services/localVoice.js';
import { normalizeNumber } from '../services/twilioService.js';
import { exotelCredentials, exotelWebhookToken, getTelephonyConfig, publicBaseUrl } from '../repositories/telephonyConfigRepository.js';
import { ariaExotelClient } from '../telephony/exotel/service.js';
import { getDb } from '../db/index.js';
import { briefForAria } from '../services/customerBriefService.js';
import { attachAriaSession, getOverflowSettings } from './overflow.js';
import { getTwilioStatus } from '../services/twilioService.js';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';

export const STREAM_PATH = '/api/telephony/exotel/stream';
const SAMPLE_RATE = 16000;

// ── Which transport ARIA phone calls use ─────────────────────────────────────
/**
 * ARIA_TRANSPORT=exotel|twilio (server) forces one; else the Super Admin's choice ("ARIA's own calls go out through");
 * else automatic: Exotel AgentStream when Exotel is the live provider and fully set up, Twilio otherwise.
 * AgentStream (Voicebot) is not on every Exotel plan, so Twilio can carry ARIA while people call over Exotel.
 */
export async function ariaTransport() {
  const forced = String(process.env.ARIA_TRANSPORT || '').toLowerCase();
  if (forced === 'twilio' || forced === 'exotel') return forced;
  const chosen = (await getOverflowSettings()).outboundVia;
  if (chosen === 'twilio' || chosen === 'exotel') return chosen;
  return (await getTelephonyConfig())?.provider === 'exotel' && (await exotelCredentials()).complete ? 'exotel' : 'twilio';
}

export async function exotelAriaStatus() {
  const missing = [];
  if (!(await exotelCredentials()).complete) missing.push('Exotel account details');
  if (!publicBaseUrl()) missing.push('a public https URL (PUBLIC_URL or the ngrok tunnel)');
  const eleven = config.elevenlabs.sttConfigured && config.elevenlabs.voiceId;
  if (!eleven && !piperConfigured()) missing.push('a voice for ARIA (ElevenLabs: ELEVEN_API_KEY, ELEVEN_VOICE_ID; or Piper: PIPER_PATH, PIPER_MODEL)');
  if (!config.elevenlabs.sttConfigured && !groqSttConfigured()) missing.push('speech to text (ELEVEN_API_KEY, or Groq as the language model)');
  // No LLM key is not blocking: ARIA then answers with its safe fallback (offers a team callback).
  return { ready: missing.length === 0, missing };
}

/** Whether ARIA's Twilio number can take overflow calls: Twilio configured, a public URL, and a number to dial. */
export function twilioOverflowStatus() {
  const t = getTwilioStatus();
  const missing = [];
  if (!t.configured) missing.push('Twilio account (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER)');
  if (!t.publicUrl) missing.push('a public https URL (PUBLIC_URL or the ngrok tunnel)');
  if (!config.elevenlabs.ttsConfigured && config.twilio.ttsEngine !== 'polly') missing.push('a voice for ARIA');
  return { ready: missing.length === 0, missing, number: config.twilio.fromNumber ? normalizeNumber(config.twilio.fromNumber) : null };
}
/** Readiness of the overflow route in use. */
export async function overflowReady(via) {
  return via === 'twilio_number' ? twilioOverflowStatus() : exotelAriaStatus();
}

async function streamUrl(sessionId) {
  const base = publicBaseUrl().replace(/^http/, 'ws');
  const token = (await exotelWebhookToken({ create: true }));
  // Token in the query string (checked in constant time). Basic auth is still accepted if a flow was set up with it.
  return `${base}${STREAM_PATH}/${encodeURIComponent(token)}?sample-rate=${SAMPLE_RATE}&s=${sessionId}`;
}

/** Ask Exotel to ring the customer and stream the call to ARIA. Called from phoneCallService for the exotel transport. */
export async function placeExotelAriaCall(to, sessionId) {
  const st = (await exotelAriaStatus());
  if (!st.ready) throw Object.assign(new Error(`ARIA over Exotel needs ${st.missing.join(', ')}.`), { status: 503 });
  const cfg = (await getTelephonyConfig());
  const callback = `${publicBaseUrl()}/api/telephony/exotel/status?t=${encodeURIComponent((await exotelWebhookToken({ create: true })))}`;
  const call = await (await ariaExotelClient()).connectStream({
    from: to, callerId: cfg.outgoingNumber, streamUrl: (await streamUrl(sessionId)),
    statusCallback: callback, customField: `aria:${sessionId}`, timeLimit: 900,
  });
  return { sid: call.Sid, status: String(call.Status || 'queued').toLowerCase() };
}

/** Exotel status callback for an ARIA call (CustomField "aria:<sessionId>"). Returns true when handled. */
export async function handleAriaStatus(p) {
  const sessionId = String(p.CustomField || '').replace(/^aria:/, '');
  if (!getSession(sessionId)) return false;
  const meta = getSessionMetadata(sessionId);
  const status = String(p.Status || '').toLowerCase();
  const recordingUrl = typeof p.RecordingUrl === 'string' && /^https:\/\//.test(p.RecordingUrl) ? p.RecordingUrl : null;
  if (recordingUrl) (await attachRecording(sessionId, recordingUrl));
  if (String(p.EventType || '').toLowerCase() === 'answered') {
    updateSessionMetadata(sessionId, { phoneStatus: 'in-progress', answeredAt: meta.answeredAt || new Date().toISOString() });
    return true;
  }
  if (!meta.finalized && ['completed', 'busy', 'no-answer', 'failed', 'canceled'].includes(status)) {
    const { finalizePhoneCall } = await import('../services/phoneCallService.js');
    const talk = Number(p.ConversationDuration ?? 0) || undefined;
    await finalizePhoneCall(sessionId, { status: status === 'completed' && !meta.answeredAt && !talk ? 'no-answer' : status, duration: talk });
  }
  return true;
}

/** The recording URL arrives on the status callback; hand it to the same download + AI review pipeline as human calls. */
async function attachRecording(sessionId, url) {
  updateSessionMetadata(sessionId, { recordingUrl: url });
  (await getDb().prepare(`UPDATE calls SET provider_recording_url = ?, recording_status = 'pending', recording_next_at = ?
    WHERE provider = 'exotel' AND provider_call_id = ? AND recording_status IN ('none','failed')`).run(url, new Date().toISOString(), `aria:${sessionId}`));
}

// ── Audio helpers ────────────────────────────────────────────────────────────
export function rms(pcm) {
  const n = Math.floor(pcm.length / 2); if (!n) return 0;
  let sum = 0; for (let i = 0; i < n; i++) { const v = pcm.readInt16LE(i * 2); sum += v * v; }
  return Math.sqrt(sum / n);
}
export function wav(pcm, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
/** Split PCM into Exotel-legal chunks: >= 3200 bytes, multiples of 320, about 100 ms each (200 ms at 8 kHz). */
export function chunkPcm(pcm, rate) {
  const size = Math.max(3200, Math.round((rate * 2 * 0.1) / 320) * 320);
  const out = [];
  for (let i = 0; i < pcm.length; i += size) {
    let c = pcm.subarray(i, i + size);
    if (c.length < size) c = Buffer.concat([c, Buffer.alloc(size - c.length)]); // pad the tail with silence
    out.push(c);
  }
  return out;
}

// ── One live ARIA stream ─────────────────────────────────────────────────────
const VAD = { minLevel: 600, ratio: 2.6, startFrames: 2, endSilenceMs: 800, maxUtteranceMs: 20000, bargeFrames: 3, noInputMs: 9000 };

export class AriaStream {
  constructor(ws, { deps = {} } = {}) {
    this.ws = ws; this.deps = { stt: transcribeAudio, tts: synthesizePcm, think: processCustomerMessage, greet: generateOpeningGreeting, ...deps };
    this.state = 'connecting'; this.rate = SAMPLE_RATE; this.floor = 300; this.frames = []; this.speechRun = 0; this.silenceMs = 0;
    this.utterance = null; this.pending = 0; this.markSeq = 0; this.noInputTimer = null; this.ended = false; this.silentPrompts = 0;
  }
  send(obj) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(obj)); }

  async onMessage(raw) {
    let m; try { m = JSON.parse(String(raw)); } catch { return; }
    switch (m.event) {
      case 'start': return this.onStart(m);
      case 'media': return this.onMedia(Buffer.from(m.media?.payload || '', 'base64'));
      case 'mark': if (--this.pending <= 0) { this.pending = 0; this.afterSpeaking(); } return undefined;
      case 'dtmf': return undefined;
      case 'stop': return this.finish(m.stop?.reason === 'callended' ? 'caller_hung_up' : 'stream_stopped');
      default: return undefined;
    }
  }

  async onStart(m) {
    const s = m.start || {};
    this.streamSid = s.stream_sid || m.stream_sid; this.callSid = s.call_sid;
    this.rate = Number(s.media_format?.sample_rate) || this.rate;
    let sessionId = s.custom_parameters?.s;
    if (!sessionId || !getSession(sessionId)) sessionId = await this.inboundSession(s);
    this.sessionId = sessionId; this.startedAt = Date.now();
    updateSessionMetadata(sessionId, { transport: 'exotel', streamSid: this.streamSid, callSid: getSessionMetadata(sessionId).callSid || this.callSid, phoneStatus: 'in-progress', answeredAt: getSessionMetadata(sessionId).answeredAt || new Date().toISOString() });
    const meta = getSessionMetadata(sessionId);
    if (meta.contactId) updateContact(meta.contactId, { status: 'in-progress' }).catch(() => {});
    let greeting = getHistory(sessionId)[0]?.content;
    if (!greeting) { greeting = await this.deps.greet(getSessionContext(sessionId)); appendMessage(sessionId, 'assistant', greeting); }
    await this.speak(greeting);
  }

  /** A customer called in and the Exotel flow sent them to ARIA (no session prepared by us). */
  async inboundSession(s) {
    const id = randomUUID();
    const from = normalizeNumber(String(s.from || '')) || String(s.from || '');
    // Overflow: the same Exotel CallSid as the human call that nobody answered. Link to it and its lead.
    const parent = (await attachAriaSession(s.call_sid, id));
    const lead = (parent?.lead_id && (await getDb().prepare('SELECT id, name, company FROM leads WHERE id = ?').get(parent.lead_id)))
      || (from ? (await getDb().prepare('SELECT id, name, company FROM leads WHERE phone = ? ORDER BY updated_at DESC LIMIT 1').get(from)) : null);
    const customerBrief = lead ? (await briefForAria({ leadId: lead.id })) : null; // customer memory: what they already told us
    initSession(id, { customerName: lead?.name || 'there', customerPhone: from, customerCompany: lead?.company || '', agentName: 'Aria', inbound: true, leadId: lead?.id || null, customerBrief,
      campaignName: 'Inbound', campaignObjective: 'help the caller, answer from approved facts, and take a callback request for the team', timezone: 'Asia/Kolkata' });
    const callLogId = await saveCallLog({ sessionId: id, campaignId: null, customerName: lead?.name || 'Caller', customerPhone: from, status: 'active', startTime: new Date().toISOString() }).catch(() => null);
    updateSessionMetadata(id, { callLogId, channel: 'phone', inbound: true, emptyTurns: 0, parentCallId: parent?.id || null, callSid: s.call_sid || null, startTime: new Date().toISOString() });
    return id;
  }

  onMedia(pcm) {
    if (!pcm.length || this.ended) return;
    const level = rms(pcm); const ms = (pcm.length / 2 / this.rate) * 1000;
    const speech = level > Math.max(VAD.minLevel, this.floor * VAD.ratio);
    if (!speech && !this.utterance) this.floor = this.floor * 0.95 + level * 0.05;
    this.speechRun = speech ? this.speechRun + 1 : 0;

    if (this.state === 'speaking') {
      // Barge-in: the customer talks over ARIA for ~300 ms. Drop ARIA's queued audio and listen.
      if (this.speechRun >= VAD.bargeFrames) { this.send({ event: 'clear', stream_sid: this.streamSid }); this.pending = 0; this.state = 'listening'; this.beginUtterance(); }
      else { this.frames.push(pcm); if (this.frames.length > 4) this.frames.shift(); return; }
    }
    if (this.state !== 'listening') return;
    if (!this.utterance) {
      this.frames.push(pcm); if (this.frames.length > 4) this.frames.shift(); // pre-roll
      if (this.speechRun >= VAD.startFrames) this.beginUtterance();
      return;
    }
    this.utterance.chunks.push(pcm); this.utterance.ms += ms;
    this.silenceMs = speech ? 0 : this.silenceMs + ms;
    if (this.silenceMs >= VAD.endSilenceMs || this.utterance.ms >= VAD.maxUtteranceMs) this.endUtterance();
  }

  beginUtterance() { clearTimeout(this.noInputTimer); this.utterance = { chunks: [...this.frames], ms: 0 }; this.frames = []; this.silenceMs = 0; }

  async endUtterance() {
    const pcm = Buffer.concat(this.utterance.chunks); this.utterance = null; this.state = 'thinking';
    let text = '';
    try { text = (await this.deps.stt(wav(pcm, this.rate), 'audio/wav') || '').trim(); }
    catch (e) { logger.warn(`ARIA stream STT failed: ${e.message}`); }
    if (this.ended) return;
    if (!text) { this.state = 'listening'; this.armNoInput(); return; }
    await this.turn(text);
  }

  async turn(text) {
    const id = this.sessionId; const meta = getSessionMetadata(id); const started = Date.now();
    let result;
    try {
      result = await this.deps.think(id, text, [...getHistory(id)], { ...getSessionContext(id), callbackRequested: meta.callbackRequested, previousIntent: meta.intent }, 'phone');
    } catch (e) {
      logger.error(`ARIA stream turn failed: ${e.message}`);
      result = { reply: 'Sorry, could you repeat that?', shouldEndCall: false };
    }
    if (this.ended) return;
    appendMessage(id, 'user', text); appendMessage(id, 'assistant', result.reply);
    updateSessionMetadata(id, { ...result, callbackRequested: result.callbackRequested || meta.callbackRequested, emptyTurns: 0, lastLatencyMs: Date.now() - started });
    if (meta.callLogId) updateCallLog(meta.callLogId, { intent: result.intent, sentiment: result.sentiment, conversationStage: result.conversationStage, callbackRequested: result.callbackRequested || meta.callbackRequested }).catch(() => {});
    if (result.intent === 'Do Not Call') addDoNotCall(getSessionContext(id).customerPhone).catch(() => {});
    this.endAfterSpeaking = Boolean(result.shouldEndCall || result.intent === 'Do Not Call');
    logger.info(`ARIA (Exotel) turn ${Date.now() - started} ms: ${result.intent || '-'}`);
    await this.speak(result.reply);
  }

  async speak(text) {
    this.state = 'speaking';
    let pcm;
    try { pcm = await this.deps.tts(text, this.rate); }
    catch (e) { logger.error(`ARIA stream TTS failed: ${e.message}`); this.state = 'listening'; if (this.endAfterSpeaking) this.hangup(); return; }
    if (this.ended) return;
    for (const c of chunkPcm(pcm, this.rate)) this.send({ event: 'media', stream_sid: this.streamSid, media: { payload: c.toString('base64') } });
    this.pending += 1;
    this.send({ event: 'mark', stream_sid: this.streamSid, mark: { name: `aria-${++this.markSeq}` } });
  }

  afterSpeaking() {
    if (this.state !== 'speaking') return;
    if (this.endAfterSpeaking) { this.hangup(); return; }
    this.state = 'listening'; this.frames = []; this.armNoInput();
  }

  armNoInput() {
    clearTimeout(this.noInputTimer);
    this.noInputTimer = setTimeout(() => {
      if (this.state !== 'listening' || this.utterance || this.ended) return;
      this.silentPrompts += 1;
      const last = this.silentPrompts >= 2;
      if (last) this.endAfterSpeaking = true;
      const reply = last ? "I can't hear you, so I'll try another time. Goodbye." : 'Are you still there?';
      appendMessage(this.sessionId, 'assistant', reply);
      this.speak(reply);
    }, VAD.noInputMs);
    this.noInputTimer.unref?.();
  }

  /** End the call: close the stream (ends the Voicebot leg) and ask Exotel to hang up the call. */
  async hangup() {
    if (this.callSid) (await (await ariaExotelClient()).hangup(this.callSid).catch(e => logger.warn(`ARIA hang-up via Exotel failed: ${e.message}`)));
    try { this.ws.close(1000, 'ARIA ended the call'); } catch { /* closed */ }
    await this.finish('aria_ended');
  }

  async finish(reason) {
    if (this.ended) return; this.ended = true; clearTimeout(this.noInputTimer);
    try { if (this.ws.readyState === 1) this.ws.close(1000, 'Stream finished'); } catch { /* already closed */ }
    if (!this.sessionId) return;
    const { finalizePhoneCall } = await import('../services/phoneCallService.js');
    const duration = this.startedAt ? Math.round((Date.now() - this.startedAt) / 1000) : 0;
    updateSessionMetadata(this.sessionId, { endReason: reason });
    await finalizePhoneCall(this.sessionId, { status: 'completed', duration }).catch(e => logger.error(`ARIA finalize failed: ${e.message}`));
  }
}

// ── WebSocket endpoint ───────────────────────────────────────────────────────
async function tokenOk(given) {
  const expected = (await exotelWebhookToken());
  if (!expected || typeof given !== 'string') return false;
  const a = Buffer.from(given); const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
export async function streamAuthorized(req) {
  const url = new URL(req.url, 'http://x');
  const basic = /^Basic\s+(.+)$/i.exec(req.headers.authorization || '');
  if (basic) {
    const pass = Buffer.from(basic[1], 'base64').toString('utf8').split(':').slice(1).join(':');
    if ((await tokenOk(pass)) || (await tokenOk(decodeURIComponent(pass)))) return true;
  }
  // Exotel's Voicebot applet may move query parameters out of the URL, so the token can also be the last path segment:
  // wss://host/api/telephony/exotel/stream/<token>
  const inPath = url.pathname.startsWith(STREAM_PATH + '/') ? decodeURIComponent(url.pathname.slice(STREAM_PATH.length + 1).split('/')[0]) : null;
  if (inPath && (await tokenOk(inPath))) return true;
  return tokenOk(url.searchParams.get('t'));
}
const maskStreamUrl = u => String(u || '').replace(/([?&]t=|\/stream\/)[^&/?]+/g, '$1…').slice(0, 300);

export function attachAriaStream(httpServer, opts = {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  if (!opts.deps) warmPiper(); // load the free local voice now, so the first greeting is not delayed
  httpServer.on('upgrade', async (req, socket, head) => {
    if (!req.url?.startsWith(STREAM_PATH)) return; // Socket.IO handles its own path
    if (!opts.deps) warmPiper(); // restarts the local voice if it stopped
    let authorized = false;
    try { authorized = await streamAuthorized(req); } catch (e) { logger.error(`ARIA stream auth failed: ${e.message}`); }
    if (!authorized) { logger.warn(`ARIA stream refused: bad token (url ${maskStreamUrl(req.url)}, basic auth ${/^Basic\s/i.test(req.headers.authorization || '') ? 'yes' : 'no'})`); socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, ws => {
      const session = new AriaStream(ws, opts);
      ws.on('message', d => { session.onMessage(d).catch(e => logger.error(`ARIA stream: ${e.message}`)); });
      ws.on('close', () => { session.finish('socket_closed').catch(() => {}); });
      ws.on('error', e => logger.warn(`ARIA stream socket error: ${e.message}`));
    });
  });
  return wss;
}
