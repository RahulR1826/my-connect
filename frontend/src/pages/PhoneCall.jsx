import TeamFollowUps from '../components/TeamFollowUps';
import CallbackQueue from '../components/CallbackQueue';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PhoneCall as PhoneIcon, PhoneOff, Loader2, Radio, MessageSquare, Clock, AlertCircle } from 'lucide-react';
import { motion } from 'framer-motion';
import { dialPhone, hangupPhone, getPhoneSession, getPhoneStatus, getCampaigns } from '../services/api';

const terminal = new Set(['completed','busy','no-answer','failed','canceled','interrupted']);
export default function PhoneCall() {
  const [params] = useSearchParams();
  const [campaigns,setCampaigns]=useState([]),[campaignId,setCampaignId]=useState('');
  useEffect(()=>{getCampaigns().then(r=>setCampaigns(r.data)).catch(()=>setError('Could not load campaign choices. Refresh before calling.'));},[]);
  const [form,setForm] = useState({phone:'',name:'',company:''});
  const [id,setId] = useState(() => params.get('session') || localStorage.getItem('voiceiq.phoneSession') || '');
  const [session,setSession] = useState(null), [status,setStatus] = useState(null), [error,setError] = useState(''), [busy,setBusy] = useState(false);
  const bottom = useRef(null);
  useEffect(() => { if(params.get('session')) setId(params.get('session')); },[params]);
  useEffect(() => { let live=true,timer; const load=async()=>{try{const {data}=await getPhoneStatus();if(live)setStatus(data);}catch{if(live)setStatus(null);}finally{if(live)timer=setTimeout(load,5000);}};load();return()=>{live=false;clearTimeout(timer);};},[]);
  useEffect(() => {
    if(!id) {setSession(null);return;}
    localStorage.setItem('voiceiq.phoneSession',id);
    let live=true,timer;
    const poll=async()=>{try{const {data}=await getPhoneSession(id);if(live){setSession(data);setError('');}}catch(e){if(live)setError(e.response?.data?.error || 'Connection lost. Retrying…');}finally{if(live)timer=setTimeout(poll,1000);}};
    poll();return()=>{live=false;clearTimeout(timer);};
  },[id]);
  useEffect(()=>{ if(session?.history?.length) bottom.current?.scrollIntoView({behavior:'smooth',block:'nearest'}); },[session?.history?.length]);
  const meta=session?.metadata || {}, active=Boolean(id && (!session || !terminal.has(meta.phoneStatus))), pendingSummary=terminal.has(meta.phoneStatus) && !meta.finalized;
  const dial=async e=>{e.preventDefault();setError('');setBusy(true);try{const {data}=await dialPhone({phone:form.phone,customerInfo:form,campaignId:campaignId||null});setSession(null);setId(data.sessionId);}catch(e){setError(e.response?.data?.error || e.message);}finally{setBusy(false);}};
  const hangup=async()=>{setBusy(true);try{await hangupPhone(id);const {data}=await getPhoneSession(id);setSession(data);}catch(e){setError(e.response?.data?.error || e.message);}finally{setBusy(false);}};
  const reset=()=>{setId('');setSession(null);setError('');localStorage.removeItem('voiceiq.phoneSession');};
  return <div className="vi-page vi-phone-page space-y-6">
    <div className="vi-page-heading"><div><div className="vi-eyebrow">ONE CALL. A NEW POSSIBILITY.</div><h1>Phone calls<span className="vi-heading-dot">.</span></h1><p>Give ARIA a contact. Stay close to the conversation.</p></div><span className={`vi-pill ${status?.ready?'vi-pill-green':'vi-pill-amber'}`}>{status?.ready?`Ready: ARIA via ${status?.ariaLine==='exotel'?'Exotel':'Twilio'}`:'Connection needs attention'}</span></div>
    <TeamFollowUps/>
    <CallbackQueue/>
    <div className="grid xl:grid-cols-3 gap-5">
      <div className="space-y-5">
        <form onSubmit={dial} className="card p-5 space-y-4"><h3 className="font-semibold flex gap-2 items-center"><PhoneIcon size={18} className="text-primary-600"/> New phone call</h3>
          {[['phone','Phone number','+91 8148645121'],['name','Customer name','Rahul'],['company','Company','Company name']].map(([key,label,placeholder])=><label className="block text-sm font-medium" key={key}>{label}<input type={key==='phone'?'tel':'text'} required={key==='phone'} value={form[key]} onChange={e=>setForm({...form,[key]:e.target.value})} placeholder={placeholder} disabled={active || busy} className="mt-1 block w-full border border-slate-200 rounded-lg p-2.5 bg-white disabled:bg-slate-50"/></label>)}
          <label className="vi-field">Campaign knowledge<select value={campaignId} onChange={e=>setCampaignId(e.target.value)} disabled={active||busy}><option value="">NexusCall general demo</option>{campaigns.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><small>ARIA answers using the selected campaign's saved business details and FAQs.</small></label>
          <button disabled={!status?.ready || active || busy} className="btn-primary w-full justify-center disabled:opacity-50">{busy?<Loader2 size={16} className="animate-spin"/>:<PhoneIcon size={16}/>} Call now</button>
          <p className="text-xs text-slate-500">Twilio trial accounts can call verified recipients only. The trial announcement plays before ARIA.</p>
          {!status?.ready && <p className="text-xs text-amber-700">Calling unavailable: ARIA's line ({status?.ariaLine==='exotel'?'Exotel Voicebot':'Twilio'}) is not set up. Check Central telephony, ARIA's phone line, and the public HTTPS URL.</p>}
        </form>
        <div className="card p-5 space-y-3"><h3 className="font-semibold">Call intelligence</h3>{[['Campaign',session?.context?.campaignName||'General demo'],['Model',meta.llmModel||'Waiting'],['Status',meta.phoneStatus || 'Ready'],['Intent',meta.intent || 'Unknown'],['Sentiment',meta.sentiment || 'Neutral'],['Stage',(meta.conversationStage || 'GREETING').replaceAll('_',' ')],['LLM latency',meta.lastLatencyMs!=null?`${meta.lastLatencyMs} ms`:'—'],['Duration',meta.duration!=null?`${meta.duration}s`:'Live']].map(([k,v])=><div key={k} className="flex justify-between text-sm gap-3"><span className="text-slate-500">{k}</span><span className="font-medium text-right">{v}</span></div>)}{meta.nextAction && <p className="border-t pt-3 text-sm text-primary-700">Next: {meta.nextAction}</p>}</div>
      </div>
      <div className="xl:col-span-2 space-y-5">
        {meta.responseMode==='fallback' && <p className="bg-amber-50 rounded-xl p-3 text-sm text-amber-800">The language model is temporarily unavailable. ARIA is offering a team follow-up instead of repeating the question.</p>}
        {error && <div role="alert" className="p-4 bg-red-50 text-red-700 rounded-xl flex gap-2"><AlertCircle size={18}/><div>{error}{id && <button onClick={reset} className="block underline text-sm mt-2">Clear saved call view</button>}</div></div>}
        <div className="card overflow-hidden"><div className="p-5 border-b flex justify-between items-center"><div className="flex items-center gap-2"><Radio size={18} className={active?'text-emerald-500':'text-slate-400'}/><h3 className="font-semibold">Live transcript</h3></div>{id && <button onClick={active?hangup:reset} disabled={busy} className={active?'btn-danger':'btn-ghost'}>{active?<><PhoneOff size={15}/> End call</>:'New call'}</button>}</div>
          <div className="h-[420px] overflow-auto p-5 space-y-4" aria-live="polite">{!session?.history?.length?<div className="h-full flex flex-col items-center justify-center text-slate-400 gap-3"><MessageSquare size={36}/><p>{active?'Waiting for the customer to answer…':'The conversation appears here when your call connects.'}</p></div>:session.history.map((m,i)=><motion.div initial={{opacity:0,y:8}} animate={{opacity:1,y:0}} key={i} className={`max-w-[90%] rounded-xl p-4 ${m.role==='assistant'?'bg-primary-50 mr-auto':'bg-slate-100 ml-auto'}`}><p className={`text-xs font-bold mb-1 ${m.role==='assistant'?'text-primary-700':'text-slate-500'}`}>{m.role==='assistant'?'ARIA':session.context?.customerName || 'Customer'}</p><p className="text-sm leading-relaxed">{m.content}</p></motion.div>)}{meta.agentThinking&&<p className="text-xs text-primary-600 flex gap-2"><Loader2 size={14} className="animate-spin"/> ARIA is thinking…</p>}<div ref={bottom}/></div>
        </div>
        {pendingSummary && <p className="text-sm text-slate-500 flex gap-2"><Clock size={16}/> Saving the call and preparing its summary…</p>}
        {meta.summary && <div className="card p-5 border-emerald-200"><p className="text-xs font-bold text-emerald-600 uppercase tracking-wider mb-2">Call complete</p><h3 className="font-semibold mb-2">{meta.summary.outcome || meta.phoneStatus}</h3><p className="text-sm text-slate-600">{meta.summary.summary}</p><p className="text-sm mt-3 text-primary-700">Next: {meta.summary.nextAction || 'Review the transcript'}</p>{meta.summary.callbackDate&&<p className="text-sm mt-2">Requested callback: {meta.summary.callbackDate}</p>}</div>}
      </div>
    </div>
  </div>;
}
