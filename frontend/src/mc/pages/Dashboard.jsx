import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { PhoneIncoming, PhoneMissed, PhoneOutgoing } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { crm, dashboard } from '../api';
import CallButton from '../softphone/CallButton';
import { useSoftphone } from '../softphone/SoftphoneContext';

/** Re-run `reload` whenever a call ends or its disposition is filed. */
function useRefreshOnCalls(reload) {
  const sp = useSoftphone();
  const n = sp?.pending.length;
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } reload(); }, [n]); // eslint-disable-line react-hooks/exhaustive-deps
}
import {
  CALL_STATUS_LABEL, DISPOSITION_LABEL, ROLE_LABEL, STATUS_LABEL, dueLabel, duration, inr, num, phone, rangeFor, relative,
} from '../format';
import { Empty, ErrorNote, Ext, Loading, PageHeader, Panel, PriorityBadge, Signal, useLoad } from '../ui';

// Validated (CVD + contrast) outcome colours for the call chart.
const OUTCOME = { answered: '#0A8F72', missed: '#C27803', failed: '#C0281C' };
const RANGES = [['today', 'Today'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days']];

export default function Dashboard() {
  const { user } = useAuth();
  const [range, setRange] = useState('today');
  const { data, error, loading, reload } = useLoad(() => dashboard.get({ ...rangeFor(range), trendDays: range === '30d' ? 30 : 7 }), [range]);
  useRefreshOnCalls(reload);
  const rangeLabel = RANGES.find(r => r[0] === range)[1].toLowerCase();

  const titles = {
    super_admin: ['Organisation overview', 'Every branch, every call, on the two central lines.'],
    branch_admin: [`${user.branch?.name} overview`, 'Calls, pipeline and follow-ups for your branch.'],
    team_leader: [`${user.team?.name || 'Team'} overview`, `Your team in ${user.branch?.name}.`],
    employee: [`Good ${greeting()}, ${user.name.split(' ')[0]}`, 'Your calls, leads and follow-ups for today.'],
  }[user.role];

  return (
    <>
      <PageHeader
        title={titles[0]}
        description={titles[1]}
        actions={<div className="mc-seg" role="group" aria-label="Date range">
          {RANGES.map(([k, l]) => <button key={k} className={range === k ? 'is-active' : ''} onClick={() => setRange(k)}>{l}</button>)}
        </div>}
      />
      <ErrorNote error={error} onRetry={reload} />
      {!data && loading && <Loading />}
      {data && (
        <div style={{ opacity: loading ? 0.6 : 1, transition: 'opacity .15s' }}>
          <CallBand calls={data.calls} followUps={data.followUps} rangeLabel={rangeLabel} />
          {user.role === 'employee' ? <EmployeeDay data={data} /> : <ManagerView data={data} role={user.role} />}
        </div>
      )}
    </>
  );
}

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'; };

function CallBand({ calls, followUps, rangeLabel }) {
  return (
    <div className="mc-band" aria-label="Key numbers">
      <div><small>Calls {rangeLabel}</small><b>{num(calls.total)}</b><span>{calls.outbound} out, {calls.inbound} in</span></div>
      <div className="is-good"><small>Answered</small><b>{calls.answerRate}%</b><span>{calls.answered} connected</span></div>
      <div className={calls.missed ? 'is-alert' : ''}><small>Missed</small><b>{num(calls.missed)}</b><span>{calls.failed} failed</span></div>
      <div><small>Talk time</small><b>{duration(calls.talkSec)}</b><span>avg {duration(calls.avgDurationSec)} per call</span></div>
      <div className="is-good"><small>Conversions</small><b>{num(calls.conversions)}</b><span>closed on calls</span></div>
      <div className={followUps.overdue ? 'is-alert' : ''}><small>Overdue follow-ups</small><b>{num(followUps.overdue)}</b><span>{followUps.pending} pending in total</span></div>
    </div>
  );
}

function ManagerView({ data, role }) {
  return (
    <>
      <div className="mc-cols mc-section">
        <TrendPanel trend={data.trend} />
        <PipelinePanel pipeline={data.pipeline} />
      </div>
      {data.branches && <div className="mc-section"><BranchTable branches={data.branches} /></div>}
      <div className="mc-section"><AgentBoard rows={data.performance} role={role} /></div>
      <div className="mc-section"><RecentCalls calls={data.recentCalls} showAgent /></div>
    </>
  );
}

function EmployeeDay({ data }) {
  const { data: due, error, reload } = useLoad(() => crm.followUps({ status: 'pending', pageSize: 8 }), []);
  useRefreshOnCalls(reload);
  return (
    <>
      <div className="mc-cols mc-section">
        <Panel title="Follow-ups to do" description="Overdue first, then today's." flush actions={<Link to="/follow-ups" className="mc-btn mc-btn-sm">All follow-ups</Link>}>
          <ErrorNote error={error} />
          {!due ? <Loading /> : due.items.length === 0 ? <Empty title="Nothing due">You are all caught up.</Empty> : (
            <ul className="mc-list">
              {due.items.map(f => (
                <li key={f.id}>
                  <div className="mc-list-main">
                    <Link to={`/leads/${f.leadId}`} className="mc-cell-main" style={{ color: 'inherit' }}>{f.lead.name}</Link>
                    <div className="mc-cell-sub">{[f.lead.company, f.purpose].filter(Boolean).join(', ')}</div>
                  </div>
                  <PriorityBadge priority={f.lead.priority} />
                  <span className={`mc-nowrap ${f.isOverdue ? '' : 'mc-muted'}`} style={{ fontSize: 13, color: f.isOverdue ? 'var(--danger)' : undefined }}>{dueLabel(f.scheduledAt)}</span>
                  <CallButton lead={{ id: f.leadId, name: f.lead.name, status: f.lead.status }} size="sm" variant="ghost" iconOnly />
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <PipelinePanel pipeline={data.pipeline} title="My pipeline" />
      </div>
      <div className="mc-cols mc-section">
        <RecentCalls calls={data.recentCalls} />
        <TrendPanel trend={data.trend} title="My calls" />
      </div>
    </>
  );
}

function TrendPanel({ trend, title = 'Calls by day' }) {
  const rows = trend.map(t => ({ ...t, label: new Date(t.day + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' }) }));
  return (
    <Panel
      title={title}
      description="Answered, missed and failed calls on the central lines."
      actions={<div className="mc-legend">{Object.entries(OUTCOME).map(([k, c]) => <span key={k}><i style={{ background: c }} />{k[0].toUpperCase() + k.slice(1)}</span>)}</div>}
    >
      {rows.length === 0 ? <Empty title="No calls in this period" /> : (
        <div style={{ height: 240 }} role="img" aria-label={`${title}: ${rows.map(r => `${r.label} ${r.total} calls`).join(', ')}`}>
          <ResponsiveContainer>
            <BarChart data={rows} margin={{ top: 6, right: 6, left: -18, bottom: 0 }} barCategoryGap="28%">
              <CartesianGrid vertical={false} stroke="#e9ebe6" />
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: '#dcdfd8' }} tick={{ fontSize: 12, fill: '#69747f' }} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: '#69747f' }} />
              <Tooltip cursor={{ fill: '#f3f4f1' }} content={<TrendTip />} />
              <Bar dataKey="answered" stackId="c" fill={OUTCOME.answered} stroke="#fff" strokeWidth={2} />
              <Bar dataKey="missed" stackId="c" fill={OUTCOME.missed} stroke="#fff" strokeWidth={2} />
              <Bar dataKey="failed" stackId="c" fill={OUTCOME.failed} stroke="#fff" strokeWidth={2} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Panel>
  );
}

function TrendTip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div style={{ background: '#fff', border: '1px solid #dcdfd8', borderRadius: 6, padding: '8px 11px', fontSize: 12.5, boxShadow: '0 6px 18px rgba(24,33,43,.1)' }}>
      <div style={{ fontWeight: 600, marginBottom: 4 }}>{label}: {p.total} calls</div>
      {['answered', 'missed', 'failed'].map(k => (
        <div key={k} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <i style={{ width: 8, height: 8, borderRadius: 2, background: OUTCOME[k], display: 'inline-block' }} />
          <span style={{ flex: 1 }}>{k[0].toUpperCase() + k.slice(1)}</span><b>{p[k]}</b>
        </div>
      ))}
      <div style={{ color: '#69747f', marginTop: 4 }}>{p.outbound} outgoing, {p.inbound} incoming</div>
    </div>
  );
}

function PipelinePanel({ pipeline, title = 'Lead pipeline' }) {
  const order = ['new', 'contacted', 'interested', 'follow_up', 'converted', 'lost', 'dnd'];
  const max = Math.max(1, ...order.map(s => pipeline.byStatus[s].count));
  return (
    <Panel title={title} description={`${num(pipeline.total)} leads, ${pipeline.conversionRate}% converted${pipeline.convertedValue ? ` (${inr(pipeline.convertedValue)})` : ''}.`}
      actions={pipeline.unassigned > 0 ? <Link to="/leads?assignedTo=unassigned" className="mc-btn mc-btn-sm">{pipeline.unassigned} unassigned</Link> : null}>
      <div className="mc-funnel">
        {order.map(s => (
          <Link key={s} to={`/leads?status=${s}`} className={`mc-funnel-row is-${s}`} style={{ color: 'inherit', textDecoration: 'none' }}>
            <span>{STATUS_LABEL[s]}</span>
            <span className="mc-funnel-track"><i style={{ width: `${(pipeline.byStatus[s].count / max) * 100}%` }} /></span>
            <b>{pipeline.byStatus[s].count}</b>
          </Link>
        ))}
      </div>
    </Panel>
  );
}

function BranchTable({ branches }) {
  return (
    <Panel title="Branches compared" description="All branches share the same two central numbers." flush>
      <div className="mc-table-wrap">
        <table className="mc-table">
          <thead><tr><th>Branch</th><th className="num">Agents</th><th className="num">Calls</th><th className="num">Answered</th><th className="num">Missed</th><th className="num">Talk time</th><th className="num">Leads</th><th className="num">Converted</th><th className="num">Overdue follow-ups</th></tr></thead>
          <tbody>
            {branches.map(b => (
              <tr key={b.id}>
                <td><div className="mc-cell-main">{b.name}</div><div className="mc-cell-sub">{b.code}, {b.city}</div></td>
                <td className="num">{b.agents}</td>
                <td className="num">{b.calls}</td>
                <td className="num">{b.calls ? `${Math.round((b.answered / b.calls) * 100)}%` : '—'}</td>
                <td className="num">{b.missed}</td>
                <td className="num">{duration(b.talkSec)}</td>
                <td className="num">{b.leads}</td>
                <td className="num">{b.converted} <span className="mc-muted">({b.conversionRate}%)</span></td>
                <td className="num" style={{ color: b.overdue ? 'var(--danger)' : undefined }}>{b.overdue}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function AgentBoard({ rows, role }) {
  const title = role === 'team_leader' ? 'Team activity' : role === 'branch_admin' ? 'Agents in this branch' : 'Agent performance';
  return (
    <Panel title={title} description="Live status and performance for the selected period." flush>
      {rows.length === 0 ? <Empty title="No agents yet" /> : (
        <div className="mc-table-wrap">
          <table className="mc-table">
            <thead><tr><th>Agent</th><th>Status</th>{role === 'super_admin' && <th>Branch</th>}<th className="num">Calls</th><th className="num">Answered</th><th className="num">Talk time</th><th className="num">Conversions</th><th className="num">Open leads</th><th className="num">Overdue follow-ups</th></tr></thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id}>
                  <td><div className="mc-row" style={{ gap: 8 }}><span className="mc-cell-main">{r.name}</span><Ext>{r.extension}</Ext></div><div className="mc-cell-sub">{r.role === 'team_leader' ? ROLE_LABEL.team_leader : r.teamName}</div></td>
                  <td><Signal status={r.agentStatus} /></td>
                  {role === 'super_admin' && <td className="mc-muted">{r.branchName}</td>}
                  <td className="num">{r.calls}</td>
                  <td className="num">{r.answered}</td>
                  <td className="num">{duration(r.talkSec)}</td>
                  <td className="num">{r.conversions}</td>
                  <td className="num">{r.openLeads}</td>
                  <td className="num" style={{ color: r.overdueFollowUps ? 'var(--danger)' : undefined }}>{r.overdueFollowUps}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function RecentCalls({ calls, showAgent }) {
  const navigate = useNavigate();
  return (
    <Panel title="Recent calls" flush>
      {calls.length === 0 ? <Empty title="No calls yet" /> : (
        <ul className="mc-list">
          {calls.map(c => {
            const missed = ['missed', 'failed', 'busy'].includes(c.status);
            const Icon = missed ? PhoneMissed : c.direction === 'inbound' ? PhoneIncoming : PhoneOutgoing;
            return (
              <li key={c.id} style={{ cursor: c.leadId ? 'pointer' : 'default' }} onClick={() => c.leadId && navigate(`/leads/${c.leadId}`)}>
                <span className={`mc-direction ${missed ? 'is-missed' : c.direction === 'inbound' ? 'is-inbound' : ''}`} title={c.direction === 'inbound' ? 'Incoming' : 'Outgoing'}><Icon size={14} /></span>
                <div className="mc-list-main">
                  <div className="mc-cell-main">{c.leadName || phone(c.customerPhone)}</div>
                  <div className="mc-cell-sub">{[showAgent && `${c.employeeName} (ext ${c.extension})`, c.disposition ? DISPOSITION_LABEL[c.disposition] : CALL_STATUS_LABEL[c.status]].filter(Boolean).join(', ')}</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 13 }}>{missed ? CALL_STATUS_LABEL[c.status] : duration(c.durationSec)}</div>
                  <div className="mc-cell-sub">{relative(c.startedAt)}</div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
