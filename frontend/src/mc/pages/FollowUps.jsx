import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, Check, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { crm } from '../api';
import { dateTime, dueLabel, phone, toLocalInput } from '../format';
import { Badge, Button, Empty, ErrorNote, Ext, Field, FormModal, Loading, PageHeader, Pager, PriorityBadge, useLoad, useToast } from '../ui';

const TABS = [
  ['overdue', 'Overdue', { range: 'overdue' }],
  ['today', 'Today', { range: 'today', status: 'pending' }],
  ['upcoming', 'Upcoming', { range: 'upcoming' }],
  ['completed', 'Done', { status: 'completed' }],
  ['missed', 'Missed', { status: 'missed' }],
];
const PAGE_SIZE = 50;

export default function FollowUps() {
  const { user } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('overdue');
  const [page, setPage] = useState(1);
  const params = TABS.find(t => t[0] === tab)[2];
  const { data, error, loading, reload } = useLoad(() => crm.followUps({ ...params, page, pageSize: PAGE_SIZE }), [tab, page]);
  const [modal, setModal] = useState(null);
  const s = data?.summary;
  const counts = s ? { overdue: s.overdue, today: s.dueToday, completed: s.completed, missed: s.missed } : {};
  const isManager = user.role !== 'employee';

  return (
    <>
      <PageHeader title="Follow-ups" description={isManager ? 'Callbacks promised to customers by your people. A follow-up still pending a day after its time is marked missed.' : 'Callbacks you promised. A follow-up still pending a day after its time is marked missed.'} />
      {s && (
        <div className="mc-band" style={{ marginBottom: 18 }}>
          <div className={s.overdue ? 'is-alert' : ''}><small>Overdue</small><b>{s.overdue}</b><span>past their time</span></div>
          <div><small>Due today</small><b>{s.dueToday}</b><span>still to do</span></div>
          <div><small>Pending</small><b>{s.pending}</b><span>in total</span></div>
          <div className="is-good"><small>Done</small><b>{s.completed}</b><span>all time</span></div>
          <div className={s.missed ? 'is-alert' : ''}><small>Missed</small><b>{s.missed}</b><span>never called back</span></div>
        </div>
      )}
      <div className="mc-tabs" role="tablist">
        {TABS.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'is-active' : ''} onClick={() => { setTab(k); setPage(1); }}>{label}{counts[k] !== undefined && <span className="mc-count">{counts[k]}</span>}</button>)}
      </div>
      <section className="mc-panel">
        <ErrorNote error={error} onRetry={reload} />
        {!data && loading ? <Loading /> : data && data.items.length === 0 ? (
          <Empty title={{ overdue: 'Nothing overdue', today: 'Nothing left for today', upcoming: 'Nothing scheduled', completed: 'No completed follow-ups yet', missed: 'No missed follow-ups' }[tab]}>
            {tab === 'overdue' || tab === 'today' ? 'Every promised callback is on time.' : 'Schedule follow-ups from a lead\'s page.'}
          </Empty>
        ) : data && (
          <div className="mc-table-wrap" style={{ opacity: loading ? 0.6 : 1 }}>
            <table className="mc-table">
              <thead><tr><th>When</th><th>Lead</th><th>Purpose</th>{isManager && <th>Who calls</th>}<th>Priority</th><th /></tr></thead>
              <tbody>
                {data.items.map(f => (
                  <tr key={f.id}>
                    <td className="mc-nowrap" style={{ color: f.isOverdue ? 'var(--danger)' : undefined, fontWeight: f.isOverdue ? 500 : 400 }}>{f.status === 'pending' ? dueLabel(f.scheduledAt) : dateTime(f.scheduledAt)}</td>
                    <td><Link to={`/leads/${f.leadId}`} className="mc-cell-main" style={{ color: 'inherit' }}>{f.lead.name}</Link><div className="mc-cell-sub">{[phone(f.lead.phone), f.lead.company].filter(Boolean).join(', ')}</div></td>
                    <td>{f.purpose || <span className="mc-muted">—</span>}{f.outcome && <div className="mc-cell-sub">{f.outcome}</div>}</td>
                    {isManager && <td><span className="mc-row" style={{ gap: 6, flexWrap: 'nowrap' }}><span className="mc-nowrap">{f.employeeName}</span>{f.employeeExtension && <Ext>{f.employeeExtension}</Ext>}</span></td>}
                    <td><PriorityBadge priority={f.lead.priority} /></td>
                    <td className="num mc-nowrap">
                      {f.status === 'pending' ? (
                        <span className="mc-row" style={{ gap: 4, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                          <Button size="sm" onClick={() => setModal({ type: 'complete', f })}><Check size={14} />Done</Button>
                          <Button size="sm" variant="ghost" onClick={() => setModal({ type: 'reschedule', f })}><CalendarClock size={14} />Move</Button>
                          <Button size="sm" variant="ghost" aria-label="Cancel follow-up" title="Cancel follow-up" onClick={() => setModal({ type: 'cancel', f })}><X size={14} /></Button>
                        </span>
                      ) : <Badge kind={f.status}>{f.status === 'completed' ? 'Done' : 'Missed'}</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />}
      </section>
      {modal && <ActionModal {...modal} onClose={() => setModal(null)} onDone={msg => { setModal(null); toast(msg); reload(); }} />}
    </>
  );
}

function ActionModal({ type, f, onClose, onDone }) {
  const [outcome, setOutcome] = useState('');
  const [when, setWhen] = useState(() => { const d = new Date(Date.now() + 86400000); d.setHours(11, 0, 0, 0); return toLocalInput(d); });
  const cfg = {
    complete: { title: `Mark follow-up with ${f.lead.name} done`, submit: 'Mark done', body: { status: 'completed' }, msg: 'Follow-up marked done' },
    reschedule: { title: `Move follow-up with ${f.lead.name}`, submit: 'Move follow-up', body: {}, msg: 'Follow-up moved' },
    cancel: { title: `Cancel follow-up with ${f.lead.name}?`, submit: 'Cancel follow-up', body: { status: 'canceled' }, msg: 'Follow-up cancelled', danger: true },
  }[type];
  return (
    <FormModal title={cfg.title} submitLabel={cfg.submit} danger={cfg.danger} onClose={onClose}
      onSubmit={async () => {
        const body = { ...cfg.body };
        if (outcome) body.outcome = outcome;
        if (type === 'reschedule') body.scheduledAt = new Date(when).toISOString();
        await crm.updateFollowUp(f.id, body);
        onDone(cfg.msg);
      }}>
      {type === 'reschedule' && <Field label="New date and time"><input className="mc-input" type="datetime-local" required min={toLocalInput(new Date())} value={when} onChange={e => setWhen(e.target.value)} /></Field>}
      <Field label={type === 'complete' ? 'What happened? (optional)' : 'Reason (optional)'}>
        <textarea className="mc-textarea" style={{ minHeight: 70 }} maxLength={1000} value={outcome} onChange={e => setOutcome(e.target.value)} />
      </Field>
    </FormModal>
  );
}
