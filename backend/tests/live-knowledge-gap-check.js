// Real LLM, disposable database, no telephone calls.
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync} from 'node:fs';
import path from 'node:path';import os from 'node:os';
import { useTestDatabase } from './helpers/testDb.js';
const temp=mkdtempSync(path.join(process.env.NEXUSCALL_TEST_TMPDIR||os.tmpdir(),'nexuscall-inbox-live-'));
useTestDatabase('live-knowledge-gap-check');process.env.FIREBASE_ENABLED='false';process.env.ELEVEN_API_KEY='';process.env.TWILIO_ACCOUNT_SID='';process.env.TWILIO_AUTH_TOKEN='';process.env.TWILIO_PHONE_NUMBER='';
const {bootstrap}=await import('../src/app.js');const app=await bootstrap(),server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const base='http://127.0.0.1:'+server.address().port+'/api';let cookie='';
async function request(route,body){const r=await fetch(base+route,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',Cookie:cookie},...(body===undefined?{}:{body:JSON.stringify(body)})});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];assert.ok(r.ok,await r.clone().text());return r.json();}
try{
 await request('/auth/setup',{name:'Test Owner',workspaceName:'Temporary knowledge test',email:'inbox@example.test',password:'temporary-inbox-test-password'});
 const c=await request('/campaign',{name:'Orbit demo QA',businessName:'Orbit Music',product:'Online piano lessons',knowledgeBase:'Lessons cost INR 2400 monthly. Students aged 8 or above can enroll. Refund policy is not supplied.'});
 const first=await request('/call/start',{campaignId:c.id});const question='What is your refund policy if I cancel before the first lesson?';
 const before=await request('/call',{sessionId:first.sessionId,message:question});assert.equal(before.responseMode,'llm');
 const gaps=await request('/knowledge-gaps/'+c.id);assert.ok(gaps.length>0,'LLM should flag missing refund policy');const gap=gaps.find(g=>/refund|cancel/i.test(g.question));assert.ok(gap,'Refund question captured');assert.equal(gap.status,'pending');
 const approved=await request('/knowledge-gaps/'+c.id+'/'+gap.id+'/approve',{answer:'A full refund is available if you cancel at least seven days before the first lesson. Requests with less than seven days notice receive no refund.'});assert.equal(approved.status,'approved');
 const second=await request('/call/start',{campaignId:c.id});assert.match(second.customerInfo.approvedKnowledge,/seven days/);assert.equal(first.customerInfo.approvedKnowledge,'');
 const after=await request('/call',{sessionId:second.sessionId,message:question});assert.equal(after.responseMode,'llm');assert.match(after.reply,/seven|7/i);assert.match(after.reply,/refund/i);assert.equal(after.shouldEndCall,false);
 const report={before:before.reply,capturedQuestion:gap.question,status:approved.status,after:after.reply,model:after.llmModel,latencyMs:after.llmLatencyMs,existingSessionUnchanged:first.customerInfo.approvedKnowledge===''};writeFileSync(path.join(temp,'results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));console.log('PASS Live missing question -> owner approval -> grounded answer in new call. Report: '+path.join(temp,'results.json'));
}finally{await new Promise(r=>server.close(r));}
