import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import {
  AudioLines, Building2, Disc3, FileBarChart, Gauge, PhoneCall, CalendarClock, ClipboardList, FileUp, LayoutDashboard, LogOut, Menu, Megaphone, Moon, Sun,
  PhoneIncoming, PhoneOutgoing, ScrollText, Settings2, ShieldCheck, Sparkles, Users, Waypoints,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { auth, errorMessage, telephony } from './api';
import { AGENT_LABEL, PROVIDER_LABEL, ROLE_LABEL, date, initials, phone } from './format';
import { Button, Field, FormModal, ToastProvider, useToast } from './ui';
import { SoftphoneProvider } from './softphone/SoftphoneContext';
import SoftphoneDock from './softphone/SoftphoneDock';
import DispositionGate from './softphone/DispositionModal';
import NotificationBell from './NotificationBell';

/** Navigation per role. Only built features appear; reports included. */
export function navFor(role) {
  const overview = { to: '/dashboard', label: role === 'employee' ? 'My day' : 'Overview', icon: LayoutDashboard };
  const leads = { to: '/leads', label: role === 'employee' ? 'My leads' : 'Leads', icon: ClipboardList };
  const followUps = { to: '/follow-ups', label: 'Follow-ups', icon: CalendarClock };
  const callLog = { to: '/calls', label: role === 'employee' ? 'My calls' : 'Calls', icon: PhoneCall };
  const recordings = { to: '/recordings', label: 'Recordings', icon: Disc3 };
  const reportsNav = { to: '/reports', label: role === 'employee' ? 'My reports' : 'Reports', icon: FileBarChart };
  const qualityNav = { to: '/quality', label: role === 'employee' ? 'My call quality' : 'Call quality', icon: Gauge };
  switch (role) {
    case 'super_admin':
      return [
        { items: [overview, leads, followUps, callLog, recordings, reportsNav, qualityNav] },
        { group: 'Organisation', items: [
          { to: '/branches', label: 'Branches', icon: Building2 },
          { to: '/people', label: 'People & extensions', icon: Users },
          { to: '/telephony', label: 'Central telephony', icon: Waypoints },
          { to: '/compliance', label: 'Compliance', icon: ShieldCheck },
          { to: '/audit', label: 'Audit log', icon: ScrollText },
        ] },
        { group: 'AI studio', items: [
          { to: '/ai/campaigns', label: 'AI campaigns', icon: Megaphone },
          { to: '/ai/voice', label: 'Voice agent', icon: AudioLines },
          { to: '/ai/insights', label: 'AI insights', icon: Sparkles },
        ] },
      ];
    case 'branch_admin':
      return [
        { items: [overview, leads, { to: '/leads/import', label: 'Import leads', icon: FileUp }, followUps, callLog, recordings, reportsNav, qualityNav] },
        { group: 'Branch', items: [
          { to: '/people', label: 'People & teams', icon: Users },
          { to: '/compliance', label: 'Compliance', icon: ShieldCheck },
          { to: '/audit', label: 'Audit log', icon: ScrollText },
        ] },
      ];
    case 'team_leader':
      return [{ items: [overview, leads, followUps, callLog, reportsNav, qualityNav, { to: '/people', label: 'My team', icon: Users }] }];
    default:
      return [{ items: [overview, leads, followUps, callLog, reportsNav, qualityNav] }];
  }
}

export default function AppShell() {
  return <ToastProvider><SoftphoneProvider><Shell /></SoftphoneProvider></ToastProvider>;
}

function Shell() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const reduce = useReducedMotion();
  useEffect(() => setOpen(false), [location.pathname]);

  const orgLabel = user.role === 'super_admin' ? 'All branches' : user.branch?.name;
  const subLabel = user.role === 'super_admin' ? 'Organisation-wide' : [user.team?.name, user.branch?.code].filter(Boolean).join(', ');

  return (
    <div className="mc-root mc-app">
      {open && <div className="mc-scrim" onClick={() => setOpen(false)} />}
      <aside className={`mc-side ${open ? 'is-open' : ''}`} aria-label="Main navigation">
        <Link to="/" className="mc-side-brand" aria-label="MY CONNECT home"><span className="mc-logo"><Waypoints size={17} /></span>MY CONNECT</Link>
        <div className="mc-side-org"><strong>{orgLabel}</strong>{subLabel}</div>
        <nav className="mc-nav">
          {navFor(user.role).map((section, i) => (
            <div key={i} style={{ display: 'contents' }}>
              {section.group && <div className="mc-nav-group">{section.group}</div>}
              {section.items.map(({ to, label, icon: Icon }) => (
                <NavLink key={to} to={to} className={({ isActive }) => (isNavActive(to, location.pathname, isActive) ? 'is-active' : '')}>
                  {({ isActive }) => (
                    <>
                      {isNavActive(to, location.pathname, isActive) && <motion.span layoutId="mc-nav-active" className="mc-nav-active" transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 40 }} />}
                      <Icon size={17} /><span>{label}</span>
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="mc-side-foot">
          <span className="mc-avatar">{initials(user.name)}</span>
          <div className="mc-who"><strong>{user.name}</strong><span>{ROLE_LABEL[user.role]}</span></div>
          <button title="Account settings" aria-label="Account settings" onClick={() => navigate('/account')}><Settings2 size={16} /></button>
          <button title="Sign out" aria-label="Sign out" onClick={async () => { await logout(); navigate('/login'); }}><LogOut size={16} /></button>
        </div>
      </aside>
      <div className="mc-main">
        <TrunkBar onMenu={() => setOpen(true)} />
        <main className="mc-content"><div key={location.pathname} className="mc-page-enter"><Outlet /></div></main>
      </div>
      <SoftphoneDock />
      <DispositionGate />
    </div>
  );
}

const isNavActive = (to, p, isActive) => (to === '/leads' ? p === '/leads' || (p.startsWith('/leads/') && p !== '/leads/import') : isActive);

/** Day or night console. The choice is remembered on this device, and it only applies inside the app:
 *  the attribute is removed when the app unmounts, so the public pages stay as designed. */
function useConsoleTheme() {
  const [dark, setDark] = useState(() => localStorage.getItem('mc-theme') === 'dark');
  useEffect(() => {
    const root = document.documentElement;
    if (dark) root.dataset.mcTheme = 'dark'; else delete root.dataset.mcTheme;
    return () => { delete root.dataset.mcTheme; };
  }, [dark]);
  const toggle = () => setDark(d => { localStorage.setItem('mc-theme', d ? 'light' : 'dark'); return !d; });
  return [dark, toggle];
}

/** "On leave": calls stop; the person's customers go to their team leader, who sees each customer's brief. */
function LeaveControl() {
  const { user, patchUser } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const [until, setUntil] = useState(today);
  const [busy, setBusy] = useState(false);

  const end = async () => {
    setBusy(true);
    try {
      const r = await auth.setLeave(null);
      patchUser({ leaveUntil: null });
      toast(r.customersCalled ? `Welcome back. ${r.customersCalled} of your customers called while you were away: see the bell.` : 'Welcome back. Set yourself Available to take calls.');
    } catch (e) { toast(errorMessage(e), 'error'); }
    finally { setBusy(false); }
  };
  const start = async () => {
    const r = await auth.setLeave(until);
    patchUser({ leaveUntil: r.leaveUntil, agentStatus: 'offline' });
    setOpen(false);
    toast(r.backup ? `You're on leave. ${r.backup} will take your customers' calls.` : "You're on leave. Your customers' calls go to the next free person in your branch.");
  };

  if (user.leaveUntil) return <Button size="sm" onClick={end} loading={busy}>End leave</Button>;
  return (
    <>
      <Button size="sm" className="mc-leave-btn" onClick={() => setOpen(true)} title="Going on leave? Your customers go to your team leader, with their customer brief.">Leave</Button>
      {open && (
        <FormModal title="Go on leave" submitLabel="Start leave" onClose={() => setOpen(false)} onSubmit={start}
          description="You won't be offered calls. Your customers stay yours: while you're away their calls go to your team leader, who sees each customer's brief. When you're back you'll see who called.">
          <Field label="Last day of leave"><input className="mc-input" type="date" min={today} required value={until} onChange={e => setUntil(e.target.value)} /></Field>
        </FormModal>
      )}
    </>
  );
}

function TrunkBar({ onMenu }) {
  const { user, patchUser } = useAuth();
  const toast = useToast();
  const [numbers, setNumbers] = useState(null);
  useEffect(() => { telephony.numbers().then(d => setNumbers(d.numbers)).catch(() => {}); }, []);

  const setStatus = async status => {
    const prev = user.agentStatus;
    patchUser({ agentStatus: status });
    try { await auth.setAgentStatus(status); toast(`You are now ${AGENT_LABEL[status].toLowerCase()}`); }
    catch (e) { patchUser({ agentStatus: prev }); toast(errorMessage(e), 'error'); }
  };
  const selfManaged = ['available', 'break', 'offline'].includes(user.agentStatus);
  const [dark, toggleDark] = useConsoleTheme();

  return (
    <header className="mc-trunk">
      <button className="mc-trunk-menu" aria-label="Open navigation" onClick={onMenu}><Menu size={20} /></button>
      <div className="mc-trunk-line" title="Customers call this number. Calls are routed to an extension.">
        <PhoneIncoming size={17} />
        <div><small>Central incoming</small><b>{numbers ? phone(numbers.incomingNumber) : '…'}</b></div>
      </div>
      <div className="mc-trunk-line" title="Every outbound call shows this caller ID, from every branch.">
        <PhoneOutgoing size={17} />
        <div><small>Central outgoing</small><b>{numbers ? phone(numbers.outgoingNumber) : '…'}</b></div>
      </div>
      {numbers && (numbers.live
        ? <div className="mc-trunk-provider" title="Calls go over the real phone network. Each call is billed by the provider."><span className="mc-mode mc-mode-live">Live</span>Real calls via {PROVIDER_LABEL[numbers.provider]}</div>
        : <div className="mc-trunk-provider" title="Calls run between browsers. No phone network is used."><span className="mc-mode">Simulator</span>No real phone calls</div>)}
      <button className="mc-theme-switch" aria-pressed={dark} onClick={toggleDark} title={dark ? 'Switch to the day console' : 'Switch to the night console'}>
        {dark ? <Sun size={16} /> : <Moon size={16} />}<span>{dark ? 'Day' : 'Night'}</span>
      </button>
      <NotificationBell />
      <div className="mc-trunk-me">
        <span className="mc-ext"><small>Your extension</small>{user.extension}</span>
        <span className={`mc-signal mc-signal-${user.agentStatus}`}><i /></span>
        {user.leaveUntil ? <span className="mc-leave-chip" title="No calls are offered to you. Your customers go to your team leader, with their customer brief.">On leave until {date(user.leaveUntil)}</span>
          : selfManaged ? (
          <select className="mc-select" style={{ width: 132, height: 32 }} aria-label="Your availability" value={user.agentStatus} onChange={e => setStatus(e.target.value)}>
            <option value="available">Available</option>
            <option value="break">On break</option>
            <option value="offline">Offline</option>
          </select>
        ) : <span className="mc-muted" style={{ fontSize: 13 }}>{AGENT_LABEL[user.agentStatus]}</span>}
        {['employee', 'team_leader'].includes(user.role) && <LeaveControl />}
      </div>
    </header>
  );
}
