import {getCallback,saveCallback,completeCallback} from './callbackService.js';
import { getCampaignContext } from './campaignProfileService.js';
import { randomUUID } from 'crypto';
import { getTwilioStatus, normalizeNumber, createOutboundCall, hangupCall, fetchRemoteCall } from './twilioService.js';
import { briefForAria } from './customerBriefService.js';
import { initSession, getSession, getHistory, getSessionContext, getSessionMetadata, updateSessionMetadata, getAllSessions } from './memoryService.js';
import { saveCallLog, updateCallLog } from '../config/database.js';
import { generateCallSummary } from './conversationService.js';
import { updateContact, isDoNotCall } from './contactService.js';
import { recordAriaCallSafely } from '../aria/crmBridge.js';
import { teamFollowUpForSession } from './teamFollowUpService.js';
import { scheduleRetry } from '../aria/campaignCrm.js';
import { releaseAria } from '../aria/overflow.js';
import { ariaTransport, exotelAriaStatus, placeExotelAriaCall } from '../aria/exotelTransport.js';
import { assertLiveCallAllowed } from './demoGuard.js';
import { assertCallable } from '../compliance/suppression.js';

/** Whether ARIA can place phone calls now, through whichever transport is in use (Exotel or Twilio). */
export async function ariaPhoneReady() {
  return (await ariaTransport()) === 'exotel' ? (await exotelAriaStatus()).ready : getTwilioStatus().ready;
}

export const TERMINAL = new Set(['completed','busy','no-answer','failed','canceled','interrupted']);
const finalizing = new Map();
let reconciling = false;
export async function reconcilePhoneCalls() {
  if (reconciling || !getTwilioStatus().configured) return;
  reconciling=true;
  try { for (const meta of getAllSessions()) {
    if (meta.channel!=='phone' || meta.finalized || !meta.callSid || meta.transport==='exotel') continue;
    try {
      const remote=await fetchRemoteCall(meta.callSid);
      if (TERMINAL.has(remote.status)) await finalizePhoneCall(meta.id,{status:remote.status,duration:remote.duration ? Number(remote.duration) : undefined});
      else updateSessionMetadata(meta.id,{phoneStatus:remote.status});
    } catch { /* Keep the current state; a transient network failure is not a hangup. */ }
  } } finally { reconciling=false; }
}
const dialingNumbers=new Set();
export async function placePhoneCall(args){
  const number=normalizeNumber(args.phone||args.customerInfo?.phone);
  if(number&&(dialingNumbers.has(number)||getAllSessions().some(s=>s.channel==='phone'&&!s.finalized&&getSessionContext(s.id).customerPhone===number)))throw Object.assign(new Error('This customer already has an active call. Wait for it to finish.'),{status:409,code:'ACTIVE_CALL'});
  if(number)dialingNumbers.add(number);
  try{return await placePhoneCallInternal(args);}finally{dialingNumbers.delete(number);}
}
async function placePhoneCallInternal({ phone, customerInfo = {}, campaignId = null, contactId = null,callbackId=null,callbackReason='',callbackTimeZone=null }) {
  const transport = (await ariaTransport());
  if (transport === 'twilio' && !getTwilioStatus().ready) throw Object.assign(new Error('Phone calling needs valid Twilio credentials and a public HTTPS tunnel. Check System Status.'), { status: 503 });
  if (transport === 'exotel') { const st = (await exotelAriaStatus()); if (!st.ready) throw Object.assign(new Error(`ARIA over Exotel needs ${st.missing.join(', ')}.`), { status: 503 }); }
  const to = normalizeNumber(phone || customerInfo.phone);
  if (!to) throw Object.assign(new Error('Enter a valid phone number, e.g. +918148645121'), { status: 400 });
  if (await isDoNotCall(to)) { (await assertCallable(to, { path: campaignId ? 'aria_campaign' : callbackId ? 'aria_callback' : 'aria_phone' })); throw Object.assign(new Error('This number requested Do Not Call and is blocked.'), { status: 409 }); }
  if (transport === 'exotel') assertLiveCallAllowed(to); // public demo: only approved test numbers
  const sessionId = randomUUID();
  const context = { customerName: customerInfo.name || 'there', customerPhone: to, customerCompany: customerInfo.company || '', customerRole: customerInfo.role || '', leadId: customerInfo.leadId || null, campaignId, agentName: 'Aria', campaignName: customerInfo.campaignName || 'MY CONNECT', campaignObjective: customerInfo.campaignObjective || 'introduce MY CONNECT, understand how the customer handles calls across branches, and offer a demo from the team', recorded: transport === 'twilio' && String(process.env.ARIA_RECORD_CALLS || '').toLowerCase() !== 'false' };
  if(customerInfo.businessName)context.businessName=String(customerInfo.businessName).slice(0,120);
  if(customerInfo.productInfo)context.productInfo=String(customerInfo.productInfo).slice(0,3000);
  Object.assign(context,await getCampaignContext(campaignId));
  context.timezone=callbackTimeZone||context.timezone||customerInfo.timezone||'Asia/Kolkata';
  context.callbackReason=String(callbackReason).slice(0,180);
  context.callbackId=callbackId;
  // Customer memory: what this customer already told our team, so ARIA doesn't make them repeat it.
  context.customerBrief=await briefForAria({ leadId: context.leadId, phone: to });
  initSession(sessionId,context);
  const callLogId = await saveCallLog({ sessionId, campaignId, customerName: context.customerName, customerPhone: to, customerCompany: context.customerCompany, customerRole: context.customerRole, status: 'active', startTime: new Date().toISOString() });
  updateSessionMetadata(sessionId, { callLogId, contactId,callbackId, channel: 'phone', transport, phoneStatus: 'initiating', emptyTurns: 0 });
  try {
    if(callbackId){const row=await getCallback(callbackId);if(row)await saveCallback({...row,callbackSessionId:sessionId,updatedAt:new Date().toISOString()});}
    // Attach the session before dialing so fast callbacks cannot outrun the contact link.
    if (contactId) await updateContact(contactId, { sessionId, status: 'dialing' });
    const call = transport === 'exotel' ? await placeExotelAriaCall(to, sessionId) : await createOutboundCall(to, sessionId);
    const current = getSessionMetadata(sessionId);
    updateSessionMetadata(sessionId, { callSid: call.sid, ...(current.phoneStatus === 'initiating' ? { phoneStatus: call.status || 'queued' } : {}) });
    if (contactId) await updateContact(contactId, { callSid: call.sid });
    return { sessionId, callSid: call.sid, to, status: getSessionMetadata(sessionId).phoneStatus };
  } catch (err) {
    updateSessionMetadata(sessionId, { error: err.message });
    await finalizePhoneCall(sessionId, { status: 'failed', duration: 0 });
    throw err;
  }
}
export async function finalizePhoneCall(sessionId, { status = 'completed', duration } = {}) {
  if (!getSession(sessionId)) return;
  if (finalizing.has(sessionId)) return finalizing.get(sessionId);
  if (getSessionMetadata(sessionId).finalized) return;
  const work = (await (async () => {
    const meta = getSessionMetadata(sessionId);
    const dur = duration ?? (meta.answeredAt ? Math.max(0, Math.round((Date.now() - Date.parse(meta.answeredAt)) / 1000)) : 0);
    updateSessionMetadata(sessionId, { phoneStatus: status, finalizing: true, duration: dur, agentThinking: false });
    const history = getHistory(sessionId);
    const summary = history.some(m => m.role === 'user')
      ? await generateCallSummary(sessionId, history, getSessionContext(sessionId))
      : { summary: meta.error || `Call ended: ${status}. No customer speech recorded.`, outcome: status, customerInterest: 'None', nextAction: status === 'completed' ? 'Review call' : 'Review number and retry manually' };
    await updateCallLog(meta.callLogId, { status, duration: dur, summary: JSON.stringify(summary), transcript: JSON.stringify(history), endTime: new Date().toISOString(), intent: meta.intent, sentiment: meta.sentiment, conversationStage: meta.conversationStage, callbackRequested: Boolean(meta.callbackRequested) });
    if (meta.contactId) {
      await updateContact(meta.contactId, { status, duration: dur, intent: meta.intent, sentiment: meta.sentiment, error: meta.error || null, endTime: new Date().toISOString() });
      // Busy / no-answer go back in the queue while the campaign's attempt limit allows.
      if (!meta.error) await scheduleRetry(meta.contactId, getSessionContext(sessionId).campaignId, status).catch(() => null);
    }
    await completeCallback(meta.callbackId,{status:'completed',phoneStatus:status,duration:dur});
    // One CRM: the same call ledger, lead, timeline and follow-ups as human calls (exactly once per session).
    const ctx = getSessionContext(sessionId);
    (await recordAriaCallSafely({ sessionId, channel: 'phone', provider: meta.transport === 'exotel' ? 'exotel' : 'twilio', direction: meta.inbound ? 'inbound' : 'outbound', recordingUrl: meta.recordingUrl, status, durationSec: dur, startedAt: meta.startTime, answeredAt: meta.answeredAt, endedAt: new Date().toISOString(),
      customerPhone: ctx.customerPhone, customerName: ctx.customerName, customerCompany: ctx.customerCompany, leadId: ctx.leadId,
      campaignId: ctx.campaignId, campaignName: ctx.campaignName, intent: meta.intent, sentiment: meta.sentiment, summary, transcript: history,
      callbackDueAt: meta.callbackDueAt, callbackReason: ctx.callbackReason, parentCallId: meta.parentCallId || null, teamFollowUp: await teamFollowUpForSession(meta) }));
    if (meta.parentCallId) releaseAria(meta.parentCallId);
    updateSessionMetadata(sessionId, { finalized: true, finalizing: false, summary });
  })());
  finalizing.set(sessionId, work);
  try { await work; } finally { finalizing.delete(sessionId); }
}
export async function endPhoneCall(sessionId) {
  const meta = getSessionMetadata(sessionId);
  if (!meta.callSid) throw Object.assign(new Error('Call not found'), { status: 404 });
  if (meta.finalized) return;
  // Never claim a remote call ended when Twilio rejected hangup.
  if (meta.transport === 'exotel') { const { ariaExotelClient } = await import('../telephony/exotel/service.js'); await (await ariaExotelClient()).hangup(meta.callSid); }
  else await hangupCall(meta.callSid);
  await finalizePhoneCall(sessionId, { status: meta.answeredAt ? 'completed' : 'canceled' });
}
