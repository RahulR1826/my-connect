import {isAffirmative} from './confirmationService.js';
import {randomUUID} from 'node:crypto';
import {listRecords,putRecord} from '../config/database.js';
import {getSessionContext,getSessionMetadata,updateSessionMetadata,flushSession} from './memoryService.js';
import {normalizeNumber} from './twilioService.js';
import {isDoNotCall} from './contactService.js';
import {callbackTimezone,resolveCallbackTime,explicitCallbackTime,callbackLocalDateTime,callbackRelativeDate} from './callbackTimeService.js';
const KIND='callbacks',locks=new Map();
const error=(message,status=400)=>Object.assign(new Error(message),{status});
export async function withCallbackLock(id,fn){const old=locks.get(id)||Promise.resolve(),next=old.catch(()=>{}).then(fn);locks.set(id,next);try{return await next;}finally{if(locks.get(id)===next)locks.delete(id);}}
export async function listCallbacks(){return (await listRecords(KIND)).sort((a,b)=>a.dueAt.localeCompare(b.dueAt));}
export async function getCallback(id){return (await listRecords(KIND)).find(c=>c.id===id);}
export async function saveCallback(row){await putRecord(KIND,row.id,row);return row;}
export async function editCallback(id,action,data={}){return withCallbackLock(id,async()=>{
  const row=await getCallback(id);if(!row)throw error('Callback not found',404);
  if(!['scheduled','canceled','failed','missed','needs_review','blocked'].includes(row.status))throw error('This callback has already started. Use the phone call controls to end it.',409);
  if(action==='cancel')return saveCallback({...row,status:'canceled',updatedAt:new Date().toISOString()});
  if(action!=='reschedule')throw error('Invalid callback action');
  if(await isDoNotCall(row.phone))throw error('This number is on the Do Not Call list.',409);
  const timing=resolveCallbackTime(data.localDateTime,data.timeZone||row.timeZone);
  return saveCallback({...row,...timing,status:'scheduled',error:null,callbackSessionId:null,callSid:null,updatedAt:new Date().toISOString()});
});}
export async function cancelCallbacksForPhone(phone,campaignId){const number=normalizeNumber(phone);if(!number)return 0;let count=0;
  for(const row of await listCallbacks())if(row.phone===number&&row.status==='scheduled'&&(campaignId===undefined||row.campaignId===campaignId))await withCallbackLock(row.id,async()=>{const current=await getCallback(row.id);if(current?.status==='scheduled'){await saveCallback({...current,status:'canceled',updatedAt:new Date().toISOString()});count++;}});
  return count;
}
export async function completeCallback(id,changes){if(!id)return;await withCallbackLock(id,async()=>{const row=await getCallback(id);if(row)await saveCallback({...row,...changes,updatedAt:new Date().toISOString()});});}
export function callbackPromptContext(sessionId,ctx){const pending=getSessionMetadata(sessionId).pendingCallback;return {currentUtc:new Date().toISOString(),timeZone:callbackTimezone(ctx.timezone||'Asia/Kolkata'),pendingConfirmation:pending?{localDateTime:pending.localDateTime,timeZone:pending.timeZone,label:pending.label}:null};}
const base={intent:'Callback Requested',sentiment:'Neutral',conversationStage:'NEXT_STEP',objection:null,callbackRequested:true,shouldEndCall:false,confidence:1,knowledgeGap:null,responseMode:'callback'};
export async function handleCallbackTurn(sessionId,message,proposal=null,ctx=getSessionContext(sessionId),channel='web',history=[]){
  return withCallbackLock('session:'+sessionId,async()=>{
    const meta=getSessionMetadata(sessionId),pending=meta.pendingCallback;
    const cancel=/\b(?:cancel|remove|delete)\b.{0,30}\b(?:callback|call back|scheduled call)\b|\b(?:don['’]t|do not) call (?:me )?(?:back|tomorrow|then)\b/i.test(message);
    const hypothetical=/\b(?:what if|what happens|suppose|how do I|can I|could I)\b/i.test(message);
    if(!hypothetical&&(cancel||proposal?.action==='cancel')){const count=await cancelCallbacksForPhone(ctx.customerPhone,ctx.campaignId||null);updateSessionMetadata(sessionId,{pendingCallback:null});await flushSession(sessionId);return {...base,reply:count?'Your scheduled callback has been canceled.':'There is no scheduled callback for this number and campaign. I have cleared any unconfirmed time.',callbackRequested:false,callbackStatus:'canceled',nextAction:'Callback canceled'};}
    const yes=isAffirmative(message);
    if(pending&&yes){
      if(Date.parse(pending.dueAt)<=Date.now()+5000){updateSessionMetadata(sessionId,{pendingCallback:null});return {...base,reply:'That time has already passed. What future date and time would you prefer?',nextAction:'Ask for a new callback time'};}
      const phone=normalizeNumber(ctx.customerPhone);if(!phone)return {...base,reply:'I need a valid customer phone number before I can schedule the callback. Please add the number and start a new call.',nextAction:'Add a valid customer phone number'};
      if(await isDoNotCall(phone))return {...base,reply:'This number is blocked from further calls, so I cannot schedule a callback.',callbackRequested:false,nextAction:'Do Not Call restriction'};
      // A repeated confirmation updates the same record; it cannot create two callbacks.
      const row=await withCallbackLock('phone:'+phone,async()=>{
      let row=await getCallback(pending.id);
      if(!row){
        const existing=(await listCallbacks()).filter(c=>c.phone===phone&&c.campaignId===(ctx.campaignId||null)&&c.status==='scheduled');
        for(const old of existing)await editCallback(old.id,'cancel');
        row=await saveCallback({id:pending.id,...pending,phone,campaignId:ctx.campaignId||null,campaignName:ctx.campaignName||'General demo',sourceSessionId:sessionId,channel,status:'scheduled',attempts:0,customerInfo:{name:ctx.customerName||'there',company:ctx.customerCompany||'',role:ctx.customerRole||'',businessName:ctx.businessName||'',productInfo:ctx.productInfo||''},createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});
      }
      return row;
      });
      updateSessionMetadata(sessionId,{pendingCallback:null,scheduledCallbackId:row.id,callbackDueAt:row.dueAt,callbackRequested:true});await flushSession(sessionId);
      return {...base,reply:'Your callback is scheduled for '+(row.spokenLabel||row.label)+'. Thank you.',conversationStage:'CALLBACK_SCHEDULED',callbackStatus:'scheduled',callbackDueAt:row.dueAt,scheduledCallbackId:row.id,nextAction:'Automatic callback at '+row.label,shouldEndCall:!/[?？]/.test(message)};
    }
    if(pending&&/^(?:no|nope|not then|not that time)[.!\s]*$/i.test(message.trim())){updateSessionMetadata(sessionId,{pendingCallback:null});return {...base,reply:'What date and exact time would work better?',nextAction:'Choose a different callback time'};}
    if(!proposal||proposal.action!=='propose')return null;
    if(!normalizeNumber(ctx.customerPhone))return {...base,reply:'I can arrange an automatic callback once a valid customer phone number is added. Please add it and start a new call.',nextAction:'Add customer phone number'};
    const explicit=explicitCallbackTime(message,history);
    if(proposal.timeIsExplicit!==true||!proposal.localDateTime||!explicit.explicit)return {...base,reply:'Sure. What exact date and time should I call you back? Please include AM or PM, for example tomorrow at 11 AM.',nextAction:'Clarify callback time'};
    let timing;try{const zone=proposal.timeZone||ctx.timezone;const local=explicit.delayMs?callbackLocalDateTime(new Date(Date.now()+explicit.delayMs).toISOString(),zone):callbackRelativeDate(proposal.localDateTime,zone,message);timing=resolveCallbackTime(local,zone);}catch(e){return {...base,reply:e.message+' What time would work instead?',nextAction:'Clarify callback time'};}
    const draft={id:randomUUID(),...timing,reason:String(proposal.reason||'your earlier conversation').slice(0,180)};
    updateSessionMetadata(sessionId,{pendingCallback:draft});await flushSession(sessionId);
    return {...base,reply:'Just to confirm, should I call you back on '+(draft.spokenLabel||draft.label)+'?',pendingCallback:draft,nextAction:'Await customer confirmation of callback time'};
  });
}
