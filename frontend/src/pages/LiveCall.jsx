import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Mic, MicOff, PhoneOff, PhoneCall, Send, Circle, Zap,
  Pause, Volume2, AlertCircle, CheckCircle, Loader2,
  User, Building2, Briefcase, Phone, Clock, ChevronRight,
  Sparkles, RefreshCw, MessageSquare
} from 'lucide-react';
import { v4 as uuid } from 'uuid';
import { startCall, sendMessage, endCall, transcribeAudio, getHealth, getCampaigns } from '../services/api';
import { voiceService } from '../services/voiceService';

const CALL_STATES = {
  IDLE: 'idle',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  LISTENING: 'listening',
  TRANSCRIBING: 'transcribing',
  THINKING: 'thinking',
  SPEAKING: 'speaking',
  ENDED: 'ended',
  FAILED: 'failed',
};

const STATE_CONFIG = {
  idle:        { label: 'Ready to Call', color: 'text-slate-500',   bg: 'bg-slate-100',   dot: 'bg-slate-400' },
  connecting:  { label: 'Connecting…',   color: 'text-amber-600',   bg: 'bg-amber-50',    dot: 'bg-amber-500 animate-pulse' },
  connected:   { label: 'Connected',     color: 'text-emerald-600', bg: 'bg-emerald-50',  dot: 'bg-emerald-500' },
  listening:   { label: 'Listening…',    color: 'text-blue-600',    bg: 'bg-blue-50',     dot: 'bg-blue-500 animate-pulse' },
  transcribing:{ label: 'Transcribing…', color: 'text-violet-600',  bg: 'bg-violet-50',   dot: 'bg-violet-500 animate-pulse' },
  thinking:    { label: 'AI Thinking…',  color: 'text-orange-600',  bg: 'bg-orange-50',   dot: 'bg-orange-500 animate-pulse' },
  speaking:    { label: 'ARIA Speaking', color: 'text-primary-700', bg: 'bg-primary-50',  dot: 'bg-primary-600 animate-pulse' },
  ended:       { label: 'Call Ended',    color: 'text-slate-600',   bg: 'bg-slate-100',   dot: 'bg-slate-500' },
  failed:      { label: 'Call Failed',   color: 'text-red-600',     bg: 'bg-red-50',      dot: 'bg-red-500' },
};

const DEMO_CUSTOMERS = [
  { name: 'David Wilson',  phone: '+91-9876543210', company: 'Nexus Technologies', role: 'CTO' },
  { name: 'Priya Sharma',  phone: '+91-9823456789', company: 'TechNova Solutions', role: 'VP Sales' },
  { name: 'Marcus Lee',    phone: '+91-9712345678', company: 'FinBridge Capital',  role: 'Growth Lead' },
];

function formatDuration(secs) {
  const m = Math.floor(secs / 60).toString().padStart(2, '0');
  const s = (secs % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

// ── Audio-Reactive Waveform ───────────────────────────────────────────────────
function AudioWaveform({ audioLevel, callState }) {
  const bars = 36;
  return (
    <div className="flex items-end gap-1 h-9 px-2">
      {Array.from({ length: bars }).map((_, i) => {
        let height = 15;
        if (callState === CALL_STATES.LISTENING) {
          const wave = Math.sin(Date.now() / 140 + i * 0.4) * 12;
          height = Math.max(12, Math.min(100, (audioLevel * 0.85) + wave + (i % 2 === 0 ? 10 : 0)));
        } else if (callState === CALL_STATES.SPEAKING) {
          height = 30 + Math.sin(Date.now() / 180 + i * 0.5) * 35 + Math.cos(i * 0.7) * 15;
        }
        return (
          <motion.div
            key={i}
            className={`w-1 rounded-full transition-colors ${
              callState === CALL_STATES.LISTENING ? 'bg-blue-500' :
              callState === CALL_STATES.SPEAKING  ? 'bg-primary-600' :
              callState === CALL_STATES.CONNECTING ? 'bg-amber-400' : 'bg-slate-200'
            }`}
            animate={{ height: `${height}%` }}
            transition={{ duration: 0.08, ease: 'linear' }}
          />
        );
      })}
    </div>
  );
}

// ── Status Pill ───────────────────────────────────────────────────────────────
function StatusPill({ callState }) {
  const { label, color, bg, dot } = STATE_CONFIG[callState] || STATE_CONFIG.idle;
  return (
    <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold ${bg} ${color} border border-slate-200`}>
      <span className={`w-2 h-2 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

export default function LiveCall() {
  const [campaigns,setCampaigns]=useState([]),[campaignId,setCampaignId]=useState('');
  useEffect(()=>{getCampaigns().then(r=>setCampaigns(r.data)).catch(()=>setErrorMsg('Could not load campaign choices. Refresh before starting.'));},[]);
  const [callState, setCallState] = useState(CALL_STATES.IDLE);
  const [messages, setMessages] = useState([]);
  const [sessionId, setSessionId] = useState(() => uuid());
  const [customerInfo, setCustomerInfo] = useState(DEMO_CUSTOMERS[0]);
  const [isEditingCustomer, setIsEditingCustomer] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [duration, setDuration] = useState(0);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [callSummary, setCallSummary] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [voiceEngine,setVoiceEngine] = useState('browser');

  // AI Intel State
  const [sentiment, setSentiment] = useState(50);
  const [intent, setIntent] = useState('—');
  const [convStage, setConvStage] = useState('Ready');
  const [objection, setObjection] = useState(null);
  const [nextAction, setNextAction] = useState('Click Start Call to initiate the demo');

  const scrollRef = useRef(null);
  const durationRef = useRef(null);
  const levelIntervalRef = useRef(null);
  const waveIntervalRef = useRef(null);
  const isCallActive = useRef(false);
  const sessionRef = useRef(sessionId);
  const inputHandlerRef = useRef(null);
  const turnBusy = useRef(false);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const startTimer = useCallback(() => {
    durationRef.current = setInterval(() => setDuration(d => d + 1), 1000);
  }, []);
  const stopTimer = useCallback(() => {
    if (durationRef.current) clearInterval(durationRef.current);
  }, []);

  useEffect(() => {
    if (callState === CALL_STATES.LISTENING || callState === CALL_STATES.SPEAKING) {
      levelIntervalRef.current = setInterval(() => {
        setAudioLevel(voiceService.getAudioLevel());
      }, 70);
    } else {
      clearInterval(levelIntervalRef.current);
      setAudioLevel(0);
    }
    return () => clearInterval(levelIntervalRef.current);
  }, [callState]);

  const [, forceUpdate] = useState(0);
  useEffect(() => {
    if (callState === CALL_STATES.LISTENING || callState === CALL_STATES.SPEAKING) {
      waveIntervalRef.current = setInterval(() => forceUpdate(n => n + 1), 70);
    } else {
      clearInterval(waveIntervalRef.current);
    }
    return () => clearInterval(waveIntervalRef.current);
  }, [callState]);

  const addMessage = useCallback((role, text) => {
    setMessages(prev => [...prev, {
      id: Date.now() + Math.random(),
      role,
      text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    }]);
  }, []);

  const updateIntel = useCallback((data) => {
    if (data.intent) setIntent(data.intent);
    if (data.conversationStage) setConvStage(data.conversationStage.replace(/_/g, ' '));
    if (data.sentiment) {
      setSentiment(prev => {
        const delta = data.sentiment === 'Positive' ? 6 : data.sentiment === 'Negative' ? -10 : 0;
        return Math.max(10, Math.min(98, prev + delta));
      });
    }
    setObjection(data.objection || null);
    if (data.nextAction) setNextAction(data.nextAction);
  }, []);

  const processCustomerInput = useCallback(async (text) => {
    if (!text.trim() || !isCallActive.current || turnBusy.current) return;
    turnBusy.current = true;

    addMessage('customer', text);
    setCallState(CALL_STATES.THINKING);
    setErrorMsg('');

    try {
      const { data } = await sendMessage(text, sessionRef.current);
      if (!isCallActive.current) return;
      updateIntel(data);
      addMessage('ai', data.reply);

      if (data.audio) {
        setCallState(CALL_STATES.SPEAKING);
        try {
          await voiceService.playAudio(data.audio);
        } catch (playErr) {
          console.warn('Audio playback skipped:', playErr);
        }
      }
      else { setCallState(CALL_STATES.SPEAKING); await voiceService.speakText(data.reply); }
      if (data.shouldEndCall && isCallActive.current) {
        await handleEndCall();
        return;
      }

      if (isCallActive.current) {
        setCallState(CALL_STATES.LISTENING);
      }
    } catch (err) {
      console.error('[LiveCall] LLM response error:', err);
      setErrorMsg(err.response?.data?.error || 'AI temporarily unavailable.');
      addMessage('ai', "I apologize, I'm having trouble processing that right now. Could you please repeat?");
      if (isCallActive.current) setCallState(CALL_STATES.LISTENING);
    } finally { turnBusy.current = false; }
  }, [sessionId, addMessage, updateIntel]);
  inputHandlerRef.current = processCustomerInput;

  const handleSpeechDetected = useCallback(async (audioBlob, mimeType) => {
    if (!isCallActive.current) return;

    setCallState(CALL_STATES.TRANSCRIBING);

    try {
      const base64 = await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=reject;reader.readAsDataURL(audioBlob);});

      let transcript = '';
      try {
        const { data } = await transcribeAudio(base64, mimeType || 'audio/webm');
        transcript = data.transcript?.trim() || '';
      } catch (sttErr) {
        setErrorMsg('Microphone transcribed audio error. You can also type below.');
        setCallState(CALL_STATES.LISTENING);
        return;
      }

      if (!transcript) {
        setCallState(CALL_STATES.LISTENING);
        return;
      }

      if (isCallActive.current) await inputHandlerRef.current(transcript);
    } catch (err) {
      console.error('[LiveCall] Speech pipeline error:', err);
      setCallState(CALL_STATES.LISTENING);
    }
  }, [processCustomerInput]);

  const handleStartCall = async () => {
    const newSessionId = uuid();
    sessionRef.current = newSessionId;
    setSessionId(newSessionId);
    setErrorMsg('');
    setCallState(CALL_STATES.CONNECTING);
    setMessages([]);
    setDuration(0);
    setSentiment(50);
    setIntent('—');
    setConvStage('GREETING');
    setObjection(null);
    setCallSummary(null);

    try {
      const { data } = await startCall({ sessionId: newSessionId, customerInfo, campaignId:campaignId||null });

      setCallState(CALL_STATES.SPEAKING);
      addMessage('ai', data.greeting);
      updateIntel({ conversationStage: 'GREETING', intent: 'Unknown', sentiment: 'Neutral' });
      setNextAction('Listen to customer response');

      isCallActive.current = true;
      startTimer();

      if (data.audio) {
        try {
          await voiceService.playAudio(data.audio);
        } catch (playErr) {
          console.warn('Greeting audio skipped:', playErr);
        }
      }
      else { await voiceService.speakText(data.greeting); }

      setCallState(CALL_STATES.LISTENING);
      try {
        const {data:health}=await getHealth();
        const engine=health.services.browserVoice?.engine || 'browser';setVoiceEngine(engine);
        if(engine==='elevenlabs') await voiceService.startMicrophoneCapture(handleSpeechDetected);
        else await voiceService.startBrowserRecognition(text=>inputHandlerRef.current(text), error=>setErrorMsg(error));
      }
      catch { setErrorMsg('Microphone unavailable. You can continue the demo by typing below.'); }
    } catch (err) {
      console.error('[LiveCall] Start call failed:', err);
      setErrorMsg(err.response?.data?.error || err.message || 'Failed to start call');
      setCallState(CALL_STATES.FAILED);
      isCallActive.current = false;
    }
  };

  const handleEndCall = useCallback(async () => {
    isCallActive.current = false;
    voiceService.stopMicrophoneCapture();
    voiceService.stopAudio();
    stopTimer();

    setCallState(CALL_STATES.ENDED);

    try {
      const { data } = await endCall(sessionRef.current);
      setCallSummary(data.summary);
      updateIntel({ intent: data.intent, sentiment: data.sentiment });
    } catch (err) {
      setCallSummary({ summary: 'The summary could not be saved. Check the backend connection and try again.', outcome: 'Summary unavailable' });
    }
  }, [sessionId, stopTimer, updateIntel]);

  const handleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    voiceService.setMuted(nextMuted);
  };

  const handleInterrupt = () => {
    voiceService.stopAudio();
    if (isCallActive.current) setCallState(CALL_STATES.LISTENING);
  };

  const handleSendText = async () => {
    const text = inputText.trim();
    if (!text || isSending) return;
    setInputText('');

    if (callState === CALL_STATES.SPEAKING) handleInterrupt();

    setIsSending(true);
    await processCustomerInput(text);
    setIsSending(false);
  };

  useEffect(() => {
    return () => {
      isCallActive.current = false;
      voiceService.stopMicrophoneCapture();
      voiceService.stopAudio();
      stopTimer();
      clearInterval(levelIntervalRef.current);
      clearInterval(waveIntervalRef.current);
    };
  }, [stopTimer]);

  const sentimentColor = sentiment >= 60 ? 'from-emerald-400 to-emerald-500' :
                         sentiment >= 40 ? 'from-amber-400 to-amber-500' : 'from-red-400 to-red-500';

  const isLive = callState === CALL_STATES.LISTENING || callState === CALL_STATES.SPEAKING ||
                 callState === CALL_STATES.THINKING  || callState === CALL_STATES.TRANSCRIBING ||
                 callState === CALL_STATES.CONNECTED;

  return (
    <div className="vi-page vi-studio-page space-y-4 animate-fade-in">
      <div className="vi-page-heading"><div><div className="vi-eyebrow">MEET YOUR CONVERSATION PARTNER</div><h1>Browser studio<span className="vi-heading-dot">.</span></h1><p>Try a conversation with ARIA. Speak naturally, or type to explore.</p></div><span className="vi-pill">No phone call placed</span></div>

      <label className="vi-field">Campaign knowledge<select value={campaignId} onChange={e=>setCampaignId(e.target.value)} disabled={isLive||callState===CALL_STATES.CONNECTING}><option value="">General demo (no campaign)</option>{campaigns.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><small>Test with the selected campaign's saved business details and FAQs. Confirming an automatic callback schedules a real Twilio call to this customer's phone number.</small></label>
      {/* Top Header & Customer Selector Bar */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold text-slate-900">Set the scene</h2>
            <StatusPill callState={callState} />
          </div>
          <p className="text-xs text-slate-500 mt-0.5">Choose a sample contact or add your own context.</p>
        </div>

        {/* Quick Lead Switcher */}
        <div className="vi-lead-selector flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider mr-1">Demo Leads:</span>
          {DEMO_CUSTOMERS.map(c => (
            <button
              key={c.name}
              disabled={isLive}
              onClick={() => { setCustomerInfo(c); setIsEditingCustomer(false); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                customerInfo.name === c.name
                  ? 'bg-primary-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-50'
              }`}
            >
              {c.name} <span className="opacity-75">({c.role})</span>
            </button>
          ))}
          <button
            onClick={() => setIsEditingCustomer(prev => !prev)}
            disabled={isLive}
            className="text-xs text-primary-600 hover:underline font-medium px-2 py-1 disabled:opacity-40"
          >
            {isEditingCustomer ? 'Close' : 'Edit Lead'}
          </button>
        </div>
      </div>

      {/* Optional Lead Editor Drawer */}
      <AnimatePresence>
        {isEditingCustomer && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="bg-white rounded-xl border border-primary-200 p-4 shadow-sm"
          >
            <p className="text-xs font-bold text-slate-600 uppercase mb-3">Custom Prospect Details</p>
            <div className="grid sm:grid-cols-4 gap-3">
              {[
                { label: 'Name', key: 'name', icon: User, placeholder: 'Prospect name' },
                { label: 'Phone', key: 'phone', icon: Phone, placeholder: '+91-XXXXXXXXXX' },
                { label: 'Company', key: 'company', icon: Building2, placeholder: 'Company' },
                { label: 'Role', key: 'role', icon: Briefcase, placeholder: 'Job title' },
              ].map(({ label, key, icon: Icon, placeholder }) => (
                <div key={key}>
                  <label className="text-[11px] font-semibold text-slate-500 uppercase block mb-1">{label}</label>
                  <div className="flex items-center border border-slate-300 rounded-lg px-2.5 py-1.5 bg-slate-50 focus-within:bg-white focus-within:border-primary-500">
                    <Icon size={14} className="text-slate-400 mr-2 shrink-0" />
                    <input
                      className="w-full bg-transparent text-xs text-slate-800 outline-none placeholder:text-slate-400"
                      placeholder={placeholder}
                      value={customerInfo[key] || ''}
                      onChange={e => setCustomerInfo(p => ({ ...p, [key]: e.target.value }))}
                    />
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main 2-Column Grid */}
      <div className="grid lg:grid-cols-3 gap-5" style={{ minHeight: 'calc(100vh - 15rem)' }}>

        {/* ── LEFT (2 Cols): Active Call Experience ── */}
        <div className="lg:col-span-2 flex flex-col bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">

          {/* Caller Header Bar */}
          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/60">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-primary-600 flex items-center justify-center text-white font-bold text-sm shadow-sm">
                {customerInfo.name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}
              </div>
              <div>
                <p className="font-bold text-slate-900 text-sm leading-tight">{customerInfo.name}</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {[customerInfo.role, customerInfo.company].filter(Boolean).join(' · ')}
                  {customerInfo.phone && ` (${customerInfo.phone})`}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-4">
              <div className="text-right">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Duration</p>
                <span className="font-mono font-bold text-base text-slate-900 tabular-nums">
                  {formatDuration(duration)}
                </span>
              </div>
            </div>
          </div>

          {/* Audio Waveform Row */}
          <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-3 flex-1">
              <AudioWaveform audioLevel={audioLevel} callState={callState} />
              <span className="text-xs text-slate-500 font-medium">
                {callState === CALL_STATES.SPEAKING ? '⚡ ARIA Voice Active' :
                 callState === CALL_STATES.LISTENING ? '🎙️ Listening to you...' :
                 callState === CALL_STATES.THINKING ? '🧠 Thinking...' : 'Ready'}
              </span>
            </div>

            {callState === CALL_STATES.SPEAKING && (
              <button
                onClick={handleInterrupt}
                className="text-xs font-semibold text-primary-600 hover:text-primary-800 bg-primary-50 px-2.5 py-1 rounded-lg border border-primary-200 transition-colors flex items-center gap-1"
              >
                <Pause size={12} /> Interrupt ARIA
              </button>
            )}
          </div>

          {/* Error Banner */}
          {errorMsg && (
            <div className="px-5 py-2 bg-amber-50 border-b border-amber-200 text-amber-800 text-xs flex items-center gap-2">
              <AlertCircle size={14} className="shrink-0 text-amber-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Transcript Scroll Area */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto p-5 space-y-3.5 bg-slate-50/30 min-h-[300px]">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-16 text-slate-400">
                <div className="w-14 h-14 rounded-2xl bg-primary-50 flex items-center justify-center text-primary-600 mb-3 shadow-inner">
                  <Sparkles size={24} />
                </div>
                <p className="font-semibold text-slate-700 text-sm">ARIA is primed and ready</p>
                <p className="text-xs text-slate-400 max-w-sm mt-1">
                  Click <strong>Start Browser Voice Demo</strong> below. ARIA will greet {customerInfo.name} and adapt the conversation to whatever you speak.
                </p>
              </div>
            ) : (
              messages.map(msg => (
                <motion.div
                  key={msg.id}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  className={`flex gap-3 ${msg.role === 'customer' ? 'flex-row-reverse' : ''}`}
                >
                  <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-1 text-xs font-bold ${
                    msg.role === 'customer' ? 'bg-slate-200 text-slate-700' : 'bg-primary-600 text-white'
                  }`}>
                    {msg.role === 'customer' ? 'You' : 'AI'}
                  </div>
                  <div className={`max-w-[78%] flex flex-col gap-1 ${msg.role === 'customer' ? 'items-end' : 'items-start'}`}>
                    <div className={`px-4 py-2.5 rounded-2xl text-sm leading-relaxed ${
                      msg.role === 'ai'
                        ? 'bg-white border border-slate-200 text-slate-800 rounded-tl-none shadow-sm'
                        : 'bg-primary-600 text-white rounded-tr-none shadow-sm'
                    }`}>
                      {msg.text}
                    </div>
                    <span className="text-[10px] text-slate-400 px-1">{msg.timestamp}</span>
                  </div>
                </motion.div>
              ))
            )}

            {callState === CALL_STATES.TRANSCRIBING && (
              <div className="flex gap-2.5 items-center text-xs text-violet-600 bg-violet-50 px-3 py-2 rounded-xl w-fit">
                <Loader2 size={13} className="animate-spin" /> Transcribing your speech...
              </div>
            )}
            {callState === CALL_STATES.THINKING && (
              <div className="flex gap-2.5 items-center text-xs text-primary-600 bg-primary-50 px-3 py-2 rounded-xl w-fit">
                <Zap size={13} className="animate-pulse" /> ARIA is formulating response...
              </div>
            )}
          </div>

          {/* Text Override Input */}
          <div className="p-3 border-t border-slate-100 bg-white">
            <div className="flex items-center gap-2 bg-slate-50 rounded-xl px-3 py-2 border border-slate-200 focus-within:bg-white focus-within:border-primary-500 transition-colors">
              <MessageSquare size={16} className="text-slate-400 shrink-0" />
              <input
                value={inputText}
                onChange={e => setInputText(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleSendText()}
                placeholder={isLive ? "Speak through mic or type to override AI..." : "Start call first or test message..."}
                className="flex-1 bg-transparent text-sm text-slate-800 placeholder:text-slate-400 outline-none"
              />
              <button
                onClick={handleSendText}
                disabled={!inputText.trim() || isSending}
                className="w-8 h-8 rounded-lg bg-primary-600 flex items-center justify-center text-white hover:bg-primary-700 disabled:opacity-40 transition-colors shrink-0"
              >
                {isSending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
              </button>
            </div>
          </div>

          {/* Call Controls Footer */}
          <div className="px-5 py-3 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-3">
            {!isLive ? (
              <button
                onClick={handleStartCall}
                className="btn-primary w-full justify-center py-2.5 text-sm shadow-md"
              >
                <PhoneCall size={16} /> Start Browser Voice Demo
              </button>
            ) : (
              <div className="grid grid-cols-3 gap-3 w-full">
                <button
                  onClick={handleMute}
                  className={`flex items-center justify-center gap-2 py-2.5 rounded-lg border text-xs font-semibold transition-all ${
                    isMuted ? 'bg-red-50 border-red-200 text-red-600' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {isMuted ? <MicOff size={15} /> : <Mic size={15} />}
                  {isMuted ? 'Unmute Mic' : 'Mute Mic'}
                </button>
                <button
                  onClick={handleInterrupt}
                  disabled={callState !== CALL_STATES.SPEAKING}
                  className="flex items-center justify-center gap-2 py-2.5 rounded-lg border bg-white border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-semibold transition-all disabled:opacity-40"
                >
                  <Pause size={15} /> Interrupt
                </button>
                <button
                  onClick={handleEndCall}
                  className="flex items-center justify-center gap-2 py-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-all shadow-sm"
                >
                  <PhoneOff size={15} /> End Call
                </button>
              </div>
            )}
          </div>
        </div>

        {/* ── RIGHT (1 Col): Live AI Intel Panel ── */}
        <div className="flex flex-col gap-4">

          {/* Sentiment Meter */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">Customer Sentiment</span>
              <span className="text-xs font-bold text-slate-700">{sentiment}%</span>
            </div>
            <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
              <motion.div
                className={`h-full bg-gradient-to-r ${sentimentColor} rounded-full`}
                animate={{ width: `${sentiment}%` }}
                transition={{ duration: 0.5 }}
              />
            </div>
            <p className="text-[11px] text-slate-500 mt-2">
              {sentiment >= 60 ? '🟢 Positive reception & engagement' :
               sentiment >= 40 ? '🟡 Neutral or evaluating' : '🔴 Objection or skepticism'}
            </p>
          </div>

          {/* Lead Qualification & Intent */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3">
            <div>
              <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-1.5">Detected Intent</span>
              <span className={`badge text-xs font-bold ${
                intent === 'Interested' ? 'badge-green' :
                intent === 'Not Interested' ? 'badge-red' :
                intent === 'Callback Requested' ? 'badge-yellow' :
                intent === 'Meeting Requested' ? 'badge-blue' : 'badge-gray'
              }`}>
                {intent}
              </span>
            </div>

            <div>
              <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-1">Conversation Stage</span>
              <span className="text-xs font-semibold text-slate-800 bg-slate-100 px-2.5 py-1 rounded-md inline-block">
                {convStage}
              </span>
            </div>

            {objection && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
                <span className="font-bold block mb-0.5">⚠️ Raised Objection:</span>
                {objection}
              </div>
            )}

            <div>
              <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-1">Next Action</span>
              <p className="text-xs text-slate-700 leading-relaxed bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                {nextAction}
              </p>
            </div>
          </div>

          {/* Call Summary Modal/Card (When Ended) */}
          {callState === CALL_STATES.ENDED && (
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 shadow-sm text-xs text-emerald-900 space-y-2"
            >
              <div className="flex items-center gap-1.5 font-bold text-emerald-800 text-sm">
                <CheckCircle size={16} className="text-emerald-600" />
                Call Summary Generated
              </div>
              <p className="leading-relaxed">{callSummary?.summary || 'Session successfully logged to database.'}</p>
              {callSummary?.outcome && <p><strong>Outcome:</strong> {callSummary.outcome}</p>}
              <button
                onClick={() => {
                  setCallState(CALL_STATES.IDLE);
                  setMessages([]);
                  setDuration(0);
                }}
                className="w-full py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-bold text-xs mt-2 transition-colors"
              >
                Start Another Call
              </button>
            </motion.div>
          )}

          {/* Quick Info Card */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm text-xs text-slate-500 space-y-2">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block">Telecalling Specs</span>
            <div className="flex justify-between">
              <span>Agent:</span>
              <strong className="text-slate-700">ARIA (MY CONNECT)</strong>
            </div>
            <div className="flex justify-between">
              <span>Voice Synthesis:</span>
              <strong className="text-slate-700">{voiceEngine==='elevenlabs'?'ElevenLabs':'Browser speech'}</strong>
            </div>
            <div className="flex justify-between">
              <span>Persistence:</span>
              <strong className="text-slate-700">MySQL 8</strong>
            </div>
            <div className="flex justify-between">
              <span>Mode:</span>
              <strong className="text-primary-600">Browser Voice Demo</strong>
            </div>
          </div>

        </div>

      </div>

    </div>
  );
}
