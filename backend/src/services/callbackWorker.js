import {listCallbacks,getCallback,saveCallback,withCallbackLock} from './callbackService.js';
import {getTwilioStatus} from './twilioService.js';
import {isDoNotCall} from './contactService.js';
import {getAllSessions,getSessionContext,getSessionMetadata} from './memoryService.js';
import {placePhoneCall, ariaPhoneReady } from './phoneCallService.js';
import {logger} from '../utils/logger.js';
let processing=false,timer;
export async function recoverCallbacks(){for(const row of await listCallbacks())if(row.status==='dialing'){
  const meta=row.callbackSessionId?getSessionMetadata(row.callbackSessionId):{};
  await saveCallback({...row,status:meta.finalized?'completed':meta.callSid?'dialed':'needs_review',callSid:meta.callSid||null,error:meta.callSid?null:'Backend restarted during dialing. Review Twilio before retrying.',updatedAt:new Date().toISOString()});
}}
export async function processCallbacks({now=Date.now()}={}){
  if(processing)return;processing=true;
  try{for(const item of await listCallbacks()){
    if(item.status!=='scheduled'||Date.parse(item.dueAt)>now)continue;
    let claimed=null;
    await withCallbackLock(item.id,async()=>{
      const row=await getCallback(item.id);if(row?.status!=='scheduled'||Date.parse(row.dueAt)>now)return;
      if(await isDoNotCall(row.phone)){await saveCallback({...row,status:'blocked',error:'Do Not Call',updatedAt:new Date().toISOString()});return;}
      // Never surprise a customer with an hours-old callback after downtime.
      if(now-Date.parse(row.dueAt)>15*60000){await saveCallback({...row,status:'missed',error:'More than 15 minutes overdue. Choose a new time.',updatedAt:new Date().toISOString()});return;}
      if(!(await ariaPhoneReady()))return;
      const active=getAllSessions().some(s=>s.channel==='phone'&&!s.finalized&&getSessionContext(s.id).customerPhone===row.phone);if(active)return;
      // Claim durably before calling; uncertain outcomes must never be automatically redialed.
      await saveCallback({...row,status:'dialing',attempts:row.attempts+1,lastAttemptAt:new Date(now).toISOString(),updatedAt:new Date().toISOString()});
      claimed=row;
    });
    if(!claimed)continue;
    const row=claimed;
      try{const call=await placePhoneCall({phone:row.phone,customerInfo:row.customerInfo,campaignId:row.campaignId,callbackId:row.id,callbackReason:row.reason,callbackTimeZone:row.timeZone});
        const current=await getCallback(row.id);if(current.status==='dialing')await saveCallback({...current,status:'dialed',callbackSessionId:call.sessionId,callSid:call.callSid,error:null,updatedAt:new Date().toISOString()});
      }catch(err){const current=await getCallback(row.id);await saveCallback({...current,status:err.code==='ACTIVE_CALL'?'scheduled':'failed',error:err.message,updatedAt:new Date().toISOString()});}
  }}catch(err){logger.error('Callback worker: '+err.message);}finally{processing=false;}
}
export function startCallbackWorker(){if(timer)return;timer=setInterval(()=>processCallbacks(),1500);timer.unref();}
export function stopCallbackWorker(){clearInterval(timer);timer=null;}
