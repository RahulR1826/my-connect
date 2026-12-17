// Notification inbox in the top bar: follow-ups coming due, leads assigned, missed calls and callbacks customers asked ARIA for.
// New items arrive over the live connection; a quiet refresh every minute covers a dropped connection.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CalendarCheck, CalendarClock, ClipboardList, PhoneCall, PhoneMissed, UserCheck } from 'lucide-react';
import { notifications as api } from './api';
import { relative } from './format';
import { useSoftphone } from './softphone/SoftphoneContext';

const ICON = { follow_up_due: CalendarClock, leads_assigned: ClipboardList, missed_call: PhoneMissed, callback_request: PhoneCall, lead_handover: UserCheck, welcome_back: CalendarCheck };

export default function NotificationBell() {
  const navigate = useNavigate();
  const { subscribe } = useSoftphone();
  const [open, setOpen] = useState(false);
  const [inbox, setInbox] = useState({ notifications: [], unread: 0 });
  const [failed, setFailed] = useState(false);
  const wrap = useRef(null);
  const button = useRef(null);

  const load = useCallback(() => api.list().then(d => { setInbox(d); setFailed(false); }).catch(() => setFailed(true)), []);

  useEffect(() => {
    void load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => subscribe('notification:new', ({ notification }) => {
    if (!notification) return;
    setInbox(s => (s.notifications.some(n => n.id === notification.id) ? s
      : { notifications: [notification, ...s.notifications].slice(0, 30), unread: s.unread + 1 }));
  }), [subscribe]);

  // Close on Escape (focus back to the bell) or a click outside.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = e => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    const onDown = e => { if (!wrap.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [open]);

  const toggle = () => { setOpen(o => !o); if (!open) void load(); };

  const openItem = async n => {
    setOpen(false);
    if (!n.read) {
      setInbox(s => ({ notifications: s.notifications.map(x => (x.id === n.id ? { ...x, read: true } : x)), unread: Math.max(0, s.unread - 1) }));
      api.read(n.id).catch(() => {});
    }
    if (n.link) navigate(n.link);
  };

  const readAll = async () => {
    const prev = inbox;
    setInbox(s => ({ notifications: s.notifications.map(x => ({ ...x, read: true })), unread: 0 }));
    try { await api.readAll(); } catch { setInbox(prev); }
  };

  const count = inbox.unread;
  return (
    <div className="mc-bell-wrap" ref={wrap}>
      <button ref={button} type="button" className="mc-bell" aria-haspopup="dialog" aria-expanded={open} onClick={toggle}
        aria-label={count ? `Notifications, ${count} unread` : 'Notifications'} title="Notifications">
        <Bell size={17} />
        {count > 0 && <span className="mc-bell-count" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
      </button>
      {open && (
        <div className="mc-bell-panel" role="dialog" aria-label="Notifications">
          <div className="mc-bell-head">
            <b>Notifications</b>
            {count > 0 && <button type="button" className="mc-bell-readall" onClick={readAll}>Mark all as read</button>}
          </div>
          {failed && inbox.notifications.length === 0 ? (
            <p className="mc-bell-empty">Notifications could not be loaded. <button type="button" className="mc-bell-readall" onClick={load}>Try again</button></p>
          ) : inbox.notifications.length === 0 ? (
            <p className="mc-bell-empty">You're all caught up. Follow-ups coming due, new leads and missed calls will show here.</p>
          ) : (
            <ul className="mc-bell-list">
              {inbox.notifications.map(n => {
                const Icon = ICON[n.kind] || Bell;
                return (
                  <li key={n.id}>
                    <button type="button" className={`mc-bell-item ${n.read ? '' : 'is-unread'}`} onClick={() => openItem(n)}>
                      <span className={`mc-bell-icon mc-bell-icon-${n.kind}`}><Icon size={15} /></span>
                      <span className="mc-bell-text">
                        <b>{n.title}</b>
                        {n.body && <span>{n.body}</span>}
                        <small>{relative(n.createdAt)}</small>
                      </span>
                      {!n.read && <i className="mc-bell-dot" aria-label="Unread" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
