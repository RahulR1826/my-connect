// Dashboard widgets: the CRM side (funnel, goal, going cold, sources, follow-ups, leads board)
// and the ERP side (workload, calls per hour, customer mood), plus the page's Export and Add menus.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BellOff, Check, ChevronDown, Download, Pencil, Plus, Shuffle, Upload, UserPlus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { crm, dashboard, org, reports as reportsApi } from './api';
import CallButton from './softphone/CallButton';
import { QaChip } from './CallInsights';
import { SOURCE_LABEL, STATUS_LABEL, dueLabel, initials, inr, num, rangeFor, time } from './format';
import { Button, Empty, ErrorNote, Field, FormModal, Loading, Panel, PriorityBadge, Signal, useLoad, useToast } from './ui';

const Seg = ({ value, options, onChange, label }) => (
  <div className="mc-seg mc-seg-sm" role="group" aria-label={label}>
    {options.map(([k, l]) => <button key={k} className={value === k ? 'is-active' : ''} aria-pressed={value === k} onClick={() => onChange(k)}>{l}</button>)}
  </div>
);

// ── Menus for the page header ───────────────────────────────────────────────
function Menu({ label, icon: Icon, children, primary }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = e => { if (e.type === 'keydown' ? e.key === 'Escape' : !ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  return (
    <div className="mc-menu" ref={ref}>
      <button type="button" className={`mc-btn ${primary ? 'mc-btn-primary' : ''}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon size={16} />{label}<ChevronDown size={15} className="mc-menu-caret" />
      </button>
      {open && <div className="mc-menu-pop" role="menu" onClick={e => { if (e.target.closest('a')) setOpen(false); }}>{children}</div>}
    </div>
  );
}

const EXPORTS = [['calls', 'Call log'], ['agents', 'Agent performance'], ['followups', 'Follow-ups'], ['leads', 'Leads']];

export function PageMenus({ range }) {
  const { user } = useAuth();
  const admin = user.role === 'super_admin' || user.role === 'branch_admin';
  const r = rangeFor(range);
  return (
    <>
      <Menu label="Export" icon={Download}>
        <div className="mc-menu-note">Reports for the selected period</div>
        {EXPORTS.map(([key, label]) => (
          <div key={key} className="mc-menu-row">
            <span>{label}</span>
            <a role="menuitem" href={reportsApi.downloadUrl(key, 'pdf', r)}>PDF</a>
            <a role="menuitem" href={reportsApi.downloadUrl(key, 'csv', r)}>CSV</a>
          </div>
        ))}
        <Link role="menuitem" to="/reports" className="mc-menu-item">All reports</Link>
      </Menu>
      <Menu label="Add new" icon={Plus} primary>
        <Link role="menuitem" to="/leads?new=1" className="mc-menu-item"><Plus size={15} />Add a lead</Link>
        {admin && <Link role="menuitem" to="/leads/import" className="mc-menu-item"><Upload size={15} />Import leads</Link>}
        {admin && <Link role="menuitem" to="/people?new=1" className="mc-menu-item"><UserPlus size={15} />Add a person</Link>}
      </Menu>
    </>
  );
}

// ── 1. Lead funnel ──────────────────────────────────────────────────────────
const REASON_LABEL = { not_interested: 'Not interested', wrong_number: 'Wrong number', dnd_requested: 'Do not call' };

export function LeadFunnel({ refreshKey }) {
  const [win, setWin] = useState('30d');
  const { data, error, loading } = useLoad(() => dashboard.funnel(win), [win, refreshKey]);
  const top = data?.stages[0].count || 0;
  return (
    <Panel title="Lead funnel" description="Leads added in the period, by the furthest stage they reached."
      actions={<Seg value={win} onChange={setWin} label="Funnel period" options={[['30d', '30D'], ['90d', '90D'], ['year', 'This year']]} />}>
      <ErrorNote error={error} />
      {!data ? <Loading /> : top === 0 ? <Empty title="No new leads in this period" /> : (
        <div style={{ opacity: loading ? 0.6 : 1 }}>
          <ol className="mc-funnel2">
            {data.stages.map((s, i) => (
              <li key={s.key}>
                {i > 0 && <div className="mc-funnel2-step" aria-label={`${s.fromPrevious}% moved on from ${STATUS_LABEL[data.stages[i - 1].key]}`}>↓ {s.fromPrevious}%</div>}
                <div className="mc-funnel2-row">
                  <span className="mc-funnel2-label">{STATUS_LABEL[s.key]}</span>
                  <span className="mc-funnel2-track"><i className={`is-${s.key}`} style={{ width: `${Math.max(2, (s.count / top) * 100)}%` }} /></span>
                  <b>{num(s.count)}</b>
                </div>
              </li>
            ))}
          </ol>
          <div className="mc-funnel2-foot">
            <span><b>{data.overallRate}%</b> of new leads converted</span>
            <span>{data.closedLost} closed as lost</span>
          </div>
          <h3 className="mc-mini-head">Top lost reasons</h3>
          <ul className="mc-reasons">
            {data.lostReasons.map(r => (
              <li key={r.reason}><span>{REASON_LABEL[r.reason]}</span><span className="mc-reasons-bar"><i style={{ width: `${r.share}%` }} /></span><b>{r.count}</b></li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}

// ── 2. Monthly goal ─────────────────────────────────────────────────────────
export function MonthlyGoal({ goal, onChanged }) {
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
  const canEdit = user.role === 'super_admin' || user.role === 'branch_admin';
  const month = new Date(goal.month + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long' });
  const ahead = goal.forecast >= goal.target;
  const maxWeek = Math.max(1, ...goal.weeks.map(w => w.conversions));
  const who = { organisation: 'all branches', branch: 'this branch', team: 'your team, its share of the branch goal', person: 'you, your share of the branch goal' }[goal.share];
  return (
    <Panel title={`${month} goal`} description={`Conversions for ${who}.`}
      actions={canEdit && <Button size="sm" onClick={() => setEditing(true)}><Pencil size={14} />Set target</Button>}>
      <div className="mc-goal">
        <div className="mc-goal-num"><b>{goal.achieved}</b><span>of {goal.target}</span></div>
        <div className="mc-goal-bar" role="meter" aria-label="Conversions against the goal" aria-valuemin={0} aria-valuemax={goal.target} aria-valuenow={goal.achieved}>
          <i style={{ width: `${Math.min(100, goal.progress)}%` }} />
          <em style={{ left: `${Math.min(100, (goal.forecast / goal.target) * 100)}%` }} title="Forecast at the current pace" />
        </div>
        <p className={`mc-goal-forecast ${ahead ? 'is-good' : ''}`}>
          At this pace, about <b>{goal.forecast}</b> by month end{ahead ? ', on track.' : `, ${goal.target - goal.forecast} short.`}
          <span> Day {goal.daysElapsed} of {goal.daysInMonth}. {goal.targetSource === 'set' ? 'Target set by an administrator.' : 'Target worked out from the last three months.'}</span>
        </p>
      </div>
      <div className="mc-weeks" aria-label="Conversions by week">
        {goal.weeks.map(w => (
          <div key={w.label} className={w.future ? 'is-future' : ''}>
            <span className="mc-weeks-col"><i style={{ height: `${(w.conversions / maxWeek) * 100}%` }} /></span>
            <b>{w.future ? '–' : w.conversions}</b>
            <small>{w.label}</small>
          </div>
        ))}
      </div>
      {editing && <TargetModal goal={goal} onClose={() => setEditing(false)} onDone={() => { setEditing(false); onChanged(); }} />}
    </Panel>
  );
}

function TargetModal({ goal, onClose, onDone }) {
  const { user } = useAuth();
  const toast = useToast();
  const branches = useLoad(() => (user.role === 'super_admin' ? org.branches() : Promise.resolve({ branches: [] })), []);
  const [branchId, setBranchId] = useState('');
  const [value, setValue] = useState(user.role === 'branch_admin' ? String(goal.target) : '');
  return (
    <FormModal title="Set the monthly target" description="Conversions per month. Team and personal goals are shares of it by headcount." submitLabel="Save target" onClose={onClose}
      onSubmit={async () => {
        await dashboard.setTarget({ ...(user.role === 'super_admin' ? { branchId } : {}), monthlyConversions: Number(value) });
        toast('Monthly target saved'); onDone();
      }}>
      {user.role === 'super_admin' && (
        <Field label="Branch">
          <select className="mc-select" required value={branchId} onChange={e => setBranchId(e.target.value)}>
            <option value="">Choose a branch</option>
            {(branches.data?.branches || []).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </Field>
      )}
      <Field label="Conversions per month"><input className="mc-input" type="number" min={1} max={100000} required value={value} onChange={e => setValue(e.target.value)} /></Field>
    </FormModal>
  );
}

// ── 3. Going cold ───────────────────────────────────────────────────────────
export function GoingCold({ cold, days, onDays, onChanged }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const snooze = async lead => {
    setBusy(lead.id);
    try {
      const at = new Date(Date.now() + 7 * 86400000); at.setHours(11, 0, 0, 0);
      await crm.createFollowUp({ leadId: lead.id, scheduledAt: at.toISOString(), purpose: 'Snoozed: going cold' });
      toast(`${lead.name} snoozed. A follow-up is booked for ${at.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}.`);
      onChanged();
    } catch (e) { toast(e?.response?.data?.error || 'Could not snooze this lead'); }
    setBusy('');
  };
  return (
    <Panel title="Going cold" description={`Hot and warm leads with no call for ${days} days or more, and nothing booked.`} flush
      actions={<Seg value={days} onChange={onDays} label="Days without contact" options={[[3, '3d'], [5, '5d'], [7, '7d'], [14, '14d']]} />}>
      {cold.items.length === 0 ? <Empty title="Nothing going cold">Every hot and warm lead has been called recently or has a follow-up booked.</Empty> : (
        <>
          <ul className="mc-list mc-cold">
            {cold.items.map(l => (
              <li key={l.id}>
                <span className={`mc-cold-days ${l.daysSince >= days * 2 ? 'is-late' : ''}`}><b>{l.daysSince}</b>days</span>
                <div className="mc-list-main">
                  <div className="mc-fu-name"><Link to={`/leads/${l.id}`} className="mc-cell-main" style={{ color: 'inherit' }}>{l.name}</Link><PriorityBadge priority={l.priority} /></div>
                  <div className="mc-cell-sub mc-fu-sub">{[l.neverCalled ? 'Never called' : `Last call ${l.daysSince} days ago`, l.ownerName || 'Unassigned', l.dealValue ? inr(l.dealValue) : null].filter(Boolean).join(', ')}</div>
                </div>
                <Button size="sm" variant="ghost" onClick={() => snooze(l)} loading={busy === l.id} aria-label={`Snooze ${l.name} for 7 days`} title="Snooze for 7 days"><BellOff size={15} /></Button>
                <CallButton lead={{ id: l.id, name: l.name, status: l.status }} size="sm" variant="ghost" iconOnly />
              </li>
            ))}
          </ul>
          {cold.total > cold.items.length && <div className="mc-panel-foot">{cold.total - cold.items.length} more going cold. <Link to="/leads?priority=hot">See hot leads</Link></div>}
        </>
      )}
    </Panel>
  );
}

// ── 4. Lead sources ─────────────────────────────────────────────────────────
export function LeadSources({ sources }) {
  const max = Math.max(1, ...sources.sources.map(s => s.count));
  return (
    <Panel title="Lead sources" description={`Where the ${num(sources.total)} leads came from, and how many converted.`} flush>
      {sources.total === 0 ? <Empty title="No leads yet" /> : (
        <div className="mc-table-wrap">
          <table className="mc-table">
            <thead><tr><th>Source</th><th>Leads</th><th className="num">Share</th><th className="num">Converted</th></tr></thead>
            <tbody>
              {sources.sources.map(s => (
                <tr key={s.source}>
                  <td className="mc-cell-main">{SOURCE_LABEL[s.source].replace('Added manually', 'Added by hand')}</td>
                  <td><span className="mc-board-rate"><span className="mc-board-bar"><i style={{ width: `${(s.count / max) * 100}%` }} /></span>{num(s.count)}</span></td>
                  <td className="num">{s.share}%</td>
                  <td className="num">{s.converted} <span className="mc-muted">({s.conversionRate}%)</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

// ── 5. Follow-ups: today and overdue, or the week as a checklist ────────────
export function FollowUpsCard({ queue, week, onChanged }) {
  const [tab, setTab] = useState('today');
  return (
    <Panel title="Follow-ups" flush
      description={tab === 'today' ? 'Overdue first, then today\'s callbacks.' : 'Monday to Sunday. Tick one off when it is done.'}
      actions={<Seg value={tab} onChange={setTab} label="Follow-up view" options={[['today', 'Today'], ['week', 'This week']]} />}>
      {tab === 'today' ? <TodayList queue={queue} /> : <WeekList week={week} onChanged={onChanged} />}
      <div className="mc-panel-foot"><Link to="/follow-ups">All follow-ups</Link></div>
    </Panel>
  );
}

function FollowUpRow({ f, when, done, onDone, busy }) {
  return (
    <li className={`mc-fu-row ${done ? 'is-done' : ''}`}>
      {onDone && (
        <button type="button" className={`mc-check ${done ? 'is-on' : ''}`} disabled={done || busy} onClick={onDone} aria-label={done ? 'Done' : `Mark the follow-up with ${f.leadName} done`}>
          {done && <Check size={13} />}
        </button>
      )}
      <div className="mc-list-main">
        <div className="mc-fu-name"><Link to={`/leads/${f.leadId}`} className="mc-cell-main" style={{ color: 'inherit' }}>{f.leadName}</Link><PriorityBadge priority={f.priority} /></div>
        <div className={`mc-fu-when ${f.isOverdue || f.state === 'overdue' ? 'is-late' : ''}`}>{when}</div>
        <div className="mc-cell-sub mc-fu-sub">{[f.purpose, f.company, f.employeeName && `${f.employeeName}, ext ${f.extension}`].filter(Boolean).join(', ')}</div>
      </div>
      {!done && <CallButton lead={{ id: f.leadId, name: f.leadName, status: f.leadStatus }} size="sm" variant="ghost" iconOnly />}
    </li>
  );
}

function TodayList({ queue }) {
  if (queue.length === 0) return <Empty title="Nothing due today">Every follow-up is on time.</Empty>;
  const groups = [['Overdue', queue.filter(f => f.isOverdue), 'is-late'], ['Due today', queue.filter(f => !f.isOverdue), '']];
  return groups.filter(g => g[1].length).map(([label, list, tone]) => (
    <div key={label}>
      <div className={`mc-fu-group ${tone}`}>{label} <span>{list.length}</span></div>
      <ul className="mc-list">{list.map(f => <FollowUpRow key={f.id} f={f} when={dueLabel(f.scheduledAt)} />)}</ul>
    </div>
  ));
}

function WeekList({ week, onChanged }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [doneIds, setDoneIds] = useState(() => new Set());
  const today = new Date().toLocaleDateString('en-CA');
  const markDone = async f => {
    setBusy(f.id);
    try { await crm.updateFollowUp(f.id, { status: 'completed' }); setDoneIds(s => new Set(s).add(f.id)); toast(`Follow-up with ${f.leadName} marked done`); onChanged(); } catch (e) { toast(e?.response?.data?.error || 'Could not update the follow-up'); }
    setBusy('');
  };
  const counts = { done: week.items.filter(f => f.state === 'done' || doneIds.has(f.id)).length, overdue: week.items.filter(f => f.state === 'overdue' && !doneIds.has(f.id)).length };
  return (
    <>
      <div className="mc-week-sum"><span><b>{counts.done}</b> done</span><span className={counts.overdue ? 'is-late' : ''}><b>{counts.overdue}</b> overdue</span><span><b>{week.items.length - counts.done - counts.overdue}</b> to come</span></div>
      {week.days.map(d => {
        const list = week.items.filter(f => f.day === d);
        const label = new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' });
        return (
          <div key={d} className={d === today ? 'is-today' : ''}>
            <div className="mc-fu-group">{d === today ? `Today, ${label.split(', ')[0].split(' ').slice(1).join(' ') || label}` : label} <span>{list.length}</span></div>
            {list.length > 0 && (
              <ul className="mc-list">
                {list.map(f => {
                  const done = f.state === 'done' || doneIds.has(f.id);
                  return <FollowUpRow key={f.id} f={f} done={done} busy={busy === f.id} onDone={() => markDone(f)} when={done ? `Done, was due ${time(f.scheduledAt)}` : f.state === 'overdue' ? `Overdue, was due ${time(f.scheduledAt)}` : time(f.scheduledAt)} />;
                })}
              </ul>
            )}
          </div>
        );
      })}
    </>
  );
}

// ── 7. Team workload ────────────────────────────────────────────────────────
export function TeamWorkload({ workload, onChanged }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const employees = workload.agents.filter(a => a.role === 'employee');
  const max = Math.max(1, ...workload.agents.map(a => a.openLeads));
  const assign = async (lead, agentId) => {
    if (!agentId) return;
    setBusy(lead.id);
    try { const r = await crm.assign([lead.id], agentId); toast(`${lead.name} assigned to ${r.assignee.name}`); onChanged(); } catch (e) { toast(e?.response?.data?.error || 'Could not assign the lead'); }
    setBusy('');
  };
  const auto = async () => {
    setBusy('auto');
    try {
      const r = await crm.distribute({ strategy: 'least_loaded', branchId: workload.branchId, leadIds: workload.unassignedTotal > workload.unassigned.length ? undefined : workload.unassigned.map(l => l.id) });
      toast(r.distributed ? `${r.distributed} leads assigned to whoever had the fewest open leads` : 'There were no unassigned leads');
      onChanged();
    } catch (e) { toast(e?.response?.data?.error || 'Could not auto-assign'); }
    setBusy('');
  };
  return (
    <Panel title="Team workload" description="Open leads per person and calls made today." flush>
      <div className="mc-table-wrap">
        <table className="mc-table mc-board">
          <thead><tr><th>Agent</th><th>Status</th><th>Open leads</th><th className="num">Hot</th><th className="num">Calls today</th></tr></thead>
          <tbody>
            {workload.agents.map(a => (
              <tr key={a.id}>
                <td><div className="mc-board-agent"><span className="mc-avatar" aria-hidden="true">{initials(a.name)}</span><div><div className="mc-cell-main">{a.name}</div><div className="mc-cell-sub">Ext {a.extension}</div></div></div></td>
                <td><Signal status={a.agentStatus} /></td>
                <td><span className="mc-board-rate"><span className="mc-board-bar"><i style={{ width: `${(a.openLeads / max) * 100}%` }} /></span>{a.openLeads}</span></td>
                <td className="num">{a.hotLeads}</td>
                <td className="num">{a.callsToday}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mc-fu-group" style={{ borderTop: '1px solid var(--rule-soft)' }}>
        Unassigned <span>{workload.unassignedTotal}</span>
        {workload.unassignedTotal > 0 && <Button size="sm" style={{ marginLeft: 'auto' }} onClick={auto} loading={busy === 'auto'}><Shuffle size={14} />Auto-assign {workload.unassignedTotal > workload.unassigned.length ? 'all' : ''}</Button>}
      </div>
      {workload.unassigned.length === 0 ? <Empty title="No unassigned leads">Every open lead has an owner.</Empty> : (
        <ul className="mc-list">
          {workload.unassigned.map(l => (
            <li key={l.id}>
              <div className="mc-list-main">
                <div className="mc-fu-name"><Link to={`/leads/${l.id}`} className="mc-cell-main" style={{ color: 'inherit' }}>{l.name}</Link><PriorityBadge priority={l.priority} /></div>
                <div className="mc-cell-sub mc-fu-sub">{[l.company, SOURCE_LABEL[l.source]].filter(Boolean).join(', ')}</div>
              </div>
              <select className="mc-select mc-assign" aria-label={`Assign ${l.name} to`} value="" disabled={Boolean(busy)} onChange={e => assign(l, e.target.value)}>
                <option value="">Assign to…</option>
                {employees.map(a => <option key={a.id} value={a.id}>{a.name} ({a.openLeads})</option>)}
              </select>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

// ── 8. Calls per hour ───────────────────────────────────────────────────────
// One hue, light to dark. Empty cells stay the surface tint so busy hours stand out.
const RAMP = ['#f3f5fa', '#dde1f8', '#b7bff2', '#8390e6', '#5464dc', '#3949d6'];
const step = (n, max) => (n === 0 ? 0 : Math.min(5, Math.ceil((n / Math.max(1, max)) * 5)));

export function CallHeatmap({ heatmap, rangeLabel }) {
  const { hours, rows, max } = heatmap;
  return (
    <Panel title="Calls per hour" description={`Office hours, ${rangeLabel}. Darker means more calls.`} flush>
      {rows.every(r => r.total === 0) ? <Empty title="No calls in office hours" /> : (
        <div className="mc-heat-wrap">
          <table className="mc-heat">
            <thead><tr><th scope="col"><span className="mc-sr">Agent</span></th>{hours.map(h => <th key={h} scope="col">{h}</th>)}<th scope="col" className="mc-heat-total">Total</th></tr></thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id}>
                  <th scope="row">{r.name.split(' ')[0]}</th>
                  {r.counts.map((n, i) => {
                    const s = step(n, max);
                    return <td key={i} style={{ background: RAMP[s], color: s >= 4 ? '#fff' : 'var(--ink-2)' }} title={`${r.name}, ${hours[i]}:00 to ${hours[i] + 1}:00: ${n} call${n === 1 ? '' : 's'}`}>{n || ''}</td>;
                  })}
                  <td className="mc-heat-total">{r.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mc-heat-legend">
            <span>Fewer</span>{RAMP.slice(1).map(c => <i key={c} style={{ background: c }} />)}<span>More</span>
            {heatmap.outsideHours > 0 && <em>{heatmap.outsideHours === 1 ? 'One call' : `${heatmap.outsideHours} calls`} outside these hours {heatmap.outsideHours === 1 ? 'is' : 'are'} not shown.</em>}
          </div>
        </div>
      )}
    </Panel>
  );
}

// ── 9. Customer mood ────────────────────────────────────────────────────────
const MOOD = [['positive', 'Positive', '#0E9AA7'], ['neutral', 'Neutral', '#B4BBCB'], ['negative', 'Negative', '#C2410C']];

export function CustomerMood({ mood }) {
  const title = { branch: 'Customer mood by branch', team: 'Customer mood by team', person: 'Customer mood by person', self: 'My customers\' mood' }[mood.by];
  return (
    <Panel title={title} description="From the AI review of each recorded call, next to the average QA score.">
      <div className="mc-legend" style={{ marginBottom: 12 }}>{MOOD.map(([k, l, c]) => <span key={k}><i style={{ background: c }} />{l}</span>)}</div>
      {mood.rows.length === 0 ? <Empty title="No reviewed calls in this period" /> : (
        <ul className="mc-mood">
          {mood.rows.map(r => (
            <li key={r.id || 'none'}>
              <div className="mc-mood-head"><span className="mc-cell-main">{r.name}</span><span className="mc-muted">{r.calls} call{r.calls === 1 ? '' : 's'}</span>{r.qaAvg != null && <QaChip qa={{ status: 'done', score: r.qaAvg }} />}</div>
              <div className="mc-mood-bar" role="img" aria-label={`${r.name}: ${r.positiveShare}% positive, ${r.neutralShare}% neutral, ${r.negativeShare}% negative`}>
                {MOOD.map(([k, l, c]) => r[k] > 0 && <i key={k} style={{ width: `${r[`${k}Share`]}%`, background: c }} title={`${l}: ${r[k]}`} />)}
              </div>
              <div className="mc-mood-nums">{MOOD.map(([k, l]) => <span key={k}>{l} {r[`${k}Share`]}%</span>)}</div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

// ── 6. Leads board ──────────────────────────────────────────────────────────
const COLUMNS = ['new', 'contacted', 'interested', 'follow_up', 'converted', 'lost'];

export function LeadsBoard({ refreshKey }) {
  const toast = useToast();
  const { data, error, reload } = useLoad(() => crm.leads({ pageSize: 200, sort: 'priority' }), [refreshKey]);
  const [moves, setMoves] = useState({});
  const [over, setOver] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => { setMoves({}); }, [data]);

  const byStatus = useMemo(() => {
    const groups = Object.fromEntries(COLUMNS.map(c => [c, []]));
    for (const l of data?.items || []) { const s = moves[l.id] || l.status; if (groups[s]) groups[s].push({ ...l, status: s }); }
    return groups;
  }, [data, moves]);

  const move = async (lead, status) => {
    if (!status || status === lead.status) return;
    const from = lead.status;
    setMoves(m => ({ ...m, [lead.id]: status })); setBusy(lead.id);
    try { await crm.updateLead(lead.id, { status }); toast(`${lead.name} moved to ${STATUS_LABEL[status]}`); reload(); } catch (e) {
      setMoves(m => ({ ...m, [lead.id]: from })); toast(e?.response?.data?.error || 'Could not change the status');
    }
    setBusy('');
  };

  return (
    <Panel title="Leads board" description="Drag a card to another column, or use its menu, to change the lead's status. Each move is recorded on the lead's timeline." flush>
      <ErrorNote error={error} onRetry={reload} />
      {!data ? <Loading /> : (
        <div className="mc-kanban">
          {COLUMNS.map(col => {
            const cards = byStatus[col];
            const total = (data.counts?.[col] ?? cards.length) + cards.filter(c => moves[c.id] === col).length - (data.items || []).filter(l => l.status === col && moves[l.id] && moves[l.id] !== col).length;
            return (
              <section key={col} className={`mc-kanban-col is-${col} ${over === col ? 'is-over' : ''}`}
                onDragOver={e => { e.preventDefault(); setOver(col); }} onDragLeave={() => setOver('')}
                onDrop={e => { e.preventDefault(); setOver(''); const id = e.dataTransfer.getData('text/plain'); const lead = Object.values(byStatus).flat().find(l => l.id === id); if (lead) move(lead, col); }}
                aria-label={`${STATUS_LABEL[col]}, ${total} leads`}>
                <header><span className="mc-kanban-dot" />{STATUS_LABEL[col]}<span className="mc-kanban-count">{total}</span></header>
                <div className="mc-kanban-cards">
                  {cards.slice(0, 8).map(l => (
                    <article key={l.id} className={`mc-kanban-card ${busy === l.id ? 'is-busy' : ''}`} draggable onDragStart={e => { e.dataTransfer.setData('text/plain', l.id); e.dataTransfer.effectAllowed = 'move'; }}>
                      <div className="mc-fu-name"><Link to={`/leads/${l.id}`} className="mc-cell-main" style={{ color: 'inherit' }}>{l.name}</Link><PriorityBadge priority={l.priority} /></div>
                      <div className="mc-cell-sub mc-fu-sub">{[l.company, l.assigneeName].filter(Boolean).join(', ') || '—'}</div>
                      <div className="mc-kanban-foot">
                        {l.dealValue ? <b>{inr(l.dealValue)}</b> : <span />}
                        <select className="mc-kanban-move" aria-label={`Move ${l.name} to`} value="" onChange={e => move(l, e.target.value)}>
                          <option value="">Move to…</option>
                          {[...COLUMNS, 'dnd'].filter(s => s !== col).map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                        </select>
                      </div>
                    </article>
                  ))}
                  {cards.length === 0 && <p className="mc-kanban-empty">Drop a lead here</p>}
                  {total > Math.min(8, cards.length) && <Link className="mc-kanban-more" to={`/leads?status=${col}`}>See all {total}</Link>}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

