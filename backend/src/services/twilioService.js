import axios from 'axios';
import { randomUUID } from 'crypto';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { synthesizeSpeech } from './ttsService.js';
import { assertCallable } from '../compliance/suppression.js';

const API = 'https://api.twilio.com/2010-04-01';

function auth() {
  return { username: config.twilio.accountSid, password: config.twilio.authToken };
}

let runtimePublicUrl = '';
export function setPublicUrl(url) { runtimePublicUrl = (url || '').replace(/\/$/, ''); }
export function getPublicUrl() { return config.publicUrl || runtimePublicUrl; }

export function getTwilioStatus() {
  return {
    configured: config.twilio.configured,
    fromNumber: config.twilio.fromNumber ? `••••${config.twilio.fromNumber.slice(-4)}` : null,
    publicUrl: getPublicUrl() || null,
    ready: config.twilio.configured && Boolean(getPublicUrl()),
    ttsEngine: config.twilio.ttsEngine,
    voice: config.twilio.voice,
  };
}

/** Normalise a phone number to E.164. Bare 10-digit numbers are treated as Indian (+91). */
export function normalizeNumber(raw = '') {
  let n = String(raw).replace(/[\s\-().]/g, '');
  if (n.startsWith('00')) n = `+${n.slice(2)}`;
  if (/^0\d{10}$/.test(n)) n = n.slice(1);
  if (/^\d{10}$/.test(n)) n = `+91${n}`;
  if (/^\d{11,15}$/.test(n)) n = `+${n}`;
  return /^\+\d{8,15}$/.test(n) ? n : null;
}

export async function createOutboundCall(to, sessionId) {
  (await assertCallable(to, { path: 'twilio' })); // Phase 8: never reach the provider for a Do Not Call number
  const base = getPublicUrl();
  const params = new URLSearchParams({
    To: to,
    From: config.twilio.fromNumber,
    Url: `${base}/api/twilio/voice?sid=${sessionId}`,
    Method: 'POST',
    StatusCallback: `${base}/api/twilio/status?sid=${sessionId}`,
    StatusCallbackMethod: 'POST',
    Timeout: '30',
  });
  for (const ev of ['initiated', 'ringing', 'answered', 'completed']) params.append('StatusCallbackEvent', ev);
  // ARIA's calls are recorded (ARIA says so in its first sentence); the recording joins the same review flow.
  if (String(process.env.ARIA_RECORD_CALLS || '').toLowerCase() !== 'false') {
    params.append('Record', 'true');
    params.append('RecordingChannels', 'mono');
    params.append('RecordingStatusCallback', `${base}/api/twilio/recording?sid=${sessionId}`);
    params.append('RecordingStatusCallbackMethod', 'POST');
    params.append('RecordingStatusCallbackEvent', 'completed');
  }

  try {
    const { data } = await axios.post(`${API}/Accounts/${config.twilio.accountSid}/Calls.json`, params, {
      auth: auth(), timeout: 15000,
    });
    logger.info(`Twilio call created ${data.sid} -> ${to}`);
    return data;
  } catch (err) {
    const d = err.response?.data;
    const msg = d?.message || err.message;
    logger.error(`Twilio call failed: ${msg}`);
    throw Object.assign(new Error(msg), { status: err.response?.status === 401 ? 401 : 400, code: d?.code ? `TWILIO_${d.code}` : 'TWILIO_ERROR', moreInfo: d?.more_info });
  }
}

export async function hangupCall(callSid) {
  const params = new URLSearchParams({ Status: 'completed' });
  await axios.post(`${API}/Accounts/${config.twilio.accountSid}/Calls/${callSid}.json`, params, { auth: auth(), timeout: 10000 });
}
export async function fetchRemoteCall(callSid) {
  const {data} = await axios.get(`${API}/Accounts/${config.twilio.accountSid}/Calls/${callSid}.json`, {auth:auth(),timeout:5000});
  return data;
}

// ─── TwiML helpers ────────────────────────────────────────────────────────────
const esc = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

// Short-lived cache of ElevenLabs audio clips served to Twilio via <Play>
const audioCache = new Map();
export function getAudio(id) { return audioCache.get(id); }

async function speakNode(text) {
  if (config.twilio.ttsEngine === 'elevenlabs' && config.elevenlabs.ttsConfigured) {
    try {
      const buf = await synthesizeSpeech(text);
      const id = randomUUID();
      audioCache.set(id, buf);
      setTimeout(() => audioCache.delete(id), 10 * 60 * 1000);
      return `<Play>${esc(`${getPublicUrl()}/api/twilio/audio/${id}.mp3`)}</Play>`;
    } catch (err) {
      logger.warn(`ElevenLabs failed for phone audio, using Twilio voice: ${err.message}`);
    }
  }
  return `<Say voice="${esc(config.twilio.voice)}" language="${esc(config.twilio.language)}">${esc(text)}</Say>`;
}

function gatherAttrs(sessionId) {
  const lang = config.twilio.language;
  const attrs = {
    input: 'speech',
    action: `/api/twilio/gather?sid=${sessionId}`,
    method: 'POST',
    language: lang,
    speechTimeout: 'auto',
    speechModel: 'phone_call',
    actionOnEmptyResult: 'true',
    timeout: '6',
    hints: 'demo, pricing, price, callback, not interested, busy, WhatsApp, email, tomorrow, yes, no',
  };
  if (lang === 'en-US') attrs.enhanced = 'true';
  return Object.entries(attrs).map(([k, v]) => `${k}="${esc(v)}"`).join(' ');
}

/** Speak `text`, then listen for the customer's reply (they can interrupt while ARIA speaks). */
export async function twimlSayAndListen(text, sessionId) {
  const speech = await speakNode(text);
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Gather ${gatherAttrs(sessionId)}>${speech}</Gather></Response>`;
}

export async function twimlSayAndHangup(text) {
  const speech = await speakNode(text);
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${speech}<Pause length="1"/><Hangup/></Response>`;
}
