// The signed-in user's softphone: one Socket.IO connection per tab.
// Rings for incoming calls, places click-to-call calls, carries the audio,
// records every answered call (Rule 5) and queues the mandatory dispositions (Rule 8).
// With a live carrier (Exotel) there is no browser audio: the provider rings the employee's own
// mobile, carries the voice and records the call. The dock then only shows state ("viaPhone").
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from '../../context/AuthContext';
import { calls as callsApi, errorMessage } from '../api';
import { useToast } from '../ui';
import { createLink, createRecorder, ringTone, setIceServers } from './media';

const SoftphoneContext = createContext(null);
export const useSoftphone = () => useContext(SoftphoneContext);

export function SoftphoneProvider({ children }) {
  const { user, patchUser } = useAuth();
  const toast = useToast();
  const [socketId, setSocketId] = useState(null);
  const [connected, setConnected] = useState(false);
  const [phase, setPhase] = useState('idle'); // idle | dialing | incoming | connected | elsewhere
  const [current, setCurrent] = useState(null); // the call shown in the dock
  const [incoming, setIncoming] = useState(null); // { call, transferredBy }
  const [pending, setPending] = useState([]);
  const [dispositions, setDispositions] = useState([]);
  const [muted, setMuted] = useState(false);
  const [micSilent, setMicSilent] = useState(false);
  const [remoteStream, setRemoteStream] = useState(null);
  const [viaPhone, setViaPhone] = useState(false); // the current call runs on the employee's mobile
  const [provider, setProvider] = useState(null); // { name, label, live, capabilities }
  const [agentPhoneSet, setAgentPhoneSet] = useState(true);

  const socketRef = useRef(null);
  const socketIdRef = useRef(null);
  const linkRef = useRef(null);
  const recRef = useRef(null); // { callId, recorder }
  const stopRingRef = useRef(null);
  const listeners = useRef(new Map());
  const userRef = useRef(user);
  userRef.current = user;
  const incomingRef = useRef(null);
  incomingRef.current = incoming;
  const viaPhoneRef = useRef(false);
  viaPhoneRef.current = viaPhone;

  const stopRing = () => { stopRingRef.current?.(); stopRingRef.current = null; };

  const addPending = useCallback(call => {
    if (call?.dispositionStatus !== 'awaiting_disposition' || call.employeeId !== userRef.current?.id) return;
    setPending(list => (list.some(c => c.id === call.id) ? list : [...list, call]));
  }, []);

  /** Stop the audio link and upload the recording of the leg that just ended. */
  const teardown = useCallback(async (endedCall) => {
    linkRef.current?.close();
    linkRef.current = null;
    setRemoteStream(null);
    setMuted(false);
    const rec = recRef.current;
    recRef.current = null;
    if (rec && endedCall && rec.callId === endedCall.id && endedCall.answeredAt) {
      const blob = await rec.recorder.stop();
      if (blob && blob.size > 0) {
        try { await callsApi.uploadRecording(endedCall.id, blob); }
        catch (e) { toast(`The call recording could not be saved: ${errorMessage(e)}`, 'error'); }
      }
    } else rec?.recorder.stop();
  }, [toast]);

  const startAudio = useCallback(async call => {
    const socket = socketRef.current;
    const link = createLink({
      role: 'offerer', callId: call.id,
      send: msg => socket.emit('rtc:signal', msg),
      onRemoteStream: stream => { setRemoteStream(stream); recRef.current?.recorder.addRemote(stream); },
    });
    linkRef.current = link;
    try {
      const mic = await link.start();
      setMicSilent(mic.silent);
      const recorder = createRecorder(mic.stream);
      if (recorder) recRef.current = { callId: call.id, recorder };
    } catch (e) {
      toast(`Audio could not start: ${e.message}`, 'error');
    }
  }, [toast]);

  // ── Socket lifecycle ──
  useEffect(() => {
    if (!user) return undefined;
    const socket = io({ path: '/socket.io', withCredentials: true, transports: ['websocket', 'polling'] });
    socketRef.current = socket;

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('hello', ({ socketId: sid, live, iceServers }) => {
      setIceServers(iceServers);
      socketIdRef.current = sid; setSocketId(sid);
      if (live?.viaPhone) {
        setViaPhone(true); setCurrent(live.call);
        if (live.phase === 'connected') setPhase('connected');
        else if (live.call.direction === 'inbound') { setIncoming({ call: live.call, viaPhone: true }); setPhase('incoming'); }
        else setPhase('dialing');
      } else if (live?.phase === 'ringing' && (live.call.direction === 'inbound' || live.call.transferredFromCallId)) {
        setIncoming({ call: live.call }); setPhase('incoming');
      } else if (live?.phase === 'connected') { setCurrent(live.call); setPhase('elsewhere'); }
    });

    socket.on('call:incoming', ({ call, transferredBy, viaPhone: onPhone }) => {
      setIncoming({ call, transferredBy, viaPhone: !!onPhone }); setCurrent(call); setPhase('incoming');
      setViaPhone(!!onPhone);
      stopRing(); if (!onPhone) stopRingRef.current = ringTone();
      if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
        try { new Notification('Incoming call', { body: call.leadName || call.customerPhone }); } catch { /* ignore */ }
      }
    });
    socket.on('call:canceled', ({ callId, reason }) => {
      if (incomingRef.current?.call.id !== callId) return;
      stopRing(); setIncoming(null); setPhase('idle'); setCurrent(null); setViaPhone(false);
      if (reason === 'caller_hung_up') toast('The caller hung up');
      else if (reason === 'timeout') toast('Missed: the call moved to the next person');
    });
    // The provider rang the employee's mobile for an outbound call.
    socket.on('call:provider', ({ call }) => { setViaPhone(true); setCurrent(call); setPhase('dialing'); });
    socket.on('call:connected', ({ call, socketId: audioSocket, provider: via }) => {
      stopRing(); setIncoming(null); setCurrent(call);
      if (via && via !== 'simulator') { setViaPhone(true); setPhase('connected'); }
      else if (audioSocket === socketIdRef.current) { setPhase('connected'); startAudio(call); }
      else setPhase('elsewhere');
    });
    socket.on('call:ended', ({ call, reason, message }) => {
      stopRing(); setIncoming(null);
      teardown(call);
      setPhase('idle'); setCurrent(null); setViaPhone(false);
      if (reason !== 'provider_refused') addPending(call);
      if (reason === 'provider_refused') { void message; /* the dial request already showed Exotel's message */ }
      else if (reason === 'transferred') toast('Call transferred');
      else if (reason === 'customer_hangup') toast('The customer hung up');
      else if (reason === 'no_answer') toast('No answer');
      else if (reason === 'rejected') toast('The customer declined the call');
      else if (reason === 'agent_unanswered') toast('Your mobile was not answered, so the customer was not called', 'error');
    });
    socket.on('rtc:signal', ({ callId, data }) => { if (linkRef.current) linkRef.current.signal(data).catch(() => {}); void callId; });
    socket.on('presence:update', p => {
      if (p.userId === userRef.current?.id) patchUser({ agentStatus: p.agentStatus });
      listeners.current.get('presence:update')?.forEach(fn => fn(p));
    });
    socket.on('call:activity', c => listeners.current.get('call:activity')?.forEach(fn => fn(c)));
    socket.on('call:analysed', c => listeners.current.get('call:analysed')?.forEach(fn => fn(c)));
    socket.on('notification:new', n => listeners.current.get('notification:new')?.forEach(fn => fn(n)));
    socket.on('followup:created', f => {
      toast(`Missed call${f.leadName ? ` from ${f.leadName}` : ''}. A call-back follow-up was added for you.`);
      listeners.current.get('followup:created')?.forEach(fn => fn(f));
    });

    callsApi.softphone().then(d => {
      setPending(d.pending);
      if (d.provider) setProvider(d.provider);
      if (d.agentPhoneSet !== undefined) setAgentPhoneSet(d.agentPhoneSet);
    }).catch(() => {});
    callsApi.dispositions().then(d => setDispositions(d.dispositions)).catch(() => {});

    return () => { socket.close(); socketRef.current = null; stopRing(); linkRef.current?.close(); recRef.current?.recorder.stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Warn before closing the tab mid-call: the call would end.
  useEffect(() => {
    if (phase !== 'connected' || viaPhone) return undefined;
    const h = e => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [phase, viaPhone]);

  // ── Actions ──
  const dial = useCallback(async ({ leadId, phone }) => {
    if (pending.length) { toast('File the disposition for your last call first', 'error'); return; }
    try {
      const { call } = await callsApi.dial({ leadId, phone, socketId: socketIdRef.current });
      setViaPhone(!!call.provider && call.provider !== 'simulator');
      setCurrent(call); setPhase('dialing');
    } catch (e) { toast(errorMessage(e), 'error'); }
  }, [pending.length, toast]);

  const emit = (event, data) => new Promise(resolve => socketRef.current?.emit(event, data, resolve));
  const accept = useCallback(async () => {
    if (!incoming) return;
    stopRing();
    const r = await emit('call:accept', { callId: incoming.call.id });
    if (!r?.ok) { toast(r?.message || 'This call is no longer ringing', 'error'); setIncoming(null); setPhase('idle'); }
  }, [incoming, toast]);
  const reject = useCallback(async () => {
    if (!incoming) return;
    stopRing();
    await emit('call:reject', { callId: incoming.call.id });
    setIncoming(null); setPhase('idle'); setCurrent(null);
  }, [incoming]);
  const hangup = useCallback(async () => {
    if (!current) return;
    if (!viaPhoneRef.current) { emit('call:hangup', { callId: current.id }); return; }
    // Carrier call: ask the provider to drop both legs; the status callback then ends it here.
    try { await callsApi.hangup(current.id); toast('Hanging up…'); }
    catch (e) { toast(errorMessage(e), 'error'); }
  }, [current, toast]);
  const transfer = useCallback(async extension => {
    if (!current) return false;
    try { const r = await callsApi.transfer(current.id, extension); toast(`Transferred to ${r.target.name}, ext ${r.target.extension}`); return true; }
    catch (e) { toast(errorMessage(e), 'error'); return false; }
  }, [current, toast]);
  const toggleMute = useCallback(() => setMuted(m => { linkRef.current?.setMuted(!m); return !m; }), []);

  const submitDisposition = useCallback(async (callId, body) => {
    const r = await callsApi.dispose(callId, body);
    setPending(list => list.filter(c => c.id !== callId));
    return r;
  }, []);

  /** Subscribe to live events ('presence:update', 'call:activity', 'call:analysed', 'followup:created'). Returns unsubscribe. */
  const subscribe = useCallback((event, fn) => {
    if (!listeners.current.has(event)) listeners.current.set(event, new Set());
    listeners.current.get(event).add(fn);
    return () => listeners.current.get(event)?.delete(fn);
  }, []);

  const value = useMemo(() => ({
    connected, socketId, phase, current, incoming, pending, dispositions, muted, micSilent, remoteStream,
    viaPhone, provider, agentPhoneSet, live: !!provider?.live,
    busy: phase !== 'idle' || pending.length > 0,
    dial, accept, reject, hangup, transfer, toggleMute, submitDisposition, subscribe,
  }), [connected, socketId, phase, current, incoming, pending, dispositions, muted, micSilent, remoteStream, viaPhone, provider, agentPhoneSet, dial, accept, reject, hangup, transfer, toggleMute, submitDisposition, subscribe]);

  return <SoftphoneContext.Provider value={value}>{children}</SoftphoneContext.Provider>;
}
