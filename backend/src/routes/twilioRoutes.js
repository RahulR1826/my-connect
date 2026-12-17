import { Router } from 'express';
import { createHmac, timingSafeEqual } from 'crypto';
import { config } from '../config/env.js';
import { getTwilioStatus, getPublicUrl, twimlSayAndListen, twimlSayAndHangup, getAudio } from '../services/twilioService.js';
import { processCustomerMessage, generateOpeningGreeting } from '../services/conversationService.js';
import { getSession, getHistory, appendMessage, getSessionContext, updateSessionMetadata, getSessionMetadata, initSession, getAllSessions } from '../services/memoryService.js';
import { updateCallLog, saveCallLog } from '../config/database.js';
import { randomUUID } from 'crypto';
import { getOverflowSettings, takeTwilioHandoff } from '../aria/overflow.js';
import { getKillSwitch } from '../aria/campaignCrm.js';
import { normalizeNumber } from '../services/twilioService.js';
import { getDb } from '../db/index.js';
import { briefForAria } from '../services/customerBriefService.js';
import { placePhoneCall, finalizePhoneCall, endPhoneCall, TERMINAL } from '../services/phoneCallService.js';
import { updateContact, addDoNotCall } from '../services/contactService.js';
import { logger } from '../utils/logger.js';

const router = Router();
const xml = (res, text) => res.type('text/xml').send(text);
function verifyTwilio(req, res, next) {
  const signature = req.get('X-Twilio-Signature') || '';
  const url = `${getPublicUrl()}${req.originalUrl}`;
  const data = url + Object.keys(req.body).sort().map(k => k + req.body[k]).join('');
  const expected = createHmac('sha1', config.twilio.authToken).update(data).digest('base64');
  const a = Buffer.from(signature), b = Buffer.from(expected);
  if (!config.twilio.configured || a.length !== b.length || !timingSafeEqual(a,b)) return res.status(403).json({ error: 'Invalid Twilio signature' });
  next();
}
// ariaLine: which line ARIA's own calls use now (Super Admin setting); ready: whether that line can call.
router.get('/status', async (req,res,next) => {
  try {
    const [{ ariaTransport }, { ariaPhoneReady }] = await Promise.all([import('../aria/exotelTransport.js'), import('../services/phoneCallService.js')]);
    res.json({ ...getTwilioStatus(), ariaLine: await ariaTransport(), ready: await ariaPhoneReady() });
  } catch (err) { next(err); }
});
router.post('/call', async (req,res,next) => { try { res.json(await placePhoneCall(req.body)); } catch (err) { next(err); } });
router.post('/hangup', async (req,res,next) => { try { await endPhoneCall(req.body.sessionId); res.json({ ok: true }); } catch (err) { next(err); } });
router.get('/session/:id', (req,res) => {
  const s = getSession(req.params.id);
  if (!s) return res.status(404).json({ error: 'Session not found' });
  res.json({ sessionId: req.params.id, ...s });
});
const sessionForCallSid = callSid => (callSid ? getAllSessions().find(s => s.callSid === callSid)?.id : undefined);

/**
 * A call that reached ARIA's Twilio number (no session of ours in the URL). Set the number's "A call comes in"
 * webhook to /api/twilio/voice. Used for overflow from Exotel: MY CONNECT dialled this number for a caller nobody
 * could answer, and the waiting hand-off links ARIA's call to that human call and its lead.
 */
async function inboundSession(body) {
  const existing = sessionForCallSid(body.CallSid);
  if (existing) return existing; // Twilio retried the webhook
  const [settings, kill] = await Promise.all([getOverflowSettings(), getKillSwitch()]);
  if (!settings.enabled || settings.via !== 'twilio_number' || kill.on) return null;
  const id = randomUUID();
  const from = normalizeNumber(String(body.From || '')) || null;
  const parent = (await takeTwilioHandoff(from, id));
  const phone = parent?.customer_phone || from || 'unknown';
  const db = getDb();
  const lead = (parent?.lead_id && (await db.prepare('SELECT id, name, company FROM leads WHERE id = ?').get(parent.lead_id)))
    || (phone !== 'unknown' ? (await db.prepare('SELECT id, name, company FROM leads WHERE phone = ? ORDER BY updated_at DESC LIMIT 1').get(phone)) : null);
  const customerBrief = lead ? (await briefForAria({ leadId: lead.id })) : null; // customer memory: what they already told us
  initSession(id, { customerName: lead?.name || 'there', customerPhone: phone, customerCompany: lead?.company || '', agentName: 'Aria', inbound: true, leadId: lead?.id || null, customerBrief,
    campaignName: 'Inbound', campaignObjective: 'help the caller, answer from approved facts, and take a callback request for the team', timezone: settings.timezone || 'Asia/Kolkata' });
  const callLogId = await saveCallLog({ sessionId: id, campaignId: null, customerName: lead?.name || 'Caller', customerPhone: phone, status: 'active', startTime: new Date().toISOString() }).catch(() => null);
  updateSessionMetadata(id, { callLogId, channel: 'phone', transport: 'twilio', inbound: true, emptyTurns: 0, parentCallId: parent?.id || null,
    callSid: String(body.CallSid || '') || null, startTime: new Date().toISOString(), phoneStatus: 'in-progress' });
  logger.info(`ARIA answered a call on its Twilio number${parent ? ` (overflow from call ${parent.id})` : ' (direct)'}`);
  return id;
}

router.post('/voice', verifyTwilio, async (req,res,next) => {
  let id = req.query.sid;
  try {
    if (!id) {
      id = await inboundSession(req.body || {});
      if (!id) return xml(res, await twimlSayAndHangup('Sorry, nobody can take your call right now. Please try again later. Goodbye.'));
    }
    if (!getSession(id)) return xml(res, await twimlSayAndHangup('This call has expired. Goodbye.'));
    if (getSessionMetadata(id).finalized) return xml(res, await twimlSayAndHangup('This call has ended. Goodbye.'));
    let greeting = getHistory(id)[0]?.content;
    if (!greeting) { greeting = await generateOpeningGreeting(getSessionContext(id)); appendMessage(id,'assistant',greeting); }
    updateSessionMetadata(id, { phoneStatus: 'in-progress', answeredAt: getSessionMetadata(id).answeredAt || new Date().toISOString() });
    const meta = getSessionMetadata(id);
    if (meta.contactId) await updateContact(meta.contactId, { status: 'in-progress' });
    xml(res, await twimlSayAndListen(greeting,id));
  } catch (err) { next(err); }
});
const gathering = new Set();
router.post('/gather', verifyTwilio, async (req,res) => {
  const id = req.query.sid;
  try {
    if (!getSession(id) || getSessionMetadata(id).finalized) return xml(res, await twimlSayAndHangup('This call has ended. Goodbye.'));
    if (gathering.has(id)) return res.status(409).end();
    gathering.add(id);
    const meta = getSessionMetadata(id), speech = String(req.body.SpeechResult || '').trim();
    if (!speech) {
      const emptyTurns = (meta.emptyTurns || 0) + 1;
      updateSessionMetadata(id, { emptyTurns });
      const reply = emptyTurns >= 3 ? "I can't hear you, so I'll try another time. Goodbye." : "Sorry, I didn't catch that. Could you repeat it?";
      appendMessage(id,'assistant',reply);
      return xml(res, emptyTurns >= 3 ? await twimlSayAndHangup(reply) : await twimlSayAndListen(reply,id));
    }
    const started = Date.now();
    updateSessionMetadata(id, { emptyTurns: 0, agentThinking: true });
    const result = await processCustomerMessage(id,speech,[...getHistory(id)],{...getSessionContext(id), callbackRequested:meta.callbackRequested, previousIntent:meta.intent},'phone');
    if (getSessionMetadata(id).finalized || getSessionMetadata(id).finalizing) return xml(res, await twimlSayAndHangup('Goodbye.'));
    appendMessage(id,'user',speech); appendMessage(id,'assistant',result.reply);
    updateSessionMetadata(id, { ...result, callbackRequested: result.callbackRequested || meta.callbackRequested, agentThinking: false, lastLatencyMs: Date.now()-started });
    await updateCallLog(meta.callLogId, { intent: result.intent, sentiment: result.sentiment, conversationStage: result.conversationStage, callbackRequested: result.callbackRequested || meta.callbackRequested });
    if (result.intent === 'Do Not Call') await addDoNotCall(getSessionContext(id).customerPhone);
    const end = result.shouldEndCall || result.intent === 'Do Not Call';
    xml(res, end ? await twimlSayAndHangup(result.reply) : await twimlSayAndListen(result.reply,id));
  } catch (err) {
    logger.error(`Phone turn failed: ${err.message}`);
    updateSessionMetadata(id, { agentThinking: false });
    xml(res, await twimlSayAndListen('Sorry, could you repeat that?',id));
  } finally { gathering.delete(id); updateSessionMetadata(id,{agentThinking:false}); }
});
// Twilio finished an ARIA call recording. Kept on the session (the CRM row may not exist yet) and on the call row.
router.post('/recording', verifyTwilio, async (req,res,next) => {
  try {
    const id = String(req.query.sid || '');
    if (String(req.body.RecordingStatus || '').toLowerCase() !== 'completed') return res.sendStatus(204);
    const { twilioRecordingUrl, markTwilioRecording } = await import('../aria/twilioRecordings.js');
    const url = twilioRecordingUrl(req.body.RecordingUrl);
    if (!url) return res.sendStatus(204);
    if (getSession(id)) updateSessionMetadata(id, { recordingUrl: url });
    await markTwilioRecording(id, url);
    res.sendStatus(204);
  } catch (err) { next(err); }
});
router.post('/status', verifyTwilio, async (req,res,next) => {
  try {
    const id = req.query.sid || sessionForCallSid(req.body.CallSid), status = req.body.CallStatus, meta = getSessionMetadata(id);
    if (!getSession(id) || meta.finalized) return res.sendStatus(204);
    const rank = { initiating: 0, queued: 1, initiated: 1, ringing: 2, 'in-progress': 3 };
    if (TERMINAL.has(status)) {
      await finalizePhoneCall(id, { status, duration: req.body.CallDuration ? Number(req.body.CallDuration) : undefined });
    } else if ((rank[status] ?? -1) >= (rank[meta.phoneStatus] ?? 0)) {
      updateSessionMetadata(id, { phoneStatus: status });
      if (meta.contactId) await updateContact(meta.contactId, { status });
    }
    res.sendStatus(204);
  } catch (err) { next(err); }
});
router.get('/audio/:file', (req,res) => {
  const buf = getAudio(req.params.file.replace(/\.mp3$/,''));
  if (!buf) return res.sendStatus(404);
  res.type('audio/mpeg').send(buf);
});
export default router;
