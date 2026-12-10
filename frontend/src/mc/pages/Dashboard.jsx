import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CalendarPlus, ChevronRight, PhoneIncoming, PhoneMissed, PhoneOutgoing, Sparkles, Trophy } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { dashboard } from '../api';
import CallButton from '../softphone/CallButton';
import { useSoftphone } from '../softphone/SoftphoneContext';
import { CallHeatmap, CustomerMood, FollowUpsCard, GoingCold, LeadFunnel, LeadSources, LeadsBoard, MonthlyGoal, PageMenus, TeamWorkload } from '../DashboardWidgets';
import { QaChip } from '../CallInsights';
import IndiaBranchMap from '../IndiaBranchMap';
import {
  CALL_STATUS_LABEL, DISPOSITION_LABEL, ROLE_LABEL, STATUS_LABEL, dueLabel, duration, initials, inr, num, phone, rangeFor, relative,
} from '../format';
import { Empty, ErrorNote, Ext, Loading, Panel, PriorityBadge, Signal, useLoad, Odometer } from '../ui';

/** Re-run `reload` (at most every few seconds) when a call in scope ends or the AI finishes a review. */
function useRefreshOnLive(reload) {
  const sp = useSoftphone();
  useEffect(() => {
    if (!sp?.subscribe) return undefined;
    let t = null;
    const soon = () => { clearTimeout(t); t = setTimeout(reload, 2500); };
    const offs = [
      sp.subscribe('call:activity', c => { if (['completed', 'missed', 'transferred', 'busy', 'canceled', 'failed'].includes(c.status)) soon(); }),
      sp.subscribe('call:analysed', soon),
      sp.subscribe('followup:created', soon),
    ];
    return () => { clearTimeout(t); offs.forEach(off => off()); };
  }, [sp?.subscribe]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Re-run `reload` whenever a call ends or its disposition is filed. */
function useRefreshOnCalls(reload) {
  const sp = useSoftphone();
  const n = sp?.pending.length;
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } reload(); }, [n]); // eslint-disable-line react-hooks/exhaustive-deps
}

// Trend series. Validated as a set (CVD separation and 3:1 contrast on white).
const SERIES = [
  { key: 'total', label: 'Calls', color: '#3949D6' },
  { key: 'answered', label: 'Answered', color: '#0E9AA7' },
  { key: 'conversions', label: 'Conversions', color: '#C2410C' },
];
const RANGES = [['today', 'Today', 'yesterday'], ['7d', 'Last 7 days', 'the 7 days before'], ['30d', 'Last 30 days', 'the 30 days before']];
const BUCKETS = [['day', 'Days'], ['week', 'Weeks'], ['month', 'Months']];

export default function Dashboard() {
  const { user } = useAuth();
  const [range, setRange] = useState('today');
  const [bucket, setBucket] = useState('day');
  const [coldDays, setColdDays] = useState(5);
  const { data, error, loading, reload } = useLoad(() => dashboard.get({ ...rangeFor(range), trend: bucket, coldDays }), [range, bucket, coldDays]);
  useRefreshOnCalls(reload);
  useRefreshOnLive(reload);
  // Widgets that load on their own (funnel, board) refresh with the rest of the page.
  const [tick, setTick] = useState(0);
  useEffect(() => { if (data) setTick(t => t + 1); }, [data]);
  const [, rangeName, prevLabel] = RANGES.find(r => r[0] === range);
  const rangeLabel = rangeName.toLowerCase();
  const manager = user.role !== 'employee';

  const where = user.role === 'super_admin' ? 'All branches' : user.branch?.name;
  const titles = {
    super_admin: ['Organisation overview', 'Every branch, every call, on the two central lines.'],
    branch_admin: [`${user.branch?.name} overview`, 'Calls, people and follow-ups for your branch.'],
    team_leader: [`${user.team?.name || 'Team'} overview`, `Your team in ${user.branch?.name}.`],
    employee: [`Good ${greeting()}, ${user.name.split(' ')[0]}`, 'Your calls, follow-ups and targets.'],
  }[user.role];
  const crumbs = [where, user.role === 'team_leader' && user.team?.name, user.role === 'employee' && `Ext ${user.extension}`].filter(Boolean);

  return (
    <>
      <nav className="mc-crumbs" aria-label="You are here">
        <span>{crumbs.join(' / ')}</span><ChevronRight size={13} aria-hidden="true" /><span aria-current="page">Overview</span>
      </nav>
      <header className="mc-head">
        <div><h1>{titles[0]}</h1><p>{titles[1]}</p></div>
        <div className="mc-head-actions">
          <PageMenus range={range} />
          <div className="mc-seg" role="group" aria-label="Period">
            {RANGES.map(([k, l]) => <button key={k} className={range === k ? 'is-active' : ''} aria-pressed={range === k} onClick={() => setRange(k)}>{l}</button>)}
          </div>
        </div>
      </header>
      <ErrorNote error={error} onRetry={reload} />
      {!data && loading && <Loading />}
      {data && (
        <div className="mc-dash" style={{ opacity: loading ? 0.6 : 1, transition: 'opacity .15s' }}>
          <KpiTiles data={data} rangeLabel={rangeLabel} prevLabel={prevLabel} />
          <div className="mc-dash-grid mc-section">
            <TrendPanel trend={data.trend} bucket={bucket} onBucket={setBucket} title={manager ? 'Call trend' : 'My call trend'} />
            <TargetsCard data={data} title={manager ? (user.role === 'team_leader' ? user.team?.name : where) : 'My targets'} rangeLabel={rangeLabel} manager={manager} />
          </div>
          <div className="mc-dash-grid mc-dash-grid-even mc-section">
            <MonthlyGoal goal={data.goal} onChanged={reload} />
            <LeadFunnel refreshKey={tick} />
          </div>
          {data.branches && <div className="mc-section"><IndiaBranchMap branches={data.branches} rangeLabel={rangeLabel} /></div>}
          {data.branches && <div className="mc-section"><BranchTable branches={data.branches} /></div>}
          {manager && <div className="mc-section"><Leaderboard rows={data.performance} role={user.role} rangeLabel={rangeLabel} /></div>}
          <div className="mc-dash-grid mc-dash-grid-even mc-section">
            {data.workload ? <TeamWorkload workload={data.workload} onChanged={reload} /> : <FollowUpsCard queue={data.followUpQueue} week={data.week} onChanged={reload} />}
            <GoingCold cold={data.coldLeads} days={coldDays} onDays={setColdDays} onChanged={reload} />
          </div>
          <div className="mc-dash-grid mc-section">
            <ActivityFeed initial={data.activity} showAgent={manager} />
            {data.workload ? <FollowUpsCard queue={data.followUpQueue} week={data.week} onChanged={reload} /> : <LeadSources sources={data.sources} />}
          </div>
          {manager && (
            <div className="mc-dash-grid mc-section">
              <CallHeatmap heatmap={data.heatmap} rangeLabel={rangeLabel} />
              <CustomerMood mood={data.mood} />
            </div>
          )}
          {data.workload && <div className="mc-section"><LeadSources sources={data.sources} /></div>}
          {!manager && <div className="mc-section"><CustomerMood mood={data.mood} /></div>}
          <div className="mc-section"><LeadsBoard refreshKey={tick} /></div>
        </div>
      )}
    </>
  );
}

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'; };

// ── KPI tiles with the change against the previous period ──────────────────
function Delta({ now, before, unit = 'pct', lowerIsBetter = false, prevLabel }) {
  if (now == null || before == null) return <span className="mc-delta is-flat">No earlier figure</span>;
  const diff = unit === 'pts' ? Math.round((now - before) * 10) / 10 : before ? Math.round(((now - before) / before) * 1000) / 10 : null;
  if (diff === null) return <span className="mc-delta is-flat">{now ? `New, none in ${prevLabel}` : `Same as ${prevLabel}`}</span>;
  if (diff === 0) return <span className="mc-delta is-flat">Same as {prevLabel}</span>;
  const up = diff > 0;
  const good = lowerIsBetter ? !up : up;
  return (
    <span className={`mc-delta ${good ? 'is-good' : 'is-bad'}`}>
      <span aria-hidden="true">{up ? '▲' : '▼'}</span> {Math.abs(diff)}{unit === 'pts' ? ' pts' : '%'} <span className="mc-delta-vs">vs {prevLabel}</span>
    </span>
  );
}

function KpiTiles({ data, rangeLabel, prevLabel }) {
  const c = data.calls, p = data.previous.calls;
  const tiles = [
    { label: `Calls ${rangeLabel}`, value: num(c.total), sub: `${c.outbound} out, ${c.inbound} in`, delta: <Delta now={c.total} before={p.total} prevLabel={prevLabel} /> },
    { label: 'Answer rate', value: c.total ? `${c.answerRate}%` : '—', sub: `${c.answered} connected`, delta: <Delta now={c.total ? c.answerRate : null} before={p.total ? p.answerRate : null} unit="pts" prevLabel={prevLabel} /> },
    { label: 'Missed', value: num(c.missed), sub: `${c.failed} failed`, alert: c.missed > 0, delta: <Delta now={c.missed} before={p.missed} lowerIsBetter prevLabel={prevLabel} /> },
    { label: 'Talk time', value: duration(c.talkSec), sub: `avg ${duration(c.avgDurationSec)} a call`, delta: <Delta now={c.talkSec} before={p.talkSec} prevLabel={prevLabel} /> },
    { label: 'Conversions', value: num(c.conversions), sub: 'closed on calls', delta: <Delta now={c.conversions} before={p.conversions} prevLabel={prevLabel} /> },
    { label: 'QA average', value: c.qaAvg == null ? '—' : c.qaAvg, sub: c.qaCount ? `${c.qaCount} call${c.qaCount === 1 ? '' : 's'} reviewed` : 'No reviewed calls', delta: <Delta now={c.qaAvg} before={p.qaAvg} unit="pts" prevLabel={prevLabel} /> },
  ];
  return (
    <div className="mc-kpis" aria-label="Key numbers">
      {tiles.map((t, i) => (
        <div key={t.label} className={`mc-kpi ${t.alert ? 'is-alert' : ''}`} style={{ animationDelay: `${i * 35}ms` }}>
          <small>{t.label}</small>
          <b><Odometer value={t.value} /></b>
          <span className="mc-kpi-sub">{t.sub}</span>
          {t.delta}
        </div>
      ))}
    </div>
  );
}

// ── Trend: calls, answered and conversions by day, week or month ───────────
function bucketsFor(bucket) {
  const out = [];
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const key = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (bucket === 'month') {
    for (let i = 11; i >= 0; i--) { const d = new Date(today.getFullYear(), today.getMonth() - i, 1); out.push({ day: key(d), label: d.toLocaleDateString('en-IN', { month: 'short' }), long: d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) }); }
  } else if (bucket === 'week') {
    const monday = new Date(today); monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
    for (let i = 11; i >= 0; i--) { const d = new Date(monday); d.setDate(monday.getDate() - 7 * i); out.push({ day: key(d), label: d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }), long: `Week of ${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })}` }); }
  } else {
    for (let i = 13; i >= 0; i--) { const d = new Date(today); d.setDate(today.getDate() - i); out.push({ day: key(d), label: d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }), long: d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }) }); }
  }
  return out;
}

function TrendPanel({ trend, bucket, onBucket, title }) {
  const rows = useMemo(() => {
    const by = Object.fromEntries(trend.map(t => [t.day, t]));
    return bucketsFor(bucket).map(b => ({ ...b, total: 0, answered: 0, conversions: 0, missed: 0, ...(by[b.day] || {}) }));
  }, [trend, bucket]);
  const any = rows.some(r => r.total);
  return (
    <Panel
      title={title}
      description={{ day: 'The last 14 days.', week: 'The last 12 weeks.', month: 'The last 12 months.' }[bucket]}
      actions={<div className="mc-seg mc-seg-sm" role="group" aria-label="Group by">
        {BUCKETS.map(([k, l]) => <button key={k} className={bucket === k ? 'is-active' : ''} aria-pressed={bucket === k} onClick={() => onBucket(k)}>{l}</button>)}
      </div>}
    >
      <div className="mc-legend mc-trend-legend">{SERIES.map(s => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}</div>
      {!any ? <Empty title="No calls in this window" /> : (
        <div style={{ height: 250 }} role="img" aria-label={`${title}: ${rows.filter(r => r.total).map(r => `${r.long} ${r.total} calls, ${r.answered} answered, ${r.conversions} conversions`).join('; ')}`}>
          <ResponsiveContainer>
            <LineChart data={rows} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="#edf0f5" />
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: '#dfe3ec' }} tick={{ fontSize: 12, fill: '#667089' }} interval="preserveStartEnd" minTickGap={14} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: '#667089' }} />
              <Tooltip cursor={{ stroke: '#c7cde0', strokeWidth: 1 }} content={<TrendTip />} />
              {SERIES.map(s => (
                <Line key={s.key} type="linear" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} dot={false}
                  activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2 }} isAnimationActive animationDuration={600} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </Panel>
  );
}

function TrendTip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="mc-chart-tip">
      <div className="mc-chart-tip-head">{p.long}</div>
      {SERIES.map(s => (
        <div key={s.key} className="mc-chart-tip-row"><i style={{ background: s.color }} /><span>{s.label}</span><b>{p[s.key]}</b></div>
      ))}
      {p.total > 0 && <div className="mc-chart-tip-foot">{Math.round((p.answered / p.total) * 100)}% answered, {p.missed} missed</div>}
    </div>
  );
}

// ── Targets: progress meters for the branch, team or person ────────────────
function Meter({ label, value, target, display, hint }) {
  const pct = value == null ? 0 : Math.max(0, Math.min(100, value));
  const met = value != null && value >= target;
  return (
    <div className="mc-meter">
      <div className="mc-meter-top"><span>{label}</span><b>{value == null ? '—' : display}</b></div>
      <div className="mc-meter-track" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}>
        <i className={met ? 'is-met' : ''} style={{ width: `${pct}%` }} />
        <em style={{ left: `${target}%` }} title={`Target ${target}`} />
      </div>
      <div className="mc-meter-hint">{hint}{value != null && <span className={met ? 'is-met' : ''}>{met ? 'On target' : `${Math.round((target - value) * 10) / 10} below target`}</span>}</div>
    </div>
  );
}

function TargetsCard({ data, title, rangeLabel, manager }) {
  const { calls, followUps: f, targets, performance } = data;
  const fuBase = f.completed + f.due + f.missed;
  const fuDone = fuBase ? Math.round((f.completed / fuBase) * 100) : null;
  const online = performance?.filter(p => p.agentStatus && p.agentStatus !== 'offline').length;
  return (
    <Panel title={title} description={`Against targets, ${rangeLabel}.`}>
      {manager && performance && (
        <div className="mc-targets-head">
          <span className="mc-live-dot" aria-hidden="true" />
          <span><b>{online}</b> of {performance.length} people online</span>
          {f.overdue > 0 && <Link to="/follow-ups" className="mc-targets-overdue">{f.overdue} follow-ups overdue</Link>}
        </div>
      )}
      <div className="mc-meters">
        <Meter label="Answer rate" value={calls.total ? calls.answerRate : null} target={targets.answerRate} display={`${calls.answerRate}%`} hint={`Target ${targets.answerRate}%. `} />
        <Meter label="Follow-ups done" value={fuDone} target={targets.followUpsDone} display={`${fuDone}%`} hint={`${f.completed} of ${fuBase} due. `} />
        <Meter label="QA average" value={calls.qaAvg} target={targets.qaScore} display={`${calls.qaAvg} / 100`} hint={`Target ${targets.qaScore}. `} />
      </div>
    </Panel>
  );
}

// ── Leaderboard ─────────────────────────────────────────────────────────────
function Leaderboard({ rows, role, rangeLabel }) {
  const title = role === 'team_leader' ? 'Team leaderboard' : role === 'branch_admin' ? 'Branch leaderboard' : 'Agent leaderboard';
  return (
    <Panel title={title} description={`Ranked by conversions, then answered calls, ${rangeLabel}.`} flush>
      {rows.length === 0 ? <Empty title="No agents yet" /> : (
        <div className="mc-table-wrap">
          <table className="mc-table mc-board">
            <thead><tr>
              <th className="num" aria-label="Rank">#</th><th>Agent</th><th>Status</th>{role === 'super_admin' && <th>Branch</th>}
              <th className="num">Calls</th><th>Answer rate</th><th className="num">Talk time</th><th className="num">Conversions</th><th className="num">QA avg</th>
            </tr></thead>
            <tbody>
              {rows.map((r, i) => {
                const rate = r.calls ? Math.round((r.answered / r.calls) * 100) : null;
                return (
                  <tr key={r.id}>
                    <td className="num mc-board-rank">{i < 3 && r.conversions > 0 ? <Trophy size={14} className={`is-${i + 1}`} aria-label={`Rank ${i + 1}`} /> : i + 1}</td>
                    <td>
                      <div className="mc-board-agent">
                        <span className="mc-avatar" aria-hidden="true">{initials(r.name)}</span>
                        <div><div className="mc-cell-main">{r.name}</div><div className="mc-cell-sub">{r.role === 'team_leader' ? ROLE_LABEL.team_leader : r.teamName}</div></div>
                        <Ext>{r.extension}</Ext>
                      </div>
                    </td>
                    <td><Signal status={r.agentStatus} /></td>
                    {role === 'super_admin' && <td className="mc-muted">{r.branchName}</td>}
                    <td className="num">{r.calls}</td>
                    <td>{rate == null ? <span className="mc-muted">—</span> : <span className="mc-board-rate"><span className="mc-board-bar"><i style={{ width: `${rate}%` }} /></span>{rate}%</span>}</td>
                    <td className="num">{duration(r.talkSec)}</td>
                    <td className="num"><b>{r.conversions}</b></td>
                    <td className="num">{r.qaAvg == null ? <span className="mc-muted">—</span> : <QaChip qa={{ status: 'done', score: r.qaAvg }} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

// ── Live activity feed ──────────────────────────────────────────────────────
function describe(item, showAgent) {
  if (item.kind === 'followup') {
    const f = item.followUp;
    return { tone: 'followup', Icon: CalendarPlus, title: `Follow-up added for ${f.leadName}`, sub: [f.fromCall ? 'After a missed call' : f.purpose, showAgent && f.employeeName, dueLabel(f.scheduledAt)].filter(Boolean).join(', '), to: `/leads/${f.leadId}` };
  }
  if (item.kind === 'analysed') return { tone: 'ai', Icon: Sparkles, title: `AI review ready${item.leadName ? ` for ${item.leadName}` : ''}`, sub: 'Summary, mood and QA score are on the call.', to: '/calls' };
  const c = item.call;
  const who = c.leadName || phone(c.customerPhone);
  const missed = ['missed', 'failed', 'busy', 'canceled'].includes(c.status);
  const agent = showAgent && c.employeeName ? `${c.employeeName} (ext ${c.extension})` : null;
  if (c.disposition === 'converted') return { tone: 'won', Icon: Trophy, title: `${who} converted`, sub: [agent, duration(c.durationSec)].filter(Boolean).join(', '), to: c.leadId && `/leads/${c.leadId}` };
  if (missed) return { tone: 'missed', Icon: PhoneMissed, title: `${CALL_STATUS_LABEL[c.status]} call ${c.direction === 'inbound' ? 'from' : 'to'} ${who}`, sub: [agent && `routed to ${agent}`, c.direction === 'inbound' && 'call-back follow-up added'].filter(Boolean).join(', ') || 'No answer', to: c.leadId && `/leads/${c.leadId}` };
  if (['ringing', 'initiated'].includes(c.status)) return { tone: 'live', Icon: c.direction === 'inbound' ? PhoneIncoming : PhoneOutgoing, title: `${c.direction === 'inbound' ? 'Incoming' : 'Dialling'} ${who}`, sub: agent ? `Ringing ${agent}` : 'Ringing', to: null };
  if (c.status === 'answered' && !c.endedAt) return { tone: 'live', Icon: c.direction === 'inbound' ? PhoneIncoming : PhoneOutgoing, title: `On a call with ${who}`, sub: agent || 'Live now', to: null };
  return {
    tone: c.direction === 'inbound' ? 'in' : 'out', Icon: c.direction === 'inbound' ? PhoneIncoming : PhoneOutgoing,
    title: `${c.direction === 'inbound' ? 'Call from' : 'Call to'} ${who}`,
    sub: [agent, c.disposition ? DISPOSITION_LABEL[c.disposition] : CALL_STATUS_LABEL[c.status], c.durationSec ? duration(c.durationSec) : null].filter(Boolean).join(', '),
    to: c.leadId && `/leads/${c.leadId}`,
  };
}

function ActivityFeed({ initial, showAgent }) {
  const sp = useSoftphone();
  const navigate = useNavigate();
  const [items, setItems] = useState(initial);
  const [fresh, setFresh] = useState(() => new Set());
  useEffect(() => { setItems(initial); }, [initial]);

  useEffect(() => {
    if (!sp?.subscribe) return undefined;
    const push = item => {
      setItems(list => [item, ...list.filter(x => x.id !== item.id)].slice(0, 14));
      setFresh(s => new Set(s).add(item.id));
    };
    const offs = [
      sp.subscribe('call:activity', c => push({ kind: 'call', id: `call:${c.id}`, at: c.startedAt, call: c })),
      sp.subscribe('call:analysed', ({ callId }) => setItems(list => {
        const call = list.find(x => x.kind === 'call' && x.call.id === callId)?.call;
        const item = { kind: 'analysed', id: `ai:${callId}`, at: new Date().toISOString(), leadName: call?.leadName };
        setFresh(s => new Set(s).add(item.id));
        return [item, ...list.filter(x => x.id !== item.id)].slice(0, 14);
      })),
      sp.subscribe('followup:created', f => push({ kind: 'followup', id: `fu:live:${Date.now()}`, at: new Date().toISOString(), followUp: { leadId: f.leadId, leadName: f.leadName || 'a customer', fromCall: true, scheduledAt: new Date().toISOString() } })),
    ];
    return () => offs.forEach(off => off());
  }, [sp?.subscribe]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Panel
      title="Live activity"
      description="Calls, conversions and follow-ups as they happen."
      actions={<span className={`mc-live-pill ${sp?.connected ? 'is-on' : ''}`}><span className="mc-live-dot" aria-hidden="true" />{sp?.connected ? 'Live' : 'Offline'}</span>}
      flush
    >
      {items.length === 0 ? <Empty title="Nothing yet">Calls and follow-ups will appear here as they happen.</Empty> : (
        <ol className="mc-feed" aria-live="polite">
          {items.map(item => {
            const d = describe(item, showAgent);
            return (
              <li key={item.id} className={`is-${d.tone} ${fresh.has(item.id) ? 'is-fresh' : ''}`} onClick={() => d.to && navigate(d.to)} style={{ cursor: d.to ? 'pointer' : 'default' }}>
                <span className="mc-feed-icon"><d.Icon size={14} /></span>
                <div className="mc-list-main"><div className="mc-cell-main">{d.title}</div><div className="mc-cell-sub">{d.sub}</div></div>
                <time className="mc-feed-time" dateTime={item.at}>{relative(item.at)}</time>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

// ── Branch comparison ──────────────────────────────────────────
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
