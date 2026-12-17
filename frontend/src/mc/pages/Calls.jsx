// Call log (everyone, scoped to what they may see) and the recording vault (administrators only).
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRightLeft, ChevronDown, ExternalLink, Pause, Play, PhoneIncoming, PhoneMissed, PhoneOutgoing, Search } from 'lucide-react';
import CallInsights, { QaChip } from '../CallInsights';
import { useAuth } from '../../context/AuthContext';
import { calls } from '../api';
import { CALL_STATUS_LABEL, DISPOSITION_LABEL, dateTime, duration, phone, rangeFor } from '../format';
import { Badge, Button, Empty, ErrorNote, Ext, Loading, PageHeader, Pager, Panel, useDebounced, useLoad } from '../ui';
import { useSoftphone } from '../softphone/SoftphoneContext';

const PAGE_SIZE = 25;
const RANGES = [['today', 'Today'], ['7d', '7 days'], ['30d', '30 days'], ['all', 'All time']];

export default function Calls({ vault = false }) {
  const { user } = useAuth();
  const isAdmin = ['super_admin', 'branch_admin'].includes(user.role);
  const isManager = user.role !== 'employee';
  const [range, setRange] = useState(vault ? '30d' : '7d');
  const [direction, setDirection] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null); // { id, play }
  useEffect(() => setPage(1), [range, direction, status, q]);

  const params = { ...(range === 'all' ? {} : rangeFor(range)), q: q || undefined, page, pageSize: PAGE_SIZE };
  const { data, error, loading, reload } = useLoad(
    () => (vault ? calls.recordings(params) : calls.list({ ...params, direction: direction || undefined, status: status || undefined })),
    [vault, range, direction, status, q, page],
  );

  // New calls appear without a reload.
  const sp = useSoftphone();
  useEffect(() => sp?.subscribe('call:activity', c => { if (['completed', 'missed', 'transferred', 'busy', 'canceled'].includes(c.status)) reload(); }), [sp, reload]);
  useEffect(() => sp?.subscribe('call:analysed', () => reload()), [sp, reload]);
  useEffect(() => { if (!isManager) reload(); }, [sp?.pending.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const title = vault ? 'Recordings' : user.role === 'employee' ? 'My calls' : 'Calls';
  const description = vault
    ? `Every answered call is recorded automatically. Only administrators can play recordings, and every play is written to the audit log.${user.role === 'branch_admin' ? ` Showing ${user.branch?.name}.` : ''}`
    : 'Every call on the two central numbers, with its outcome.';

  return (
    <>
      <PageHeader title={title} description={description}
        actions={!vault && <a className="mc-btn" href="/phone" target="_blank" rel="noopener"><ExternalLink size={15} />Open customer phone</a>} />
      {!vault && isManager && <LiveBoard />}
      <section className="mc-panel">
        <div className="mc-toolbar">
          <label className="mc-input-icon"><Search size={15} /><input className="mc-input" placeholder={isManager ? 'Search customer, phone, employee or extension' : 'Search customer or phone'} value={search} onChange={e => setSearch(e.target.value)} aria-label="Search calls" /></label>
          {!vault && (
            <>
              <select className="mc-select" value={direction} onChange={e => setDirection(e.target.value)} aria-label="Direction"><option value="">Incoming and outgoing</option><option value="inbound">Incoming</option><option value="outbound">Outgoing</option></select>
              <select className="mc-select" value={status} onChange={e => setStatus(e.target.value)} aria-label="Result"><option value="">Any result</option><option value="completed">Answered</option><option value="missed">Missed</option><option value="busy">Busy</option><option value="transferred">Transferred</option><option value="canceled">Cancelled</option></select>
            </>
          )}
          <div className="mc-seg" role="group" aria-label="Date range" style={{ marginLeft: 'auto' }}>
            {RANGES.map(([k, l]) => <button key={k} type="button" className={range === k ? 'is-active' : ''} aria-pressed={range === k} onClick={() => setRange(k)}>{l}</button>)}
          </div>
        </div>
        <ErrorNote error={error} onRetry={reload} />
        {!data && loading ? <Loading /> : data && data.items.length === 0 ? (
          <Empty title={vault ? 'No recordings in this period' : 'No calls in this period'}>{vault ? 'Recordings appear here as soon as an answered call ends.' : 'Calls appear here as soon as they end.'}</Empty>
        ) : data && (
          <div className="mc-table-wrap" style={{ opacity: loading ? 0.6 : 1 }}>
            <table className="mc-table">
              <thead><tr>
                <th>When</th><th>Call</th><th>Customer</th>{isManager && <th>Employee</th>}{user.role === 'super_admin' && <th>Branch</th>}
                <th className="num">Talk time</th><th>Outcome</th><th>Quality</th>{isAdmin && <th>Recording</th>}
              </tr></thead>
              <tbody>
                {data.items.map(c => (
                  <CallRow key={c.id} c={c} isManager={isManager} isAdmin={isAdmin} showBranch={user.role === 'super_admin'}
                    open={open?.id === c.id ? open : null}
                    onToggle={play => setOpen(o => (o?.id === c.id && o.play === play ? null : { id: c.id, play }))} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />}
      </section>
    </>
  );
}

// What the Recording column says when there is nothing to play yet. People's softphones upload their own
// recording just after the call; provider recordings (ARIA, Exotel) are fetched by the server.
function recordingLabel(c) {
  if (!c.answeredAt) return '—';
  if (c.recordingStatus === 'pending') return 'Fetching…';
  if (c.recordingStatus === 'failed') return 'Not available';
  if (c.mode?.startsWith('ai_')) return 'Not recorded';
  return 'Uploading…';
}

function CallIcon({ c }) {
  if (c.status === 'missed' && c.direction === 'inbound') return <PhoneMissed size={15} color="var(--danger)" />;
  if (c.status === 'transferred') return <ArrowRightLeft size={15} color="var(--muted)" />;
  return c.direction === 'inbound' ? <PhoneIncoming size={15} color="var(--line)" /> : <PhoneOutgoing size={15} color="var(--line)" />;
}

function CallRow({ c, isManager, isAdmin, showBranch, open, onToggle }) {
  const playing = !!open?.play;
  const cols = 7 + (isManager ? 1 : 0) + (showBranch ? 1 : 0) + (isAdmin ? 1 : 0);
  const statusKind = c.status === 'missed' ? 'missed' : c.status === 'completed' ? 'completed' : 'canceled';
  return (
    <>
      <tr>
        <td className="mc-nowrap mc-muted">{dateTime(c.startedAt)}</td>
        <td><span className="mc-row" style={{ gap: 6, flexWrap: 'nowrap' }}><CallIcon c={c} /><span className="mc-nowrap">{c.direction === 'inbound' ? 'Incoming' : 'Outgoing'}</span></span>
          <div className="mc-cell-sub">{c.transferredFromCallId ? 'Transferred in' : c.direction === 'inbound' && c.menuKey ? `Pressed ${c.menuKey} for ${c.menuLabel}` : c.direction === 'inbound' && c.dialedExtension ? `Dialled ext ${c.dialedExtension}` : ''}</div></td>
        <td>{c.leadId ? <Link to={`/leads/${c.leadId}`} className="mc-cell-main" style={{ color: 'inherit' }}>{c.leadName}</Link> : <span className="mc-cell-main">Unknown caller</span>}
          <div className="mc-cell-sub mc-nowrap">{phone(c.customerPhone)}</div></td>
        {isManager && <td>{c.employeeName ? <span className="mc-row" style={{ gap: 6, flexWrap: 'nowrap' }}><span className="mc-nowrap">{c.employeeName}</span>{c.extension && <Ext>{c.extension}</Ext>}</span> : c.mode?.startsWith('ai_') ? <span className="mc-mode" title="Handled by ARIA, the AI calling assistant">ARIA (AI)</span> : <span className="mc-muted">Nobody</span>}</td>}
        {showBranch && <td className="mc-muted mc-nowrap">{c.branchCode || '—'}</td>}
        <td className="num">{c.durationSec ? duration(c.durationSec) : <span className="mc-muted">—</span>}</td>
        <td>
          {c.dispositionStatus === 'awaiting_disposition' ? <Badge kind="pending">Awaiting disposition</Badge>
            : c.disposition ? <span>{DISPOSITION_LABEL[c.disposition] || c.disposition}</span>
              : <Badge kind={statusKind}>{CALL_STATUS_LABEL[c.status] || c.status}</Badge>}
          {c.dispositionNotes && <div className="mc-cell-sub mc-clamp" title={c.dispositionNotes}>{c.dispositionNotes}</div>}
        </td>
        <td>{c.qa ? <button type="button" className="mc-qa-toggle" onClick={() => onToggle(false)} aria-expanded={!!open} aria-label="Show AI summary and quality feedback"><QaChip qa={c.qa} /><ChevronDown size={14} className={open ? 'is-open' : ''} /></button>
          : <span className="mc-muted">—</span>}</td>
        {isAdmin && <td>{c.recording ? <Button size="sm" variant={playing ? 'primary' : undefined} onClick={() => onToggle(true)} aria-pressed={playing}>{playing ? <Pause size={14} /> : <Play size={14} />}{duration(c.recording.durationSec)}</Button> : <span className="mc-muted">{recordingLabel(c)}</span>}</td>}
      </tr>
      {open && (
        <tr className="mc-player-row"><td colSpan={cols}>
          {/* Same-origin request; the session cookie authorises it and the server audits the play. */}
          {playing && <audio controls autoPlay src={calls.recordingUrl(c.id)} style={{ width: '100%', marginBottom: 12 }} aria-label={`Recording of the call with ${c.leadName || phone(c.customerPhone)}`} />}
          {c.qa && <CallInsights callId={c.id} canRerun={isAdmin} qaStatus={c.qa.status} />}
        </td></tr>
      )}
    </>
  );
}

/** Supervisors: calls ringing or in progress right now, updated live. */
function LiveBoard() {
  const sp = useSoftphone();
  const { data, reload } = useLoad(() => calls.live(), []);
  useEffect(() => sp?.subscribe('call:activity', () => reload()), [sp, reload]);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t); }, []);
  const list = data?.calls || [];
  return (
    <div className="mc-section" style={{ marginTop: 0, marginBottom: 18 }}>
      <Panel title="Live now" description={list.length ? `${list.length} call${list.length === 1 ? '' : 's'} ringing or in progress` : 'No calls in progress right now'} flush>
        {list.length > 0 && (
          <ul className="mc-list">
            {list.map(c => (
              <li key={c.id}>
                <CallIcon c={c} />
                <div className="mc-list-main">
                  <div className="mc-cell-main">{c.leadName || 'Unknown caller'} <span className="mc-muted" style={{ fontWeight: 400 }}>{phone(c.customerPhone)}</span></div>
                  <div className="mc-cell-sub">{c.employeeName ? `${c.employeeName}, ext ${c.extension}` : 'Finding someone to answer'}</div>
                </div>
                <span className={`mc-signal mc-signal-${c.status === 'answered' ? 'on_call' : 'ringing'}`}><i />{c.status === 'answered' ? duration((Date.now() - new Date(c.answeredAt)) / 1000) : 'Ringing'}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
