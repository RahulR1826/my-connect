import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRightLeft, Mic, MicOff, Phone, PhoneIncoming, PhoneOff, PhoneOutgoing, Smartphone, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { org } from '../api';
import { duration, phone } from '../format';
import { Button } from '../ui';
import { useSoftphone } from './SoftphoneContext';
import { CallBrief } from '../CustomerBrief';

function useTicker(fromIso) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!fromIso) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [fromIso]);
  return fromIso ? Math.max(0, (now - new Date(fromIso).getTime()) / 1000) : 0;
}

const who = c => c?.leadName || 'Unknown caller';

/** Docked softphone, bottom right of every staff screen. */
export default function SoftphoneDock() {
  const sp = useSoftphone();
  const { phase, current, incoming } = sp;
  const audioRef = useRef(null);

  useEffect(() => {
    if (audioRef.current) audioRef.current.srcObject = sp.remoteStream || null;
  }, [sp.remoteStream]);

  return (
    <div className="mc-dock" aria-live="polite">
      <audio ref={audioRef} autoPlay />
      {phase === 'incoming' && incoming && <Incoming incoming={incoming} />}
      {phase === 'dialing' && current && <Dialing call={current} />}
      {phase === 'connected' && current && <OnCall call={current} />}
      {phase === 'elsewhere' && current && (
        <div className="mc-dock-card"><div className="mc-dock-head"><Phone size={16} /><span>On a call in another tab</span></div><p className="mc-dock-sub">{who(current)}, {phone(current.customerPhone)}</p></div>
      )}
      {phase === 'idle' && <Idle />}
    </div>
  );
}

function Idle() {
  const sp = useSoftphone();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [number, setNumber] = useState('');
  if (!open) {
    return (
      <button className="mc-dock-pill" onClick={() => setOpen(true)} title="Open the dial pad">
        <span className={`mc-dot ${sp.connected ? 'is-on' : ''}`} />
        <Phone size={15} />
        <span>Ext {user.extension}</span>
        <span className="mc-muted">{!sp.connected ? 'Connecting…' : sp.live ? (sp.agentPhoneSet ? 'Live calls on your mobile' : 'Add your mobile to call') : 'Simulator ready'}</span>
      </button>
    );
  }
  return (
    <form className="mc-dock-card" onSubmit={e => { e.preventDefault(); if (number.trim()) { sp.dial({ phone: number.trim() }); setNumber(''); setOpen(false); } }}>
      <div className="mc-dock-head"><Phone size={16} /><span>Dial a number</span><button type="button" className="mc-x" aria-label="Close dial pad" onClick={() => setOpen(false)}><X size={16} /></button></div>
      <input className="mc-input" autoFocus inputMode="tel" placeholder="+91 98765 43210" value={number} onChange={e => setNumber(e.target.value)} aria-label="Phone number" />
      <p className="mc-dock-sub">{sp.live
        ? 'Live call: your mobile rings first. Answer it and the customer is dialled from the central outgoing number.'
        : 'Simulator: the call runs between browsers, not over the phone network.'} To call a lead, use the call button on the lead.</p>
      {sp.live && !sp.agentPhoneSet && <p className="mc-dock-warn">Your mobile number is not set. <Link to="/account">Add it on your account page</Link>.</p>}
      <Button type="submit" variant="primary" block disabled={!sp.connected || !number.trim()}><PhoneOutgoing size={15} />Call</Button>
    </form>
  );
}

function Incoming({ incoming }) {
  const sp = useSoftphone();
  const c = incoming.call;
  const route = incoming.transferredBy ? `Transferred by ${incoming.transferredBy}`
    : c.menuKey ? `Caller pressed ${c.menuKey} for ${c.menuLabel}`
    : c.dialedExtension ? `Caller dialled your extension ${c.dialedExtension}` : 'Routed to you by round-robin';
  return (
    <div className="mc-dock-card is-ringing" role="alertdialog" aria-label="Incoming call">
      <div className="mc-dock-head"><PhoneIncoming size={16} /><span>Incoming call</span></div>
      <div className="mc-dock-who">{who(c)}</div>
      <div className="mc-dock-num">{phone(c.customerPhone)}{c.leadCompany ? `, ${c.leadCompany}` : ''}</div>
      <p className="mc-dock-sub">{route}. Via central number {phone(c.centralNumber)}.</p>
      <CallBrief leadId={c.leadId} />
      {incoming.viaPhone ? (
        <p className="mc-dock-sub"><Smartphone size={14} style={{ verticalAlign: -2 }} /> Your mobile is ringing. Answer the call on your phone.</p>
      ) : (
        <div className="mc-dock-actions">
          <Button variant="primary" onClick={sp.accept} autoFocus><Phone size={15} />Answer</Button>
          <Button variant="danger" onClick={sp.reject}><PhoneOff size={15} />Decline</Button>
        </div>
      )}
    </div>
  );
}

function Dialing({ call }) {
  const sp = useSoftphone();
  const ringFor = useTicker(call.startedAt);
  return (
    <div className="mc-dock-card">
      <div className="mc-dock-head"><PhoneOutgoing size={16} /><span>{sp.viaPhone ? 'Live call' : 'Calling…'} {Math.floor(ringFor)}s</span></div>
      <div className="mc-dock-who">{who(call)}</div>
      <div className="mc-dock-num">{phone(call.customerPhone)}</div>
      {sp.viaPhone && <p className="mc-dock-sub"><Smartphone size={14} style={{ verticalAlign: -2 }} /> {call.status === 'initiated' ? 'Asking Exotel to place the call…' : 'Your mobile is ringing. Answer it and Exotel then calls the customer.'}</p>}
      <p className="mc-dock-sub">Caller ID shown to the customer: {phone(call.centralNumber)} (central outgoing).</p>
      <CallBrief leadId={call.leadId} />
      <div className="mc-dock-actions"><Button variant="danger" block onClick={sp.hangup}><PhoneOff size={15} />Cancel call</Button></div>
    </div>
  );
}

function OnCall({ call }) {
  const sp = useSoftphone();
  const talk = useTicker(call.answeredAt);
  const [transferOpen, setTransferOpen] = useState(false);
  return (
    <div className="mc-dock-card is-live">
      <div className="mc-dock-head">
        <Phone size={16} /><span>{call.direction === 'inbound' ? 'Incoming' : 'Outgoing'} call, {duration(talk)}</span>
        <span className="mc-rec" title={sp.viaPhone ? 'Exotel records the call. The recording is fetched after it ends.' : 'Every answered call is recorded automatically'}><i />Recording</span>
      </div>
      <div className="mc-dock-who">{call.leadId ? <Link to={`/leads/${call.leadId}`}>{who(call)}</Link> : who(call)}</div>
      <div className="mc-dock-num">{phone(call.customerPhone)}</div>
      {sp.viaPhone && <p className="mc-dock-sub"><Smartphone size={14} style={{ verticalAlign: -2 }} /> Talk on your mobile. Mute and transfer are not available on live Exotel calls.</p>}
      {!sp.viaPhone && sp.micSilent && <p className="mc-dock-warn">No microphone found. The customer can't hear you, but the call continues.</p>}
      <CallBrief leadId={call.leadId} showCalls />
      {transferOpen ? <TransferForm onDone={() => setTransferOpen(false)} /> : (
        <div className="mc-dock-actions">
          {!sp.viaPhone && <Button onClick={sp.toggleMute} aria-pressed={sp.muted}>{sp.muted ? <MicOff size={15} /> : <Mic size={15} />}{sp.muted ? 'Unmute' : 'Mute'}</Button>}
          {!sp.viaPhone && <Button onClick={() => setTransferOpen(true)}><ArrowRightLeft size={15} />Transfer</Button>}
          <Button variant="danger" onClick={sp.hangup}><PhoneOff size={15} />Hang up</Button>
        </div>
      )}
    </div>
  );
}

function TransferForm({ onDone }) {
  const sp = useSoftphone();
  const { user } = useAuth();
  const [ext, setExt] = useState('');
  const [people, setPeople] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    org.directory().then(d => setPeople(d.directory.filter(p => p.id !== user.id && p.agentStatus === 'available' && (!user.branchId || p.branchId === user.branchId)))).catch(() => {});
  }, [user.id, user.branchId]);
  const submit = async e => {
    e.preventDefault();
    setBusy(true);
    const ok = await sp.transfer(ext);
    setBusy(false);
    if (ok) onDone();
  };
  return (
    <form className="mc-stack" style={{ gap: 8 }} onSubmit={submit}>
      <label className="mc-field"><span>Transfer to extension</span>
        <input className="mc-input" list="mc-transfer-list" inputMode="numeric" required autoFocus value={ext} onChange={e => setExt(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="e.g. 1010" />
      </label>
      <datalist id="mc-transfer-list">{people.map(p => <option key={p.id} value={p.extension}>{p.name}</option>)}</datalist>
      {people.length > 0 && <p className="mc-dock-sub">Available now: {people.slice(0, 4).map(p => `${p.extension} ${p.name.split(' ')[0]}`).join(', ')}</p>}
      <div className="mc-dock-actions">
        <Button type="button" onClick={onDone}>Back</Button>
        <Button type="submit" variant="primary" loading={busy}>Transfer now</Button>
      </div>
    </form>
  );
}
