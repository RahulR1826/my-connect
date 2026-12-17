// Customer memory: the running brief for one customer, shown on the lead page and in the call panel so whoever
// talks to them next already knows the story. The three text lines are written by AI from call summaries and
// notes; owner, dates, outcomes and follow-ups come straight from the CRM.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bot, CalendarClock, History, RefreshCw, Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { crm, errorMessage } from './api';
import { date, dateTime, relative } from './format';
import { Button, Panel, useToast } from './ui';

const LINES = [
  ['wants', 'Wants'],
  ['problems', 'Problems told'],
  ['promised', 'We promised'],
];

export function useBrief(leadId) {
  const [brief, setBrief] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => {
    if (!leadId) return Promise.resolve();
    return crm.brief(leadId).then(d => { setBrief(d.brief); setError(null); }).catch(e => setError(errorMessage(e)));
  }, [leadId]);
  useEffect(() => { setBrief(null); load(); }, [load]);
  return { brief, error, reload: load, setBrief };
}

/** "Sakas's customer, on leave until 19 Dec" / "Your customer" / nothing. */
function OwnerLine({ brief }) {
  const { user } = useAuth();
  if (!brief.owner) return <p className="mc-brief-owner">No owner yet. Whoever takes this call becomes the first contact.</p>;
  if (brief.owner.id === user?.id) return <p className="mc-brief-owner">Your customer.</p>;
  return (
    <p className="mc-brief-owner">
      {brief.owner.name.split(' ')[0]}&rsquo;s customer{brief.owner.extension ? ` (ext ${brief.owner.extension})` : ''}
      {brief.owner.onLeaveUntil && <span className="mc-brief-leave">on leave until {date(brief.owner.onLeaveUntil)}</span>}
    </p>
  );
}

function Lines({ brief }) {
  const filled = LINES.filter(([k]) => brief[k]);
  if (!filled.length) {
    return <p className="mc-brief-empty">{brief.history.answered > 0
      ? (brief.pending ? 'The brief will appear once the last call has been summarised.' : 'Nothing noted yet about what this customer wants.')
      : 'No conversation with this customer yet. This is the first.'}</p>;
  }
  return (
    <dl className="mc-brief-lines">
      {filled.map(([k, label]) => (<div key={k}><dt>{label}</dt><dd>{brief[k]}</dd></div>))}
    </dl>
  );
}

function Facts({ brief }) {
  const last = brief.recentCalls.find(c => c.answered) || brief.recentCalls[0];
  const fu = brief.followUps[0];
  return (
    <ul className="mc-brief-facts">
      {fu && <li><CalendarClock size={13} /> Follow-up {dateTime(fu.scheduledAt)}{fu.employeeName ? `, ${fu.employeeName.split(' ')[0]}` : ''}: {fu.purpose}</li>}
      {last && <li><History size={13} /> Last call {date(last.startedAt)}, {last.by}{last.outcome ? `: ${last.outcome}` : last.answered ? '' : ', not answered'}</li>}
      <li className="mc-muted">{brief.history.calls} call{brief.history.calls === 1 ? '' : 's'}{brief.history.firstAt ? ` since ${date(brief.history.firstAt)}` : ''}</li>
    </ul>
  );
}

function Status({ brief }) {
  if (brief.pending) return <p className="mc-brief-status">Last call not added yet. It will be added automatically.</p>;
  if (brief.updatedAt) return <p className="mc-brief-status">Updated {relative(brief.updatedAt)}, from calls and notes.</p>;
  return null;
}

/** Compact version for the call panel (incoming, dialling, on a call). */
export function CallBrief({ leadId, showCalls = false }) {
  const { brief, error } = useBrief(leadId);
  const [open, setOpen] = useState(false);
  if (!leadId) return <div className="mc-brief is-compact"><p className="mc-brief-empty">New caller: no customer record yet.</p></div>;
  if (error) return <div className="mc-brief is-compact"><p className="mc-brief-empty">Customer brief unavailable.</p></div>;
  if (!brief) return <div className="mc-brief is-compact"><p className="mc-brief-empty">Loading customer brief…</p></div>;
  return (
    <section className="mc-brief is-compact" aria-label="Customer brief">
      <div className="mc-brief-head"><Sparkles size={13} /><span>Customer brief</span></div>
      <OwnerLine brief={brief} />
      <Lines brief={brief} />
      <Facts brief={brief} />
      {showCalls && brief.recentCalls.some(c => c.summary) && (
        <>
          <button type="button" className="mc-brief-toggle" aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Hide recent calls' : 'Show recent calls'}</button>
          {open && <RecentCalls brief={brief} />}
        </>
      )}
      <Status brief={brief} />
    </section>
  );
}

function RecentCalls({ brief }) {
  return (
    <ol className="mc-brief-calls">
      {brief.recentCalls.map(c => (
        <li key={c.id}>
          <div className="mc-brief-call-head">{c.aria && <Bot size={13} />}<b>{date(c.startedAt)}</b> {c.by}{c.outcome ? `, ${c.outcome}` : c.answered ? '' : ', not answered'}</div>
          {c.summary && <p>{c.summary}</p>}
        </li>
      ))}
    </ol>
  );
}

/** Full version for the lead page. */
export function LeadBriefPanel({ leadId }) {
  const { brief, error, setBrief } = useBrief(leadId);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    setBusy(true);
    try {
      const d = await crm.refreshBrief(leadId);
      setBrief(d.brief);
      toast(d.outcome === 'updated' ? 'Customer brief updated' : d.outcome === 'pending' ? 'The AI could not update the brief right now. It will retry.' : 'The brief already includes every call and note', d.outcome === 'pending' ? 'error' : undefined);
    } catch (e) { toast(errorMessage(e), 'error'); }
    finally { setBusy(false); }
  };
  return (
    <Panel
      title="Customer brief"
      description="The story so far, so nobody asks this customer to repeat themselves. AI writes the three lines from call summaries and notes; dates, owner and follow-ups come from the CRM."
      actions={<Button size="sm" onClick={refresh} loading={busy} disabled={!brief}><RefreshCw size={14} />Update now</Button>}
    >
      {error ? <p className="mc-brief-empty">{error}</p> : !brief ? <p className="mc-brief-empty">Loading…</p> : (
        <div className="mc-brief">
          <OwnerLine brief={brief} />
          <Lines brief={brief} />
          <Facts brief={brief} />
          {brief.recentCalls.length > 0 && <><h4 className="mc-brief-sub">Recent calls</h4><RecentCalls brief={brief} /></>}
          <Status brief={brief} />
          <p className="mc-brief-status"><Link to="/calls">All calls and recordings</Link></p>
        </div>
      )}
    </Panel>
  );
}
