// Customer phone simulator: plays the customer's handset so a full call can be
// demonstrated without a phone line. Open it in a second tab or on another device.
// It dials the central incoming number (optionally keying an extension) and
// receives click-to-call calls, which show the central outgoing number as caller ID.
import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { Delete, Mic, MicOff, Phone, PhoneIncoming, PhoneOff, Smartphone } from 'lucide-react';
import { auth } from '../api';
import { duration, phone as fmt } from '../format';
import { createLink, ringTone, setIceServers } from '../softphone/media';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];
const STORE = 'myconnect.handset';

export default function CustomerPhone() {
  const saved = (() => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } })();
  const [number, setNumber] = useState(saved.phone || '');
  const [anyNumber, setAnyNumber] = useState(saved.anyNumber ?? true);
  const [handset, setHandset] = useState(null); // registered { phone, anyNumber }
  const [online, setOnline] = useState(false);
  const [sb, setSb] = useState(null);
  const [screen, setScreen] = useState('setup'); // setup | home | menu | calling | incoming | live | ended
  const [digits, setDigits] = useState('');
  const [callId, setCallId] = useState(null);
  const [status, setStatus] = useState('');
  const [agent, setAgent] = useState(null);
  const [connectedAt, setConnectedAt] = useState(null);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState('');
  const [silentMic, setSilentMic] = useState(false);
  const [now, setNow] = useState(Date.now());

  const socketRef = useRef(null);
  const linkRef = useRef(null);
  const audioRef = useRef(null);
  const stopRing = useRef(null);
  const callIdRef = useRef(null);
  const queued = useRef([]);
  const menuTimer = useRef(null);
  const [menu, setMenu] = useState(null); // the call menu being played: { greeting, options }
  callIdRef.current = callId;

  useEffect(() => { auth.switchboard().then(setSb).catch(() => {}); }, []);
  useEffect(() => { if (screen !== 'live') return undefined; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [screen]);

  const closeLink = () => { linkRef.current?.close(); linkRef.current = null; queued.current = []; if (audioRef.current) audioRef.current.srcObject = null; setMuted(false); };
  const ringOff = () => { stopRing.current?.(); stopRing.current = null; };

  useEffect(() => {
    const s = io('/customer', { path: '/socket.io', transports: ['websocket', 'polling'] });
    socketRef.current = s;
    s.on('rtc:config', ({ iceServers } = {}) => setIceServers(iceServers));
    s.on('connect', () => {
      setOnline(true);
      // Re-register after a reconnect.
      const h = (() => { try { return JSON.parse(localStorage.getItem(STORE)); } catch { return null; } })();
      if (h?.registered) s.emit('handset:register', { phone: h.phone, anyNumber: h.anyNumber }, r => { if (r?.ok) { setHandset(r.handset); setScreen(x => (x === 'setup' ? 'home' : x)); } });
    });
    s.on('disconnect', () => setOnline(false));
    s.on('call:incoming', ({ callId: id, from }) => {
      if (callIdRef.current) return;
      setCallId(id); setStatus(`From ${fmt(from)}`); setScreen('incoming');
      ringOff(); stopRing.current = ringTone();
    });
    s.on('call:canceled', ({ callId: id }) => {
      if (callIdRef.current !== id) return;
      ringOff(); setCallId(null); setStatus('Missed call'); setScreen('ended');
    });
    s.on('call:status', ({ message }) => setStatus(message));
    s.on('call:connected', async ({ callId: id, agentName, extension }) => {
      ringOff();
      setCallId(id); setAgent({ name: agentName, extension }); setConnectedAt(Date.now()); setStatus(''); setScreen('live');
      closeLink();
      const link = createLink({
        role: 'answerer', callId: id,
        send: msg => s.emit('rtc:signal', msg),
        onRemoteStream: stream => { if (audioRef.current) audioRef.current.srcObject = stream; },
      });
      linkRef.current = link;
      const mic = await link.start();
      setSilentMic(mic.silent);
      for (const m of queued.current.splice(0)) link.signal(m).catch(() => {});
    });
    s.on('call:transferring', ({ callId: id, message }) => {
      closeLink(); setCallId(id); setAgent(null); setStatus(message); setScreen('calling');
    });
    s.on('rtc:signal', ({ data }) => {
      if (linkRef.current) linkRef.current.signal(data).catch(() => {});
      else queued.current.push(data);
    });
    s.on('call:ended', ({ message }) => {
      ringOff(); closeLink(); setCallId(null); setStatus(message || 'Call ended'); setScreen('ended');
    });
    return () => { s.close(); ringOff(); closeLink(); try { window.speechSynthesis?.cancel(); } catch { /* ignore */ } clearTimeout(menuTimer.current); };
  }, []);

  const emit = (ev, data) => new Promise(r => socketRef.current.emit(ev, data, r));

  const register = async e => {
    e.preventDefault();
    setError('');
    const r = await emit('handset:register', { phone: number, anyNumber });
    if (!r?.ok) { setError(r?.message || 'Could not set this number'); return; }
    setHandset(r.handset); setNumber(r.handset.phone); setScreen('home');
    localStorage.setItem(STORE, JSON.stringify({ phone: r.handset.phone, anyNumber, registered: true }));
  };
  const speak = text => {
    try { window.speechSynthesis?.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'en-IN'; u.rate = 1; window.speechSynthesis?.speak(u); } catch { /* no speech: the text is on screen */ }
  };
  const hush = () => { try { window.speechSynthesis?.cancel(); } catch { /* ignore */ } clearTimeout(menuTimer.current); };
  const placeCall = async ({ extension = '', menuKey } = {}) => {
    hush();
    setError('');
    const r = await emit('customer:dial', menuKey ? { menuKey } : { extension });
    if (!r?.ok) { setError(r?.message || 'The call could not be placed'); setScreen('home'); return; }
    const opt = menuKey && menu?.options.find(o => o.key === menuKey);
    setCallId(r.callId);
    setStatus(opt ? `You pressed ${opt.key}. Connecting you to ${opt.label}…` : extension ? `Dialling extension ${extension}…` : 'Connecting you to the next available person…');
    setScreen('calling');
  };
  const dial = async () => {
    if (digits) return placeCall({ extension: digits });
    // Like a real line: the call menu plays first ("Press 1 for Sakas…"). Pressing nothing connects as usual.
    const fresh = await auth.switchboard().catch(() => sb);
    if (fresh) setSb(fresh);
    const m = fresh?.callMenu;
    if (!m?.enabled) return placeCall({});
    setMenu(m); setScreen('menu'); speak(m.greeting);
    clearTimeout(menuTimer.current);
    menuTimer.current = setTimeout(() => placeCall({}), 20000);
    return undefined;
  };
  const answer = async () => {
    ringOff();
    const r = await emit('customer:answer', { callId });
    if (!r?.ok) { setStatus(r?.message || 'The call is no longer ringing'); setCallId(null); setScreen('ended'); }
  };
  const hangup = () => { ringOff(); if (callId) emit('customer:hangup', { callId }); };
  const toggleMute = () => setMuted(m => { linkRef.current?.setMuted(!m); return !m; });

  return (
    <div className="mc-root mc-handset-page">
      <audio ref={audioRef} autoPlay />
      <div className="mc-handset-intro">
        <h1>Customer phone</h1>
        <p>This page plays the customer. Use it in a second tab or on another device to call MY CONNECT, or to receive a call from an employee.</p>
        {sb && <dl><dt>Customers call</dt><dd>{fmt(sb.incomingNumber)}</dd><dt>Employees call from</dt><dd>{fmt(sb.outgoingNumber)}</dd><dt>Extensions</dt><dd>{sb.extensions.from}–{sb.extensions.to}</dd></dl>}
      </div>

      <div className="mc-handset" aria-label="Simulated phone">
        <div className="mc-handset-bar"><span>{handset ? fmt(handset.phone) : 'No number'}</span><span className={`mc-dot ${online ? 'is-on' : ''}`} title={online ? 'Connected' : 'Offline'} aria-hidden="true" /><span className="mc-sr" role="status">{online ? 'Connected' : 'Offline'}</span></div>

        {screen === 'setup' && (
          <form className="mc-handset-screen" onSubmit={register}>
            <Smartphone size={28} className="mc-handset-icon" />
            <h2>Whose phone is this?</h2>
            <p>Enter the customer’s number. Use a lead’s number and the employee sees their name and history.</p>
            <input className="mc-handset-input" type="tel" name="handset-phone" autoComplete="off" inputMode="tel" required placeholder="+91 98765 43210" value={number} onChange={e => setNumber(e.target.value)} aria-label="This phone's number" />
            <label className="mc-handset-check"><input type="checkbox" checked={anyNumber} onChange={e => setAnyNumber(e.target.checked)} />Also ring for calls to any other number</label>
            {error && <p className="mc-handset-error" role="alert">{error}</p>}
            <button className="mc-handset-call" type="submit" disabled={!online}>Use this number</button>
          </form>
        )}

        {screen === 'home' && (
          <div className="mc-handset-screen">
            <p className="mc-handset-label">Calling {sb ? fmt(sb.incomingNumber) : 'the central number'}</p>
            <div className="mc-handset-digits" aria-live="polite">{digits || <span>Extension (optional)</span>}</div>
            <div className="mc-keypad">
              {KEYS.map(k => <button key={k} type="button" disabled={!/\d/.test(k)} onClick={() => setDigits(d => (d + k).slice(0, 6))}>{k}</button>)}
            </div>
            <div className="mc-handset-row">
              <span />
              <button className="mc-handset-call" type="button" onClick={dial} aria-label="Call"><Phone size={22} /></button>
              <button className="mc-handset-del" type="button" onClick={() => setDigits(d => d.slice(0, -1))} aria-label="Delete digit" disabled={!digits}><Delete size={20} /></button>
            </div>
            {error && <p className="mc-handset-error" role="alert">{error}</p>}
            <button className="mc-handset-link" type="button" onClick={() => { setScreen('setup'); localStorage.removeItem(STORE); }}>Change this phone’s number</button>
          </div>
        )}

        {screen === 'menu' && menu && (
          <div className="mc-handset-screen">
            <p className="mc-handset-label">Calling {sb ? fmt(sb.incomingNumber) : 'the central number'}</p>
            <p className="mc-handset-menu-text" aria-live="polite">{menu.greeting}</p>
            <div className="mc-keypad">
              {KEYS.map(k => {
                const opt = menu.options.find(o => o.key === k);
                return (
                  <button key={k} type="button" disabled={!opt} onClick={() => placeCall({ menuKey: k })} aria-label={opt ? `Press ${k} for ${opt.label}` : k}>
                    {k}{opt && <small className="mc-keypad-sub">{opt.label}</small>}
                  </button>
                );
              })}
            </div>
            <button className="mc-handset-link" type="button" onClick={() => placeCall({})}>Stay on the line</button>
            <div className="mc-handset-row is-single"><button className="mc-handset-end" type="button" onClick={() => { hush(); setScreen('home'); }} aria-label="Hang up"><PhoneOff size={22} /></button></div>
          </div>
        )}

        {screen === 'incoming' && (
          <div className="mc-handset-screen is-centered">
            <PhoneIncoming size={30} className="mc-handset-icon is-ringing" />
            <p className="mc-handset-label">Incoming call</p>
            <h2 className="mc-handset-big">{status.replace('From ', '')}</h2>
            <p>MY CONNECT central outgoing number</p>
            <div className="mc-handset-row is-pair">
              <button className="mc-handset-end" type="button" onClick={hangup} aria-label="Decline"><PhoneOff size={22} /></button>
              <button className="mc-handset-call" type="button" onClick={answer} aria-label="Answer"><Phone size={22} /></button>
            </div>
          </div>
        )}

        {screen === 'calling' && (
          <div className="mc-handset-screen is-centered">
            <p className="mc-handset-label">Calling</p>
            <h2 className="mc-handset-big">{sb ? fmt(sb.incomingNumber) : ''}</h2>
            <p aria-live="polite">{status}</p>
            <div className="mc-handset-row is-single"><button className="mc-handset-end" type="button" onClick={hangup} aria-label="Hang up"><PhoneOff size={22} /></button></div>
          </div>
        )}

        {screen === 'live' && (
          <div className="mc-handset-screen is-centered">
            <p className="mc-handset-label">{duration((now - (connectedAt || now)) / 1000)}</p>
            <h2 className="mc-handset-big">{agent?.name || 'MY CONNECT'}</h2>
            <p>{agent?.extension ? `Extension ${agent.extension}` : ''}</p>
            <p className="mc-handset-note">This call is recorded for quality.</p>
            {silentMic && <p className="mc-handset-error">No microphone found: the employee can’t hear you.</p>}
            <div className="mc-handset-row is-pair">
              <button className={`mc-handset-mute ${muted ? 'is-on' : ''}`} type="button" onClick={toggleMute} aria-pressed={muted} aria-label={muted ? 'Unmute' : 'Mute'}>{muted ? <MicOff size={20} /> : <Mic size={20} />}</button>
              <button className="mc-handset-end" type="button" onClick={hangup} aria-label="Hang up"><PhoneOff size={22} /></button>
            </div>
          </div>
        )}

        {screen === 'ended' && (
          <div className="mc-handset-screen is-centered">
            <PhoneOff size={28} className="mc-handset-icon" />
            <h2>{status || 'Call ended'}</h2>
            <button className="mc-handset-link" type="button" onClick={() => { setStatus(''); setDigits(''); setScreen('home'); }}>Back to the keypad</button>
          </div>
        )}
      </div>
    </div>
  );
}
