import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import axios from 'axios';
import { useTestDatabase } from './helpers/testDb.js';

// No .env, real credentials, production database, provider spending or phone calls.
const TEST_DB = useTestDatabase('api');
process.env.FIREBASE_ENABLED='false';
// These legacy campaign tests run at any hour; the 9 am to 9 pm default window has its own tests (campaign-crm).
process.env.ARIA_CALLING_START='00:00';process.env.ARIA_CALLING_END='23:59';process.env.LLM_API_KEY='';process.env.ELEVEN_API_KEY='';
process.env.TWILIO_ACCOUNT_SID='';process.env.TWILIO_AUTH_TOKEN='';process.env.TWILIO_PHONE_NUMBER='';process.env.ARI_URL='';
const {bootstrap}=await import('../src/app.js');
const {config}=await import('../src/config/env.js');
const db=await import('../src/config/database.js');
const memory=await import('../src/services/memoryService.js');
const {processCampaigns}=await import('../src/services/campaignService.js');
const {parseContacts}=await import('../src/services/csvService.js');
const {setPublicUrl}=await import('../src/services/twilioService.js');
const {reconcilePhoneCalls}=await import('../src/services/phoneCallService.js');
const app=await bootstrap(), server=app.listen(0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
const base=`http://127.0.0.1:${server.address().port}/api`;
let passed=0,failed=0,phoneCounter=0,remoteError=false,hangupError=false;
const remoteCalls=new Map(),llmRequests=[];
let llmHandler=null;
axios.defaults.adapter=async request=>{
  if(request.url.includes('api.twilio.com')){
    if(remoteError)throw Object.assign(new Error('Trial recipient is not verified'),{response:{status:400,data:{message:'Trial recipient is not verified',code:21219}}});
    if(request.method==='post'&&request.url.endsWith('/Calls.json')){
      const sid=`CA${String(++phoneCounter).padStart(32,'0')}`;remoteCalls.set(sid,{sid,status:'queued'});return {data:remoteCalls.get(sid),status:201,headers:{},config:request};
    }
    const sid=request.url.split('/').at(-1).replace('.json','');
    if(request.method==='post'){
      if(hangupError)throw new Error('Hangup network failure');
      remoteCalls.set(sid,{sid,status:'completed',duration:'9'});
    }
    return {data:remoteCalls.get(sid),status:200,headers:{},config:request};
  }
  if(request.url.includes('/chat/completions')){
    const body=JSON.parse(request.data);llmRequests.push(body);if(llmHandler)return llmHandler(body,request);
    return {data:{choices:[{message:{content:JSON.stringify({reply:'What time works for a quick demo?',intent:'Meeting Requested',sentiment:'Positive',conversationStage:'NEXT_STEP',callbackRequested:'false',shouldEndCall:'false',confidence:0.9})}}]},status:200,headers:{},config:request};
  }
  throw new Error(`Unexpected network request in isolated tests: ${request.url}`);
};
let cookie='';
async function request(route,body,expected=200){const r=await fetch(base+route,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const data=await r.json();assert.equal(r.status,expected,JSON.stringify(data));return data;}
async function webhook(route,body,expected=200){const url=`${config.publicUrl}/api/twilio${route}`;const data=url+Object.keys(body).sort().map(k=>k+body[k]).join('');const signature=createHmac('sha1',config.twilio.authToken).update(data).digest('base64');const r=await fetch(base+'/twilio'+route,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','X-Twilio-Signature':signature},body:new URLSearchParams(body)});const text=await r.text();assert.equal(r.status,expected,text);return text;}
async function test(name,fn){try{await fn();passed++;console.log(`PASS ${name}`);}catch(e){failed++;console.error(`FAIL ${name}: ${e.stack}`);}}
let session,campaign,first,second;
try{
  await test('Workspace API rejects unauthenticated requests',()=>request('/campaign',undefined,401));
  await test('Super Admin sign-in creates a persistent session without exposing password hashes',async()=>{const r=await request('/auth/login',{email:'superadmin@myconnect.demo',password:'Demo@1234'});assert.equal(r.user.role,'super_admin');assert.equal(r.user.passwordHash,undefined);assert.ok(cookie);assert.equal((await request('/auth/me')).user.name,'Arvind Kumar');});
  await test('Wrong passwords fail',async()=>{const saved=cookie;await request('/auth/login',{email:'superadmin@myconnect.demo',password:'wrong-password'},401);cookie=saved;});
  await test('Health reports the MySQL database and unconfigured services',async()=>{const h=await request('/health');assert.equal(h.status,'ok');assert.equal(h.services.database.mode,'mysql');assert.equal(h.services.llm.configured,false);});
  await test('Unconfigured phone dialing is rejected',async()=>{await request('/twilio/call',{phone:'8148645121'},503);assert.equal((await request('/twilio/status')).ready,false);});
  await test('Unconfigured Asterisk fails cleanly',()=>request('/telephony/dial',{endpoint:'PJSIP/1001'},503));
  await test('Start browser session with personalized greeting',async()=>{session=await request('/call/start',{customerInfo:{name:'Rahul',company:'Demo Labs'}});assert.match(session.greeting,/Aria/i);assert.equal(session.audio,null);});
  const scenarios=[
    ["I'm busy in a meeting, call back",'Callback Requested'],['I am not interested','Not Interested'],['This is too expensive','Needs More Information'],['Are you a bot?','Needs More Information'],['We already have a vendor','Needs More Information'],['Send details on WhatsApp','Needs More Information'],['Yes, interested','Interested'],['Book a demo tomorrow','Meeting Requested'],['zzx .. mmm ..','Unknown'],["Don't call me",'Do Not Call']
  ];
  for(const [message,intent]of scenarios)await test(`Unavailable model: ${message}`,async()=>{const result=await request('/call',{sessionId:session.sessionId,message});assert.equal(result.intent,intent==='Do Not Call'?intent:'Unknown');assert.ok(result.reply.length>5);if(intent!=='Do Not Call'){assert.equal(result.responseMode,'fallback');assert.match(result.reply,/trouble connecting/);}if(intent==='Do Not Call')assert.equal(result.shouldEndCall,true);});
  await test('Full transcript is kept beyond the prompt window',async()=>{const h=await request(`/call/history/${session.sessionId}`);assert.equal(h.history.length,21);});
  await test('Unknown sessions are rejected',()=>request('/call',{sessionId:'missing',message:'hello'},404));
  await test('Browser summary is saved and idempotent',async()=>{const a=await request('/call/summary',{sessionId:session.sessionId}),b=await request('/call/summary',{sessionId:session.sessionId});assert.deepEqual(a,b);assert.ok(a.transcript.length>20);});
  await test('Quoted CSV, BOM, duplicate numbers and invalid rows',async()=>{const parsed=parseContacts('\uFEFFname,phone,company\r\n"Rahul, R",8148645121,"A ""Great"" Co"\r\nCopy,+918148645121,Other\r\nBad,nope,Other');assert.equal(parsed.contacts.length,1);assert.equal(parsed.contacts[0].company,'A "Great" Co');assert.equal(parsed.errors.length,2);});
  await test('Campaign creation saves CSV contacts durably',async()=>{campaign=await request('/campaign',{name:'Test outreach',objective:'Book a demo',dailyLimit:2,csv:'name,phone,company\nAlice,8148645121,Demo\nBob,9876543210,Demo'},201);assert.equal(campaign.imported,2);const d=await request(`/campaign/${campaign.id}`);assert.equal(d.status,'draft');assert.equal(d.contacts.length,2);assert.equal(d.contacts[0].phone,'+918148645121');});
  await test('Repeated CSV import does not duplicate contacts',async()=>{const r=await request(`/campaign/${campaign.id}/contacts`,{csv:'name,phone\nAlice,8148645121'});assert.equal(r.imported,0);});
  await test('Missing phone header is reported',()=>request(`/campaign/${campaign.id}/contacts`,{csv:'name,email\nA,a@example.com'},400));
  await test('Campaign start requires Twilio readiness',()=>request(`/campaign/${campaign.id}/start`,{},503));
  config.twilio.accountSid='AC'+ '1'.repeat(32);config.twilio.authToken='test-token';config.twilio.fromNumber='+15555550100';config.publicUrl='https://voiceiq.example.test';setPublicUrl(config.publicUrl);
  await test('Ready badge reflects configuration and public URL',async()=>{assert.equal((await request('/twilio/status')).ready,true);});
  await test('Worker dials exactly one contact, even under concurrent ticks',async()=>{await request(`/campaign/${campaign.id}/start`,{});await Promise.all([processCampaigns(),processCampaigns()]);const d=await request(`/campaign/${campaign.id}`);first=d.contacts.find(c=>c.sessionId);assert.ok(first);assert.equal(phoneCounter,1);assert.equal(d.contacts.filter(c=>c.status==='pending').length,1);await processCampaigns();assert.equal(phoneCounter,1);});
  await test('Unsigned webhooks are rejected',()=>request(`/twilio/status?sid=${first.sessionId}`,{CallStatus:'completed'},403));
  await test('Signed answer webhook greets and listens',async()=>{const xml=await webhook(`/voice?sid=${first.sessionId}`,{CallSid:first.callSid});assert.match(xml,/<Gather/);assert.match(xml,/<Say/);});
  await test('Signed speech webhook updates transcript and intelligence',async()=>{const xml=await webhook(`/gather?sid=${first.sessionId}`,{SpeechResult:'Can you call back later?',CallSid:first.callSid});assert.match(xml,/trouble connecting/i);const s=await request(`/twilio/session/${first.sessionId}`);assert.equal(s.history.length,3);assert.equal(s.metadata.intent,'Unknown');});
  await test('Out of order ringing does not regress answered state',async()=>{await webhook(`/status?sid=${first.sessionId}`,{CallStatus:'ringing'},204);assert.equal((await request(`/twilio/session/${first.sessionId}`)).metadata.phoneStatus,'in-progress');});
  await test('Pause prevents new calls after current call completes',async()=>{await request(`/campaign/${campaign.id}/pause`,{});await webhook(`/status?sid=${first.sessionId}`,{CallStatus:'completed',CallDuration:'12'},204);await processCampaigns();assert.equal(phoneCounter,1);const s=await request(`/twilio/session/${first.sessionId}`);assert.equal(s.metadata.duration,12);assert.ok(s.metadata.summary);});
  await test('Duplicate completion webhook is idempotent',async()=>{const before=await db.getCallLogs({sessionId:first.sessionId});await webhook(`/status?sid=${first.sessionId}`,{CallStatus:'completed',CallDuration:'99'},204);const after=await db.getCallLogs({sessionId:first.sessionId});assert.deepEqual(after,before);});
  await test('Resume calls the next contact and Stop hangs up',async()=>{await request(`/campaign/${campaign.id}/start`,{});await processCampaigns();const d=await request(`/campaign/${campaign.id}`);second=d.contacts.find(c=>c.id!==first.id);assert.equal(phoneCounter,2);await request(`/campaign/${campaign.id}/stop`,{});assert.equal((await request(`/twilio/session/${second.sessionId}`)).metadata.phoneStatus,'canceled');});
  await test('Provider rejection creates failed outcome and pauses campaign',async()=>{const c=await request('/campaign',{name:'Trial failure',csv:'name,phone\nTest,9999999999'},201);await request(`/campaign/${c.id}/start`,{});remoteError=true;await processCampaigns();remoteError=false;const d=await request(`/campaign/${c.id}`);assert.equal(d.status,'paused');assert.equal(d.contacts[0].status,'failed');assert.match(d.contacts[0].error,/verified/);});
  await test('Daily limit defers the next contact',async()=>{const c=await request('/campaign',{name:'Daily cap',dailyLimit:1,csv:'name,phone\nA,8888888888\nB,7777777777'},201);await request(`/campaign/${c.id}/start`,{});await processCampaigns();const d=await request(`/campaign/${c.id}`),contact=d.contacts.find(c=>c.sessionId);await webhook(`/status?sid=${contact.sessionId}`,{CallStatus:'busy'},204);const count=phoneCounter;await processCampaigns();assert.equal(phoneCounter,count);await request(`/campaign/${c.id}/pause`,{});});
  await test('Future schedule does not dial early',async()=>{const c=await request('/campaign',{name:'Future',startDate:'2099-01-01',csv:'name,phone\nFuture,6666666666'},201);await request(`/campaign/${c.id}/start`,{});const count=phoneCounter;await processCampaigns();assert.equal(phoneCounter,count);await request(`/campaign/${c.id}/pause`,{});});
  await test('Hangup failure leaves remote call active and visible',async()=>{const c=await request('/twilio/call',{phone:'5555555555'});hangupError=true;await request('/twilio/hangup',{sessionId:c.sessionId},500);hangupError=false;assert.equal((await request(`/twilio/session/${c.sessionId}`)).metadata.finalized,undefined);await request('/twilio/hangup',{sessionId:c.sessionId});});
  await test('Remote status reconciliation recovers missing callback',async()=>{const c=await request('/twilio/call',{phone:'4444444444'});remoteCalls.set(c.callSid,{sid:c.callSid,status:'no-answer',duration:'0'});await reconcilePhoneCalls();assert.equal((await request(`/twilio/session/${c.sessionId}`)).metadata.phoneStatus,'no-answer');});
  await test('Do Not Call persists and blocks subsequent dialing',async()=>{const c=await request('/twilio/call',{phone:'3333333333'});await webhook(`/gather?sid=${c.sessionId}`,{SpeechResult:"Don't call me"});await webhook(`/status?sid=${c.sessionId}`,{CallStatus:'completed'},204);await request('/twilio/call',{phone:'3333333333'},409);});
  await test('LLM gets current message once and string false does not end call',async()=>{config.llm.apiKey='test-key';const r=await request('/call',{sessionId:session.sessionId,message:'Can we schedule a demo on Monday?'});assert.equal(r.shouldEndCall,false);assert.equal(r.callbackRequested,false);assert.equal(llmRequests.at(-1).messages.filter(m=>m.content==='Can we schedule a demo on Monday?').length,1);config.llm.apiKey='';});
  await test('Feedback is persisted and input is validated',async()=>{await request('/feedback',{name:'Judge',text:'Clear demo',stars:5},201);const reviews=await request('/feedback');assert.equal(reviews.length,1);assert.equal(reviews[0].name,'Judge');await request('/feedback',{name:'Bad',text:'No rating',stars:0},400);});
  await test('Hydration restores full transcript after memory loss',async()=>{const before=memory.getHistory(first.sessionId);await memory.flushSession(first.sessionId);memory.clearSession(first.sessionId);await memory.restoreSessions();assert.deepEqual(memory.getHistory(first.sessionId),before);});
  await test('Analytics and CSV source include failed and phone outcomes',async()=>{const a=await request('/analytics');assert.ok(a.completedCalls>=2);assert.ok(a.failedCalls>=2);assert.ok(a.conversionRate>=0&&a.conversionRate<=100);assert.ok((await request('/analytics/calls')).some(c=>c.customerPhone==='+918148645121'));});
  await test('Consolidated campaign business fields survive database storage',async()=>{const c=await request('/campaign',{name:'Custom business',businessName:'Orbit Music',product:'Music lessons',offer:'Free introductory lesson',adminName:'Rahul',objective:'Understand interest in lessons'},201);const d=await request(`/campaign/${c.id}`);assert.equal(d.businessName,'Orbit Music');assert.equal(d.product,'Music lessons');assert.equal(d.offer,'Free introductory lesson');const {generateOpeningGreeting}=await import('../src/services/conversationService.js');assert.match(await generateOpeningGreeting({businessName:d.businessName,customerName:'Alex'}),/Orbit Music/);});
  await test('Logout revokes the session and login restores access',async()=>{const oldCookie=cookie;await request('/auth/logout',{});await request('/campaign',undefined,401);cookie=oldCookie;await request('/campaign',undefined,401);await request('/auth/login',{email:'superadmin@myconnect.demo',password:'Demo@1234'});assert.equal((await request('/auth/me')).user.name,'Arvind Kumar');});
  await test('Unavailable model never invents custom business pricing',async()=>{const {processCustomerMessage}=await import('../src/services/conversationService.js');const result=await processCustomerMessage('custom-test','What is your price?',[],{businessName:'Orbit Music',productInfo:'Music lessons'});assert.equal(result.intent,'Unknown');assert.doesNotMatch(result.reply,/NexusCall|ninety-nine|fourteen-day/i);});

  const {processCustomerMessage}=await import('../src/services/conversationService.js');
  const {getCampaignContext}=await import('../src/services/campaignProfileService.js');
  const {selectKnowledge}=await import('../src/services/knowledgeService.js');
  const answer=(reply,extras={})=>JSON.stringify({reply,intent:'Needs More Information',sentiment:'Neutral',conversationStage:'PRODUCT_EXPLANATION',objection:null,nextAction:'Answer customer question',callbackRequested:false,shouldEndCall:false,confidence:0.9,...extras});
  const mockResponse=content=>({data:{choices:[{message:{content}}]},status:200});
  async function withModel(fn){config.llm.apiKey='test-key';try{await fn();}finally{config.llm.apiKey='';llmHandler=null;}}
  let knowledgeCampaign;
  await test('Campaign knowledge persists and is snapshotted into browser and phone sessions',async()=>{
    knowledgeCampaign=await request('/campaign',{name:'Solar answers',businessName:'Sunbridge',product:'Rooftop solar',offer:'Site assessment',knowledgeBase:'Warranty: 12 years on panels. Installation: Chennai only. No batteries included.',qualificationCriteria:'Ask roof area and electricity bill',objective:'Understand rooftop needs'},201);
    const ctx=await getCampaignContext(knowledgeCampaign.id);assert.match(ctx.knowledgeBase,/12 years/);assert.match(ctx.qualificationCriteria,/roof area/);
    const browser=await request('/call/start',{campaignId:knowledgeCampaign.id});assert.equal(browser.customerInfo.businessName,'Sunbridge');assert.match(browser.customerInfo.knowledgeBase,/No batteries/);
    const phone=await request('/twilio/call',{phone:'2222222222',campaignId:knowledgeCampaign.id});assert.match(memory.getSessionContext(phone.sessionId).knowledgeBase,/Chennai/);await request('/twilio/hangup',{sessionId:phone.sessionId});
    await request('/call/start',{campaignId:'missing-campaign'},404);
    await request('/twilio/call',{phone:'2222222222',campaignId:'missing-campaign'},404);
  });
  await test('Business knowledge can be edited and existing session facts stay stable',async()=>{
    const existing=await request('/call/start',{campaignId:knowledgeCampaign.id});
    const r=await fetch(base+'/campaign/'+knowledgeCampaign.id,{method:'PUT',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({knowledgeBase:'Warranty: 15 years. Installation: Chennai only.'})});assert.equal(r.status,200);
    assert.match((await getCampaignContext(knowledgeCampaign.id)).knowledgeBase,/15 years/);assert.match(memory.getSessionContext(existing.sessionId).knowledgeBase,/12 years/);
  });
  await test('Normal turns always reach the model with business facts and exact current message',()=>withModel(async()=>{
    const ctx=await getCampaignContext(knowledgeCampaign.id);
    for(const message of ['Too expensive','Are you a bot?','Already have solar','Does it work in a blackout?']){
      llmHandler=body=>{assert.match(body.messages[0].content,/Sunbridge/);assert.match(body.messages[0].content,/15 years/);assert.equal(body.messages.filter(m=>m.content===message).length,1);return mockResponse(answer('A tailored answer to '+message));};
      const result=await processCustomerMessage('knowledge',message,[],ctx);assert.equal(result.responseMode,'llm');assert.equal(result.reply,'A tailored answer to '+message);
    }
  }));
  await test('Signed Twilio speech uses saved campaign facts for an LLM answer',()=>withModel(async()=>{
    const c=await request('/twilio/call',{phone:'2211221122',campaignId:knowledgeCampaign.id});
    llmHandler=body=>{assert.match(body.messages[0].content,/Sunbridge/);assert.match(body.messages[0].content,/15 years/);return mockResponse(answer('The panels have a fifteen-year warranty.'));};
    const xml=await webhook('/gather?sid='+c.sessionId,{SpeechResult:'What warranty covers the panels?',CallSid:c.callSid});assert.match(xml,/fifteen-year warranty/);assert.equal(memory.getSessionMetadata(c.sessionId).responseMode,'llm');await request('/twilio/hangup',{sessionId:c.sessionId});
  }));
  await test('A new question after a callback request is answered rather than auto-closed',()=>withModel(async()=>{
    llmHandler=()=>mockResponse(answer('The panels have a fifteen-year warranty.'));
    const r=await processCustomerMessage('callback','Okay, but what about warranty?',[{role:'user',content:'Call back tomorrow'},{role:'assistant',content:'What time works?'}],{callbackRequested:true});assert.equal(r.shouldEndCall,false);assert.match(r.reply,/warranty/);assert.equal(r.responseMode,'llm');
  }));
  await test('Earlier customer requirements remain available beyond the recent window',()=>withModel(async()=>{
    const history=[{role:'user',content:'My roof is 900 square feet and my budget is 200000 rupees.'},...Array.from({length:20},(_,i)=>({role:i%2?'assistant':'user',content:'Recent turn '+i}))];
    llmHandler=body=>{assert.match(body.messages[0].content,/900 square feet/);assert.ok(body.messages.length<=18);return mockResponse(answer('You mentioned a nine-hundred-square-foot roof.'));};await processCustomerMessage('recall','What roof size did I mention?',history);
  }));
  await test('Provider-rejected valid JSON is recovered and metadata aliases normalize',()=>withModel(async()=>{
    llmHandler=()=>{throw Object.assign(new Error('schema mismatch'),{response:{status:400,data:{error:{failed_generation:answer('Installation is available only in Chennai.',{intent:'needs_more_information',sentiment:'neutral',conversationStage:'product explanation'})}}}});};
    const r=await processCustomerMessage('recover','Can you install in Pune?');assert.equal(r.responseMode,'llm');assert.equal(r.llmRecovered,true);assert.equal(r.intent,'Needs More Information');
  }));
  await test('Invalid primary output is never spoken and alternate model answers',()=>withModel(async()=>{
    let attempts=0;llmHandler=()=>mockResponse(++attempts===1?'{broken secret thinking':answer('I do not have confirmed battery pricing.'));
    const r=await processCustomerMessage('repair','What does a battery cost?');assert.equal(attempts,2);assert.equal(r.responseMode,'llm');assert.equal(r.llmRecovered,true);assert.doesNotMatch(r.reply,/broken|secret/);
  }));
  await test('Rate-limited primary uses an alternate model within the turn',()=>withModel(async()=>{
    let attempts=0;llmHandler=()=>{if(++attempts===1)throw Object.assign(new Error('rate limit'),{response:{status:429}});return mockResponse(answer('Batteries are not included.'));};const r=await processCustomerMessage('limit','Are batteries included?');assert.equal(attempts,2);assert.equal(r.responseMode,'llm');assert.equal(r.llmRecovered,true);
  }));
  await test('Unsupported action promises and premature closure trigger a model rewrite',()=>withModel(async()=>{
    let attempts=0;llmHandler=()=>mockResponse(++attempts===1?answer("I'll arrange a callback tomorrow.",{shouldEndCall:true}):answer('Your callback request needs confirmation from our team.'));
    const r=await processCustomerMessage('actions','Can you call tomorrow?');assert.equal(attempts,2);assert.equal(r.responseMode,'llm');assert.equal(r.shouldEndCall,false);assert.match(r.reply,/confirmation/);
  }));
  await test('Authentication failures do not retry or invent a product answer',()=>withModel(async()=>{
    let attempts=0;llmHandler=()=>{attempts++;throw Object.assign(new Error('auth'),{response:{status:401}});};const r=await processCustomerMessage('auth','What does it cost?');assert.equal(attempts,1);assert.equal(r.responseMode,'fallback');assert.match(r.reply,/trouble connecting/);assert.equal(r.confidence,0);
  }));
  await test('Malformed answers from all models produce an honest connection response',()=>withModel(async()=>{
    llmHandler=()=>mockResponse('{"reply":');const r=await processCustomerMessage('bad-json','What is the warranty?');assert.equal(r.responseMode,'fallback');assert.doesNotMatch(r.reply,/reply|warranty/i);
  }));
  await test('Long knowledge notes retrieve relevant policy within bounded context',async()=>{
    const text=Array.from({length:25},(_,i)=>'General feature '+i+': '+('standard information '.repeat(25))).join('\n')+'\nRefund policy: Cancellation within seven days has no fee.';
    const selected=selectKnowledge(text,'What is the refund policy?');assert.match(selected,/Cancellation within seven days/);assert.ok(selected.length<=6600);
  });

  await test('An answer to a question does not terminate the live conversation',()=>withModel(async()=>{
    llmHandler=()=>mockResponse(answer('We only install in Chennai.',{shouldEndCall:true,conversationStage:'CALL_COMPLETED'}));const r=await processCustomerMessage('keep-listening','Can you install in Pune?');assert.equal(r.shouldEndCall,false);assert.equal(r.conversationStage,'DISCOVERY');
  }));
  await test('Unsupported action promises trigger model recovery instead of being spoken',()=>withModel(async()=>{
    let attempts=0;llmHandler=()=>mockResponse(answer(++attempts===1?"I'll arrange a callback tomorrow.":'I can note your callback request for the team to confirm.'));const r=await processCustomerMessage('action','Call back tomorrow please');assert.equal(attempts,2);assert.equal(r.responseMode,'llm');assert.match(r.reply,/request.*confirm/);
  }));
  await test('Hypothetical opt-out questions reach the model rather than ending a call',()=>withModel(async()=>{
    llmHandler=()=>mockResponse(answer('If you ask us not to call, your number is blocked from future campaigns.'));
    const r=await processCustomerMessage('policy-question','What happens if I say do not call?');assert.equal(r.responseMode,'llm');assert.equal(r.shouldEndCall,false);
  }));


  let inboxCampaign,inboxSession,inboxGap;
  await test('Knowledge inbox requires owner authentication',async()=>{const prior=cookie;try{cookie='';await request('/knowledge-gaps/any',undefined,401);}finally{cookie=prior;}});
  await test('Unknown campaign inbox is rejected',()=>request('/knowledge-gaps/no-such-campaign',undefined,404));
  await test('Missing fact in browser call is captured without becoming trusted knowledge',()=>withModel(async()=>{
    inboxCampaign=await request('/campaign',{name:'Knowledge inbox QA',businessName:'Orbit Music',product:'Piano lessons',knowledgeBase:'Monthly fee is INR 2400. Refund policy is not supplied.'},201);
    inboxSession=await request('/call/start',{campaignId:inboxCampaign.id});
    llmHandler=()=>mockResponse(answer('I do not have a confirmed refund policy. I can note your question for the team.',{knowledgeGap:'What is the refund policy?'}));
    const r=await request('/call',{sessionId:inboxSession.sessionId,message:'What is the refund policy?'});assert.equal(r.responseMode,'llm');
    const gaps=await request('/knowledge-gaps/'+inboxCampaign.id);assert.equal(gaps.length,1);inboxGap=gaps[0];assert.equal(inboxGap.status,'pending');assert.equal(inboxGap.answer,'');assert.equal((await getCampaignContext(inboxCampaign.id)).approvedKnowledge,'');
  }));
  await test('Repeated missing questions share one inbox item',()=>withModel(async()=>{
    llmHandler=()=>mockResponse(answer('I do not have confirmed details.',{knowledgeGap:'What is the refund policy!'}));await request('/call',{sessionId:inboxSession.sessionId,message:'Please explain your refund policy.'});const gaps=await request('/knowledge-gaps/'+inboxCampaign.id);assert.equal(gaps.length,1);assert.equal(gaps[0].occurrences,2);
  }));
  await test('Empty and overlong approvals are rejected and do not change status',async()=>{
    await request('/knowledge-gaps/'+inboxCampaign.id+'/'+inboxGap.id+'/approve',{answer:'  '},400);await request('/knowledge-gaps/'+inboxCampaign.id+'/'+inboxGap.id+'/approve',{answer:'a'.repeat(2001)},400);assert.equal((await request('/knowledge-gaps/'+inboxCampaign.id))[0].status,'pending');
  });
  await test('Approving an answer supplies it only to future calls for that campaign',()=>withModel(async()=>{
    const approved=await request('/knowledge-gaps/'+inboxCampaign.id+'/'+inboxGap.id+'/approve',{answer:'A full refund is available within seven days before the first lesson.'});assert.equal(approved.status,'approved');
    assert.equal(memory.getSessionContext(inboxSession.sessionId).approvedKnowledge,'');
    const next=await request('/call/start',{campaignId:inboxCampaign.id});assert.match(memory.getSessionContext(next.sessionId).approvedKnowledge,/seven days/);
    llmHandler=body=>{assert.match(body.messages[0].content,/owner-approved answers|approvedAnswers/);assert.match(body.messages[0].content,/full refund.*seven days/);return mockResponse(answer('A full refund is available within seven days before the first lesson.',{knowledgeGap:null}));};
    const r=await request('/call',{sessionId:next.sessionId,message:'What is the refund policy?'});assert.equal(r.responseMode,'llm');assert.match(r.reply,/seven days/);assert.equal((await request('/knowledge-gaps/'+inboxCampaign.id)).length,1);
    assert.doesNotMatch((await getCampaignContext(knowledgeCampaign.id)).approvedKnowledge,/seven days/);
  }));
  await test('Review cannot approve an item from a different campaign',()=>request('/knowledge-gaps/'+knowledgeCampaign.id+'/'+inboxGap.id+'/approve',{answer:'Wrong business facts'},404));
  await test('Approved answers can be corrected and removed from future context by reopening',async()=>{
    await request('/knowledge-gaps/'+inboxCampaign.id+'/'+inboxGap.id+'/approve',{answer:'A full refund is available before the first lesson starts.'});assert.doesNotMatch((await getCampaignContext(inboxCampaign.id)).approvedKnowledge,/seven days/);
    await request('/knowledge-gaps/'+inboxCampaign.id+'/'+inboxGap.id+'/reopen',{});assert.equal((await getCampaignContext(inboxCampaign.id)).approvedKnowledge,'');assert.equal((await request('/knowledge-gaps/'+inboxCampaign.id))[0].status,'pending');
    await request('/knowledge-gaps/'+inboxCampaign.id+'/'+inboxGap.id+'/dismiss',{});assert.equal((await request('/knowledge-gaps/'+inboxCampaign.id))[0].status,'dismissed');
    await request('/knowledge-gaps/'+inboxCampaign.id+'/'+inboxGap.id+'/reopen',{});assert.equal((await request('/knowledge-gaps/'+inboxCampaign.id))[0].status,'pending');
  });
  await test('Signed Twilio speech captures a missing fact through the shared conversation path',()=>withModel(async()=>{
    const phone=await request('/twilio/call',{phone:'1111111111',campaignId:inboxCampaign.id});
    llmHandler=()=>mockResponse(answer('I do not have the confirmed exam policy.',{knowledgeGap:'Which piano exams are supported?'}));
    const xml=await webhook('/gather?sid='+phone.sessionId,{SpeechResult:'Do you support piano exams?',CallSid:phone.callSid});assert.match(xml,/confirmed details.*callback request/);
    const gaps=await request('/knowledge-gaps/'+inboxCampaign.id);assert.ok(gaps.some(g=>g.question==='Which piano exams are supported?'&&g.channel==='phone'));
    config.llm.apiKey='';await request('/twilio/hangup',{sessionId:phone.sessionId});
  }));
  await test('Model outage does not create a false knowledge gap',async()=>{
    const before=(await request('/knowledge-gaps/'+inboxCampaign.id)).length;await processCustomerMessage('outage','What is the lesson policy?',[],{campaignId:inboxCampaign.id});assert.equal((await request('/knowledge-gaps/'+inboxCampaign.id)).length,before);
  });
  await test('Inbox persistence failures do not break an otherwise valid ARIA reply',()=>withModel(async()=>{
    llmHandler=()=>mockResponse(answer('I do not have confirmed details.',{knowledgeGap:'What is the missing business policy?'}));const r=await processCustomerMessage('capture-error','What is the policy?',[],{campaignId:'campaign-no-longer-exists'});assert.equal(r.responseMode,'llm');assert.match(r.reply,/confirmed details/);
  }));
  await test('Approved knowledge is durably stored independently of profile edits',async()=>{
    await request('/knowledge-gaps/'+inboxCampaign.id+'/'+inboxGap.id+'/approve',{answer:'Contact the team to request a refund before the first lesson.'});
    const stored=(await db.listRecords('knowledge_gaps')).find(g=>g.id===inboxGap.id);assert.equal(stored.status,'approved');assert.match(stored.answer,/before the first lesson/);
    const r=await fetch(base+'/campaign/'+inboxCampaign.id,{method:'PUT',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({knowledgeBase:'Monthly fee is INR 2400.'})});assert.equal(r.status,200);assert.match((await getCampaignContext(inboxCampaign.id)).approvedKnowledge,/before the first lesson/);
  });


  const cb=await import('../src/services/callbackService.js');
  const {processCallbacks,recoverCallbacks}=await import('../src/services/callbackWorker.js');
  const {resolveCallbackTime}=await import('../src/services/callbackTimeService.js');
  const {placePhoneCall}=await import('../src/services/phoneCallService.js');
  const toLocal=(date,zone='Asia/Kolkata')=>{const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(date)).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));return parts.year+'-'+parts.month+'-'+parts.day+'T'+parts.hour+':'+parts.minute+':'+parts.second;};
  const proposal=(date,extra={})=>({action:'propose',localDateTime:toLocal(date),timeZone:'Asia/Kolkata',timeIsExplicit:true,reason:'piano lesson pricing',...extra});
  let callbackSession,scheduledCallback;
  await test('Callback API requires owner authentication',async()=>{const prior=cookie;try{cookie='';await request('/callbacks',undefined,401);}finally{cookie=prior;}});
  await test('Callback dates resolve IST to the correct UTC instant',async()=>{const now=Date.UTC(2030,0,1);assert.equal(resolveCallbackTime('2030-01-02T15:00','Asia/Kolkata',now).dueAt,'2030-01-02T09:30:00.000Z');assert.equal(resolveCallbackTime('2030-01-02T00:05','IST (UTC+5:30)',now).dueAt,'2030-01-01T18:35:00.000Z');});
  await test('Callback time rejects invalid dates, past times and invalid zones',async()=>{const now=Date.UTC(2030,0,1);assert.throws(()=>resolveCallbackTime('2030-02-30T15:00','Asia/Kolkata',now),/invalid/);assert.throws(()=>resolveCallbackTime('2029-12-31T15:00','Asia/Kolkata',now),/future/);assert.throws(()=>resolveCallbackTime('2030-01-02T15:00','NoSuch/Zone',now),/timezone/);});
  await test('DST missing and repeated local times require a different time',async()=>{const now=Date.UTC(2030,0,1);assert.throws(()=>resolveCallbackTime('2030-03-10T02:30','America/New_York',now),/does not exist/);assert.throws(()=>resolveCallbackTime('2030-11-03T01:30','America/New_York',now),/occurs twice/);assert.equal(resolveCallbackTime('2030-07-02T15:00','America/New_York',now).dueAt,'2030-07-02T19:00:00.000Z');});
  await test('ARIA reads exact callback time but does not schedule before confirmation',()=>withModel(async()=>{
    callbackSession=await request('/call/start',{campaignId:inboxCampaign.id,customerInfo:{name:'Callback tester',phone:'9191919191'}});
    llmHandler=()=>mockResponse(answer('May I call you back then?',{intent:'Callback Requested',callbackRequested:true,callback:proposal(Date.now()+120000)}));
    const before=(await cb.listCallbacks()).length;const r=await request('/call',{sessionId:callbackSession.sessionId,message:'Call me in two minutes please.'});assert.match(r.reply,/confirm.*(?:India Standard Time|Asia\/Kolkata)/);assert.ok(r.pendingCallback);assert.equal((await cb.listCallbacks()).length,before);assert.equal(r.shouldEndCall,false);
    const requests=llmRequests.length;const yes=await request('/call',{sessionId:callbackSession.sessionId,message:'Yes, please.'});assert.equal(llmRequests.length,requests);assert.equal(yes.callbackStatus,'scheduled');assert.match(yes.reply,/scheduled/);scheduledCallback=(await cb.listCallbacks()).find(c=>c.sourceSessionId===callbackSession.sessionId);assert.equal(scheduledCallback.status,'scheduled');assert.equal(scheduledCallback.phone,'+919191919191');
  }));
  await test('Scheduled callbacks persist across session hydration and worker recovery',async()=>{await memory.flushSession(callbackSession.sessionId);memory.clearSession(callbackSession.sessionId);await memory.restoreSessions();await recoverCallbacks();assert.equal((await cb.getCallback(scheduledCallback.id)).status,'scheduled');assert.equal(memory.getSessionMetadata(callbackSession.sessionId).scheduledCallbackId,scheduledCallback.id);});
  await test('Future callbacks do not dial early',async()=>{const before=phoneCounter;await processCallbacks();assert.equal(phoneCounter,before);});
  await test('Due callback makes exactly one Twilio call under concurrent worker ticks',async()=>{const before=phoneCounter;await Promise.all([processCallbacks({now:Date.parse(scheduledCallback.dueAt)}),processCallbacks({now:Date.parse(scheduledCallback.dueAt)})]);assert.equal(phoneCounter,before+1);const row=await cb.getCallback(scheduledCallback.id);assert.equal(row.status,'dialed');assert.ok(row.callSid);assert.ok(row.callbackSessionId);assert.match(memory.getSessionContext(row.callbackSessionId).callbackReason,/piano lesson/);await processCallbacks({now:Date.parse(scheduledCallback.dueAt)+1000});assert.equal(phoneCounter,before+1);});
  await test('Callback greeting recalls the requested topic and signed completion saves outcome',async()=>{const row=await cb.getCallback(scheduledCallback.id);const greeting=await webhook('/voice?sid='+row.callbackSessionId,{CallSid:row.callSid});assert.match(greeting,/asked me to call back about piano lesson pricing/);await webhook('/status?sid='+row.callbackSessionId,{CallStatus:'completed',CallDuration:'8'},204);assert.equal((await cb.getCallback(row.id)).status,'completed');assert.equal((await cb.getCallback(row.id)).phoneStatus,'completed');});
  await test('Vague callback requests require an exact time and create no schedule',()=>withModel(async()=>{const start=await request('/call/start',{customerInfo:{phone:'9090909090'}});llmHandler=()=>mockResponse(answer('What exact time?',{callback:proposal(Date.now()+120000,{timeIsExplicit:false,localDateTime:null}),intent:'Callback Requested'}));const before=(await cb.listCallbacks()).length;const r=await request('/call',{sessionId:start.sessionId,message:'Call tomorrow afternoon.'});assert.match(r.reply,/exact date and time/);assert.equal((await cb.listCallbacks()).length,before);assert.equal(memory.getSessionMetadata(start.sessionId).pendingCallback,undefined);}));
  await test('A question or changed time is not mistaken for callback confirmation',()=>withModel(async()=>{const start=await request('/call/start',{customerInfo:{phone:'9090909090'}});await cb.handleCallbackTurn(start.sessionId,'Call in two minutes',proposal(Date.now()+120000));llmHandler=()=>mockResponse(answer('The lessons cost INR 2400.',{callback:null}));const before=(await cb.listCallbacks()).length;const r=await request('/call',{sessionId:start.sessionId,message:'Yes, but what does it cost?'});assert.equal(r.responseMode,'llm');assert.equal(r.shouldEndCall,false);assert.equal((await cb.listCallbacks()).length,before);assert.ok(memory.getSessionMetadata(start.sessionId).pendingCallback);}));
  await test('Callback proposal without a valid phone never creates a schedule',async()=>{const start=await request('/call/start',{});const r=await cb.handleCallbackTurn(start.sessionId,'Call tomorrow at 3 PM',proposal(Date.now()+120000));assert.match(r.reply,/valid customer phone/);assert.equal(memory.getSessionMetadata(start.sessionId).pendingCallback,undefined);});
  async function makeSchedule(phone='9090909090',date=Date.now()+120000){const start=await request('/call/start',{campaignId:inboxCampaign.id,customerInfo:{name:'Scheduled test',phone}});await cb.handleCallbackTurn(start.sessionId,'Please call back at 3 PM',proposal(date));await cb.handleCallbackTurn(start.sessionId,'yes');return (await cb.listCallbacks()).find(c=>c.sourceSessionId===start.sessionId);}
  await test('Owner can reschedule and cancel a callback before dialing',async()=>{const row=await makeSchedule();const localDateTime=toLocal(Date.now()+240000);const moved=await request('/callbacks/'+row.id+'/reschedule',{localDateTime,timeZone:'Asia/Kolkata'});assert.equal(moved.localDateTime,localDateTime);assert.equal(moved.status,'scheduled');await request('/callbacks/'+row.id+'/cancel',{});assert.equal((await cb.getCallback(row.id)).status,'canceled');const before=phoneCounter;await processCallbacks({now:Date.parse(moved.dueAt)});assert.equal(phoneCounter,before);});
  await test('Confirmed new time replaces the existing future callback rather than duplicating it',async()=>{const first=await makeSchedule(),second=await makeSchedule('9090909090',Date.now()+240000);assert.equal((await cb.getCallback(first.id)).status,'canceled');assert.equal((await cb.listCallbacks()).filter(c=>c.phone===second.phone&&c.status==='scheduled').length,1);await cb.editCallback(second.id,'cancel');});
  await test('Voice cancel request removes a scheduled callback',async()=>{const row=await makeSchedule();const r=await cb.handleCallbackTurn(row.sourceSessionId,'Cancel my callback');assert.match(r.reply,/canceled/);assert.equal((await cb.getCallback(row.id)).status,'canceled');});
  await test('Worker waits for Twilio readiness and marks excessively late calls missed',async()=>{const row=await makeSchedule();const token=config.twilio.authToken;try{config.twilio.authToken='';const before=phoneCounter;await processCallbacks({now:Date.parse(row.dueAt)});assert.equal(phoneCounter,before);assert.equal((await cb.getCallback(row.id)).status,'scheduled');}finally{config.twilio.authToken=token;}await processCallbacks({now:Date.parse(row.dueAt)+16*60000});assert.equal((await cb.getCallback(row.id)).status,'missed');});
  await test('Callback worker honors Do Not Call even if consent changed after scheduling',async()=>{const row=await makeSchedule('8989898989');const {addDoNotCall}=await import('../src/services/contactService.js');await addDoNotCall(row.phone);const before=phoneCounter;await processCallbacks({now:Date.parse(row.dueAt)});assert.equal(phoneCounter,before);assert.equal((await cb.getCallback(row.id)).status,'blocked');await request('/callbacks/'+row.id+'/reschedule',{localDateTime:toLocal(Date.now()+240000)},409);});
  await test('Provider rejection is visible and never automatically retried',async()=>{const row=await makeSchedule('8787878787');remoteError=true;try{await processCallbacks({now:Date.parse(row.dueAt)});}finally{remoteError=false;}assert.equal((await cb.getCallback(row.id)).status,'failed');assert.equal((await cb.getCallback(row.id)).attempts,1);const before=phoneCounter;await processCallbacks({now:Date.parse(row.dueAt)+1000});assert.equal(phoneCounter,before);});
  await test('Uncertain dialing state after restart requires review instead of redialing',async()=>{const row=await makeSchedule('8686868686');await cb.saveCallback({...row,status:'dialing',callbackSessionId:'missing-session'});await recoverCallbacks();assert.equal((await cb.getCallback(row.id)).status,'needs_review');const before=phoneCounter;await processCallbacks({now:Date.parse(row.dueAt)});assert.equal(phoneCounter,before);});
  await test('Concurrent attempts cannot dial the same customer twice',async()=>{const before=phoneCounter;const results=await Promise.allSettled([placePhoneCall({phone:'8585858585'}),placePhoneCall({phone:'8585858585'})]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(phoneCounter,before+1);assert.equal(results.find(r=>r.status==='rejected').reason.code,'ACTIVE_CALL');await request('/twilio/hangup',{sessionId:results.find(r=>r.status==='fulfilled').value.sessionId});});
  await test('Invalid callback edits cannot silently corrupt a saved schedule',async()=>{const row=await makeSchedule('8484848484');await request('/callbacks/'+row.id+'/reschedule',{localDateTime:'2020-01-01T15:00',timeZone:'Asia/Kolkata'},400);assert.equal((await cb.getCallback(row.id)).status,'scheduled');await request('/callbacks/'+row.id+'/other',{},400);await request('/callbacks/missing/cancel',{},404);await cb.editCallback(row.id,'cancel');});


  await test('Server rejects an invented exact time for vague customer wording',async()=>{const start=await request('/call/start',{customerInfo:{phone:'8383838383'}});const r=await cb.handleCallbackTurn(start.sessionId,'Call tomorrow afternoon',proposal(Date.now()+120000,{timeIsExplicit:true}));assert.match(r.reply,/exact date and time/);assert.equal(memory.getSessionMetadata(start.sessionId).pendingCallback,undefined);});
  await test('Server asks AM or PM when customer only says tomorrow at three',async()=>{const start=await request('/call/start',{customerInfo:{phone:'8383838383'}});const r=await cb.handleCallbackTurn(start.sessionId,'Call tomorrow at 3',proposal(Date.now()+120000));assert.match(r.reply,/AM or PM/);assert.equal(memory.getSessionMetadata(start.sessionId).pendingCallback,undefined);});
  await test('Hypothetical cancellation question does not cancel an existing callback',async()=>{const row=await makeSchedule('8282828282');const r=await cb.handleCallbackTurn(row.sourceSessionId,'What happens if I cancel my callback?',{action:'cancel'});assert.equal(r,null);assert.equal((await cb.getCallback(row.id)).status,'scheduled');await cb.editCallback(row.id,'cancel');});


  await test('Tomorrow resolves in the requested customer timezone across midnight boundaries',async()=>{const {callbackRelativeDate}=await import('../src/services/callbackTimeService.js');const now=Date.UTC(2030,0,2,2);assert.equal(callbackRelativeDate('2030-01-03T10:00:00','America/New_York','tomorrow at 10 AM New York time',now),'2030-01-02T10:00:00');assert.equal(callbackRelativeDate('2030-01-03T10:00:00','Asia/Kolkata','tomorrow at 10 AM',now),'2030-01-03T10:00:00');});


  await test('Signed Twilio callback negotiation confirms, waits for hangup, then dials exactly once',()=>withModel(async()=>{
    const phone=await request('/twilio/call',{phone:'8181818181',campaignId:inboxCampaign.id});
    llmHandler=()=>mockResponse(answer('Please confirm the time.',{intent:'Callback Requested',callbackRequested:true,callback:proposal(Date.now()+120000)}));
    const proposalXml=await webhook('/gather?sid='+phone.sessionId,{SpeechResult:'Call me in two minutes please.',CallSid:phone.callSid});assert.match(proposalXml,/Just to confirm/);assert.match(proposalXml,/<Gather/);
    assert.ok(!(await cb.listCallbacks()).some(c=>c.sourceSessionId===phone.sessionId));
    const confirmXml=await webhook('/gather?sid='+phone.sessionId,{SpeechResult:'Yes, please.',CallSid:phone.callSid});assert.match(confirmXml,/scheduled/);assert.match(confirmXml,/<Hangup/);
    const row=(await cb.listCallbacks()).find(c=>c.sourceSessionId===phone.sessionId);assert.equal(row.channel,'phone');const before=phoneCounter;
    await processCallbacks({now:Date.parse(row.dueAt)});assert.equal(phoneCounter,before);assert.equal((await cb.getCallback(row.id)).status,'scheduled');
    config.llm.apiKey='';await webhook('/status?sid='+phone.sessionId,{CallStatus:'completed',CallDuration:'15'},204);
    await processCallbacks({now:Date.parse(row.dueAt)});assert.equal(phoneCounter,before+1);const called=await cb.getCallback(row.id);assert.equal(called.status,'dialed');
    await webhook('/status?sid='+called.callbackSessionId,{CallStatus:'no-answer'},204);assert.equal((await cb.getCallback(row.id)).phoneStatus,'no-answer');
  }));
  await test('Explicit Do Not Call cancels all scheduled callbacks for the customer',async()=>{const row=await makeSchedule('8080808080');const r=await request('/call',{sessionId:row.sourceSessionId,message:"Don't call me again"});assert.equal(r.intent,'Do Not Call');assert.equal((await cb.getCallback(row.id)).status,'canceled');});


  await test('First greeting explains the campaign business and purpose before asking permission',async()=>{const {generateOpeningGreeting}=await import('../src/services/conversationService.js');const c=await request('/campaign',{name:'Gaming introduction',businessName:'FourDawgs',product:'We sell PS5 consoles, gaming PCs and game discs. Delivery is available in eligible areas.',callIntroduction:"I'm calling to introduce our gaming consoles and custom PC builds."},201);const start=await request('/call/start',{campaignId:c.id,customerInfo:{name:'Rahul'}});assert.match(start.greeting,/AI assistant for FourDawgs/);assert.match(start.greeting,/calling to introduce our gaming consoles/);assert.ok(start.greeting.indexOf('calling to')<start.greeting.indexOf('Is now'));assert.doesNotMatch(start.greeting,/what.*buy|looking for|buy.*today|free games/i);assert.equal((await getCampaignContext(c.id)).callIntroduction,"I'm calling to introduce our gaming consoles and custom PC builds.");});
  await test('Automatic business introduction uses that campaign product and does not invent offers',async()=>{const {generateOpeningGreeting}=await import('../src/services/conversationService.js');const r=await generateOpeningGreeting({customerName:'Alex',businessName:'Orbit Music',productInfo:JSON.stringify({product:'Online piano lessons for beginners'})});assert.match(r,/calling to briefly introduce Online piano lessons for beginners/);assert.doesNotMatch(r,/PS5|free|discount|NexusCall/);assert.ok(r.indexOf('piano lessons')<r.indexOf('Is now'));});
  await test('Permission to continue is described to the LLM as distinct from purchase interest',()=>withModel(async()=>{llmHandler=body=>{assert.match(body.messages[0].content,/permission to continue, NOT purchase interest/);assert.match(body.messages[0].content,/Do not immediately ask what they want to buy/);return mockResponse(answer('We offer consoles, gaming PCs and custom builds. Do you currently game on a console or a PC?',{intent:'Unknown'}));};const r=await processCustomerMessage('intro-permission','Yes, yes.',[{role:'assistant',content:'Hi, I am Aria from FourDawgs. Is now a good time?'}],{businessName:'FourDawgs',productInfo:'Gaming consoles and PC builds'});assert.equal(r.responseMode,'llm');assert.equal(r.intent,'Unknown');assert.doesNotMatch(r.reply,/buy.*today/);}));


  await test('First permission yes cannot be turned into an immediate shopping question',()=>withModel(async()=>{let attempts=0;llmHandler=()=>mockResponse(answer(++attempts===1?'Great! What console are you looking for today?':'We offer consoles and custom PC builds. What do you currently use for gaming?',{intent:attempts===1?'Interested':'Unknown'}));const r=await processCustomerMessage('no-early-selling','Yes, yes.',[{role:'assistant',content:'Hi, this is Aria from FourDawgs. Is now a good time?'}],{businessName:'FourDawgs'});assert.equal(attempts,2);assert.equal(r.responseMode,'llm');assert.equal(r.intent,'Unknown');assert.match(r.reply,/currently use/);}));


  const team=await import('../src/services/teamFollowUpService.js');
  await test('Confirmation understands Yes Aria and Yes Arya but rejects changed times',async()=>{const {isAffirmative}=await import('../src/services/confirmationService.js');for(const text of ['Yes Aria','Yes Arya','Yes, Aria, please.','Yes, yes.','Okay Arya'])assert.equal(isAffirmative(text),true,text);for(const text of ['Yes Aria but tomorrow at six','Yes, what about the price?','No Aria','Maybe'])assert.equal(isAffirmative(text),false,text);});
  await test('Yes Arya saves an automatic callback without needing the LLM',async()=>{const start=await request('/call/start',{customerInfo:{phone:'7979797979'}});await cb.handleCallbackTurn(start.sessionId,'Call back at 3 PM',proposal(Date.now()+120000));config.llm.apiKey='';const before=llmRequests.length;const r=await request('/call',{sessionId:start.sessionId,message:'Yes Arya'});assert.equal(r.callbackStatus,'scheduled');assert.equal(llmRequests.length,before);const row=(await cb.listCallbacks()).find(c=>c.sourceSessionId===start.sessionId);assert.equal(row.status,'scheduled');await cb.editCallback(row.id,'cancel');});
  let humanSession,humanTask;
  await test('Missing business fact offers team follow-up instead of a fake answer or outage',()=>withModel(async()=>{humanSession=await request('/call/start',{campaignId:inboxCampaign.id,customerInfo:{name:'Human followup test',phone:'7878787878'}});llmHandler=()=>mockResponse(answer('I can arrange a callback to explain stock.',{knowledgeGap:'How many consoles are in stock?'}));const r=await request('/call',{sessionId:humanSession.sessionId,message:'How many consoles are in stock?'});assert.equal(r.responseMode,'llm');assert.match(r.reply,/confirmed details.*someone from our team/);assert.doesNotMatch(r.reply,/trouble connecting|I can arrange/);assert.ok(memory.getSessionMetadata(humanSession.sessionId).pendingTeamFollowUp);}));
  await test('Human callback request and time confirmation work while the LLM is unavailable',async()=>{config.llm.apiKey='';const automaticBefore=(await cb.listCallbacks()).length;const r=await request('/call',{sessionId:humanSession.sessionId,message:'Yes Aria'});assert.match(r.reply,/date and exact time.*team/);humanTask=(await request('/callbacks/team')).find(t=>t.sourceSessionId===humanSession.sessionId);assert.equal(humanTask.status,'requested');assert.equal(humanTask.preferredTime,null);const timing=await request('/call',{sessionId:humanSession.sessionId,message:'Tomorrow at 5 PM'});assert.match(timing.reply,/preferred time.*team member/);assert.match(timing.reply,/availability.*confirmation/);const yes=await request('/call',{sessionId:humanSession.sessionId,message:'Yes Arya'});assert.match(yes.reply,/recorded your request.*team member/);assert.match(yes.reply,/confirm availability/);humanTask=(await request('/callbacks/team')).find(t=>t.id===humanTask.id);assert.ok(humanTask.dueAt);assert.match(humanTask.preferredTime,/5:00 pm/);assert.equal((await cb.listCallbacks()).length,automaticBefore);});
  await test('Owner sees and can complete a team follow-up request',async()=>{const r=await request('/callbacks/team/'+humanTask.id+'/contacted',{});assert.equal(r.status,'contacted');await request('/callbacks/team/'+humanTask.id+'/wrong',{},400);await request('/callbacks/team/missing/contacted',{},404);});
  await test('Outages offer human follow-up and stop repeating after repeated failures',async()=>{const start=await request('/call/start',{customerInfo:{phone:'7778889990'}});const first=await request('/call',{sessionId:start.sessionId,message:'What are the opening hours?'}),second=await request('/call',{sessionId:start.sessionId,message:'What about the product price?'}),third=await request('/call',{sessionId:start.sessionId,message:'Why can you not answer?'});assert.notEqual(first.reply,second.reply);assert.match(first.reply,/callback request for our team/);assert.equal(third.shouldEndCall,true);for(const r of [first,second,third])assert.doesNotMatch(r.reply,/repeat your question/);});
  await test('Team follow-up can be requested even during a provider outage',async()=>{const start=await request('/call/start',{customerInfo:{phone:'7676767676'}});await request('/call',{sessionId:start.sessionId,message:'Can you explain your stock?'});const r=await request('/call',{sessionId:start.sessionId,message:'Yes Aria'});assert.equal(r.responseMode,'team_followup');const task=(await team.listTeamFollowUps()).find(t=>t.sourceSessionId===start.sessionId);assert.equal(task.status,'requested');await request('/call',{sessionId:start.sessionId,message:'Any time is fine'});const {addDoNotCall}=await import('../src/services/contactService.js');await request('/call',{sessionId:start.sessionId,message:"Don't call me again"});assert.equal((await team.listTeamFollowUps()).find(t=>t.id===task.id).status,'canceled');});
  await test('Two rate-limited models can recover through the third configured model',()=>withModel(async()=>{let attempts=0;llmHandler=()=>{if(++attempts<3)throw Object.assign(new Error('rate limited'),{response:{status:429}});return mockResponse(answer('The listed product is a console.'));};const r=await processCustomerMessage('third-model','What is this product?',[],{businessName:'Test store'});assert.equal(attempts,3);assert.equal(r.responseMode,'llm');assert.equal(r.llmRecovered,true);assert.equal(r.llmModel,'qwen/qwen3.8-27b');}));


  await test('A literal null knowledge-gap value does not replace a factual reply',()=>withModel(async()=>{llmHandler=()=>mockResponse(answer('The demo list contains four consoles.',{knowledgeGap:'null'}));const r=await processCustomerMessage('null-gap','How many demo consoles are listed?',[],{businessName:'Test shop'});assert.equal(r.responseMode,'llm');assert.match(r.reply,/four consoles/);assert.doesNotMatch(r.reply,/callback request/);}));
  await test('Missing customer preferences are not treated as business knowledge gaps',()=>withModel(async()=>{let attempts=0;llmHandler=()=>mockResponse(++attempts===1?answer('I do not have that information.',{knowledgeGap:'Ask about current interests or setup'}):answer('The demo list contains four consoles.',{knowledgeGap:null}));const r=await processCustomerMessage('false-gap','How many demo consoles are listed?',[],{businessName:'Test shop'});assert.equal(attempts,2);assert.match(r.reply,/four consoles/);}));

}finally{await new Promise(resolve=>server.close(resolve));}
console.log(`\n${passed} passed, ${failed} failed. Test DB: ${TEST_DB}`);
await (await import('../src/db/index.js')).closeDb();
if(failed)process.exitCode=1;
