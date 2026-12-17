import {randomUUID} from 'node:crypto';
import {listRecords,putRecord} from '../config/database.js';
import {getSessionMetadata,updateSessionMetadata,flushSession} from './memoryService.js';
import {normalizeNumber} from './twilioService.js';
import {isAffirmative,stripAriaName} from './confirmationService.js';
import {isDoNotCall} from './contactService.js';
import {callbackLocalDateTime,callbackRelativeDate,explicitCallbackTime,resolveCallbackTime} from './callbackTimeService.js';
const KIND='team_followups';
const base={intent:'Callback Requested',sentiment:'Neutral',conversationStage:'NEXT_STEP',objection:null,callbackRequested:true,shouldEndCall:false,confidence:1,knowledgeGap:null,responseMode:'team_followup'};
export async function listTeamFollowUps(){return (await listRecords(KIND)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));}
async function save(row){await putRecord(KIND,row.id,row);return row;}
export async function updateTeamFollowUp(id,action){const row=(await listTeamFollowUps()).find(r=>r.id===id);if(!row)throw Object.assign(new Error('Team follow-up not found'),{status:404});if(!['contacted','cancel'].includes(action))throw Object.assign(new Error('Invalid follow-up action'),{status:400});return save({...row,status:action==='contacted'?'contacted':'canceled',updatedAt:new Date().toISOString()});}
export async function cancelTeamFollowUps(phone){const number=normalizeNumber(phone);for(const row of await listTeamFollowUps())if(row.phone===number&&row.status==='requested')await updateTeamFollowUp(row.id,'cancel');}
export async function offerTeamFollowUp(sessionId,ctx,{question,gapId=null,reason='Missing business information',outage=false}={}){
  const meta=getSessionMetadata(sessionId),count=outage?(meta.modelFailureCount||0)+1:0;
  const pending={id:randomUUID(),stage:'offer',question:String(question||'Customer question').slice(0,1000),gapId,reason};
  updateSessionMetadata(sessionId,{pendingTeamFollowUp:pending,modelFailureCount:count});await flushSession(sessionId);
  const reply=!outage?"I don't have confirmed details on that. Would you like me to note a callback request for someone from our team to help?":count===1?"I'm having trouble connecting to the information service. Would you like me to note a callback request for our team instead?":count===2?"We're still having trouble connecting. I can note a team follow-up request instead. Would you like that?":"We're having trouble connecting, so I can't continue reliably. Please contact the team directly. Thank you for your time.";
  return {...base,reply,conversationStage:outage?'DISCOVERY':'NEXT_STEP',intent:outage?'Unknown':'Needs More Information',responseMode:outage?'fallback':'llm',shouldEndCall:outage&&count>=3,nextAction:outage?'Offer human follow-up; model unavailable':'Await permission for human follow-up'};
}
export function teamFollowUpPrompt(sessionId){const p=getSessionMetadata(sessionId).pendingTeamFollowUp;return p?{stage:p.stage,question:p.question,preferredTime:p.timing?.label||null}:null;}
function localTimeProposal(message,ctx){
  const text=String(message).toLowerCase(),explicit=explicitCallbackTime(text);
  const zone=/new york|eastern time/.test(text)?'America/New_York':/\butc\b/.test(text)?'UTC':ctx.timezone||'Asia/Kolkata';
  if(explicit.delayMs)return {action:'propose',localDateTime:callbackLocalDateTime(new Date(Date.now()+explicit.delayMs).toISOString(),zone),timeZone:zone,timeIsExplicit:true};
  const match=text.match(/\b(\d{1,2})(?::([0-5]\d))?\s*(?:o['’]?clock\s*)?(a\.?\s*m\.?|p\.?\s*m\.?)\b/)||text.match(/\b(\d{1,2})(?::([0-5]\d))?\s*(?:o['’]?clock\s*)?(?:(?:in|on)\s+(?:the\s+)?)?(morning|afternoon|evening|night)\b/);
  const iso=text.match(/\b\d{4}-\d{2}-\d{2}\b/);
  if(!match||!explicit.explicit||(!iso&&!/\btoday|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday\b/.test(text)))return null;
  let hour=Number(match[1]);if(hour>12)return null;if(/p|afternoon|evening|night/.test(match[3]))hour=hour%12+12;else hour=hour%12;
  let local=(iso?.[0]||callbackLocalDateTime(new Date().toISOString(),zone).slice(0,10))+'T'+String(hour).padStart(2,'0')+':'+(match[2]||'00')+':00';
  local=callbackRelativeDate(local,zone,text);return {action:'propose',localDateTime:local,timeZone:zone,timeIsExplicit:true};
}
export async function handleTeamFollowUpTurn(sessionId,message,proposal,ctx,history=[]){
  const pending=getSessionMetadata(sessionId).pendingTeamFollowUp;if(!pending)return null;
  if(/^(?:no|no thanks|no thank you|not needed|cancel(?: (?:it|that|the callback|my callback))?)[.!\s]*$/i.test(message.trim())){if(pending.stage!=='offer')await updateTeamFollowUp(pending.id,'cancel');updateSessionMetadata(sessionId,{pendingTeamFollowUp:null});await flushSession(sessionId);return {...base,reply:'Understood. I have cleared the team callback request.',callbackRequested:false,nextAction:'Team callback declined'};}
  if(pending.stage==='offer'&&isAffirmative(message)){
    const phone=normalizeNumber(ctx.customerPhone);if(!phone)return {...base,reply:'I need a valid customer phone number to record a callback request. Please add it before starting a new call.',nextAction:'Add customer phone'};
    if(await isDoNotCall(phone))return {...base,reply:'This number is blocked from further calls, so I cannot request a callback.',callbackRequested:false,nextAction:'Do Not Call restriction'};
    await save({id:pending.id,campaignId:ctx.campaignId||null,campaignName:ctx.campaignName||'General demo',customerName:ctx.customerName||'Customer',phone,question:pending.question,gapId:pending.gapId,reason:pending.reason,status:'requested',sourceSessionId:sessionId,preferredTime:null,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});
    updateSessionMetadata(sessionId,{pendingTeamFollowUp:{...pending,stage:'time'}});await flushSession(sessionId);
    return {...base,reply:'What date and exact time would suit a call from our team? They will need to confirm availability.',nextAction:'Collect preferred time for team follow-up'};
  }
  if(pending.stage==='confirm'&&isAffirmative(message)){
    const row=(await listTeamFollowUps()).find(r=>r.id===pending.id);if(!row)throw new Error('Team request not found');
    await save({...row,preferredTime:pending.timing.label,dueAt:pending.timing.dueAt,timeZone:pending.timing.timeZone,updatedAt:new Date().toISOString()});updateSessionMetadata(sessionId,{pendingTeamFollowUp:null,teamFollowUpId:row.id});await flushSession(sessionId);
    return {...base,reply:'I have recorded your request for a team member to call on '+pending.timing.spokenLabel+'. Our team will need to confirm availability.',shouldEndCall:true,nextAction:'Team to confirm requested follow-up time',teamFollowUpId:row.id};
  }
  if(pending.stage==='time'&&/\b(?:anytime|any time|whenever|no preference)\b/i.test(message)){updateSessionMetadata(sessionId,{pendingTeamFollowUp:null,teamFollowUpId:pending.id});await flushSession(sessionId);return {...base,reply:'I have noted that any time is suitable. Our team will need to confirm the callback with you.',shouldEndCall:true,nextAction:'Team to contact customer; time flexible'};}
  if(['time','confirm'].includes(pending.stage)&&!proposal)proposal=localTimeProposal(message,ctx);
  // Waiting for a yes to a time already read back: anything that is not a clear new time repeats that question.
  // (Going back to "what time?" here is what made ARIA loop on a time the customer had already given.)
  const confirmAgain={...base,reply:'Just to confirm, should I note '+(pending.timing?.spokenLabel||'that time')+' for a team member to call you? Please say yes, or tell me a different time.',nextAction:'Confirm preferred human follow-up time'};
  // A real question in between ("how much is it?") still goes to the model; the time stays pending.
  const asksQuestion=/\?|\b(?:what|how|why|who|which|where|does|do you|can you|could you|is it|are you)\b/i.test(stripAriaName(message));
  if(pending.stage==='confirm'&&proposal?.action!=='propose')return asksQuestion?null:confirmAgain;
  if(!['time','confirm'].includes(pending.stage)||proposal?.action!=='propose')return null;
  const explicit=explicitCallbackTime(message,history);if(!explicit.explicit||proposal.timeIsExplicit!==true||!proposal.localDateTime)return pending.stage==='confirm'?confirmAgain:{...base,reply:'Sure. What exact date and time would you prefer for the team callback? Please include AM or PM, for example tomorrow at 11 AM.',nextAction:'Clarify human follow-up time'};
  let timing;try{const zone=proposal.timeZone||ctx.timezone;const local=explicit.delayMs?callbackLocalDateTime(new Date(Date.now()+explicit.delayMs).toISOString(),zone):callbackRelativeDate(proposal.localDateTime,zone,message);timing=resolveCallbackTime(local,zone);}catch(e){return {...base,reply:e.message+' What time would suit you instead?',nextAction:'Clarify team callback time'};}
  updateSessionMetadata(sessionId,{pendingTeamFollowUp:{...pending,stage:'confirm',timing}});await flushSession(sessionId);
  return {...base,reply:'Should I note '+timing.spokenLabel+' as your preferred time for a team member to call? Their availability still needs confirmation.',nextAction:'Confirm preferred human follow-up time'};
}
/** The team callback a session confirmed (time or "any time"), for the CRM write at the end of the call. */
export async function teamFollowUpForSession(meta={}){
  if(!meta.teamFollowUpId)return null;
  try{const row=(await listTeamFollowUps()).find(r=>r.id===meta.teamFollowUpId);return row?{dueAt:row.dueAt||null,preferredTime:row.preferredTime||null,question:row.question||''}:null;}catch{return null;}
}
