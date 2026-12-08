// Phase 8: Compliance Centre. Do Not Call list, consent, ARIA call reviews, alerts, sensitive-access log,
// audit export and the compliance policy. Super Admin: every branch and every setting. Branch Admin: their
// branch, read-only policy. Every change made here is audited on the server.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Download, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { compliance, errorMessage } from '../api';
import { ROLE_LABEL, dateTime, duration, num, phone } from '../format';
import { Badge, Button, Empty, ErrorNote, Field, FormModal, Loading, PageHeader, Panel, useDebounced, useLoad, useToast } from '../ui';
import { ACTION_LABEL } from './Audit';

const TABS = [['overview', 'Overview'], ['dnd', 'Do Not Call'], ['consent', 'Consent'], ['reviews', 'ARIA call reviews'], ['access', 'Access log'], ['policy', 'Policy']];

export default function Compliance() {
  const { user } = useAuth();
  const [tab, setTab] = useState('overview');
  const superAdmin = user.role === 'super_admin';
  return (
    <>
      <PageHeader title="Compliance" description={superAdmin
        ? 'Do Not Call, consent, recording rules and who looked at what, across every branch. Checks run on the server before every call.'
        : `Do Not Call, consent and access records for ${user.branch?.name}. The Super Admin sets the policy.`} />
      <div className="mc-tabs" role="tablist" aria-label="Compliance sections">
        {TABS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'is-active' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'overview' && <Overview onOpen={setTab} />}
      {tab === 'dnd' && <DoNotCall superAdmin={superAdmin} />}
      {tab === 'consent' && <Consent />}
      {tab === 'reviews' && <Reviews />}
      {tab === 'access' && <AccessLog />}
      {tab === 'policy' && <Policy superAdmin={superAdmin} />}
    </>
  );
}

// ── Overview and alerts ──────────────────────────────────────────────────────
function Overview({ onOpen }) {
  const { data, error, loading, reload } = useLoad(() => compliance.overview(), []);
  const alerts = useLoad(() => compliance.alerts(), []);
  const [acking, setAcking] = useState(null);
  const [note, setNote] = useState('');
  const toast = useToast();
  if (!data && loading) return <Loading />;
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  const p = data.policy;
  const ack = async () => {
    await compliance.ackAlert(acking.key, note);
    toast('Alert acknowledged'); setAcking(null); setNote(''); alerts.reload(); reload();
  };
  const list = alerts.data?.alerts || [];
  return (
    <div className="mc-stack">
      <div className="mc-band" aria-label="Summary">
        <div><small>Numbers on Do Not Call</small><b>{num(data.suppressed)}</b></div>
        <div><small>Calls stopped (30 days)</small><b>{num(data.blockedAttempts30d)}</b></div>
        <div><small>Consent records (30 days)</small><b>{num(data.consents30d)}</b></div>
        <div><small>ARIA calls to review</small><b className={data.openReviews ? 'mc-text-warn' : ''}>{num(data.openReviews)}</b></div>
        <div><small>Open alerts</small><b className={data.alerts.active ? 'mc-text-danger' : ''}>{num(data.alerts.active)}</b></div>
      </div>

      <Panel title="Alerts" description="Worked out from the audit log and call records when this page opens, against the thresholds in Policy.">
        <ErrorNote error={alerts.error} onRetry={alerts.reload} />
        {!alerts.data && alerts.loading ? <Loading /> : list.length === 0 ? (
          <p className="mc-comp-ok"><CheckCircle2 size={16} aria-hidden="true" />Nothing unusual right now.</p>
        ) : (
          <ul className="mc-alerts">
            {list.map(a => (
              <li key={a.key} className={a.acknowledged ? 'is-acked' : `is-${a.severity}`}>
                <AlertTriangle size={16} aria-hidden="true" />
                <div>
                  <b>{a.title}</b>
                  <p>{a.detail}</p>
                  {a.acknowledged && <small>Acknowledged by {a.acknowledged.by} {dateTime(a.acknowledged.at)}{a.acknowledged.note ? `: ${a.acknowledged.note}` : ''}</small>}
                </div>
                {!a.acknowledged && <Button size="sm" onClick={() => setAcking(a)}>Acknowledge</Button>}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Rules in force" actions={<Button size="sm" onClick={() => onOpen('policy')}>Open policy</Button>}>
        <ul className="mc-comp-rules">
          <li><ShieldCheck size={15} aria-hidden="true" />Do Not Call is checked on the server before manual calls, ARIA campaign and callback calls, and at the provider. Calls customers make to us are never blocked.</li>
          <li><ShieldCheck size={15} aria-hidden="true" />{p.consent.requireForCampaigns ? 'ARIA campaigns call only numbers with recorded consent to calls.' : 'ARIA campaigns do not require recorded consent (Policy can turn this on).'}</li>
          <li><ShieldCheck size={15} aria-hidden="true" />{p.recordingNotice.enabled ? `ARIA starts every call with: “${p.recordingNotice.text}”` : 'ARIA does not say a recording notice (Policy can turn this on).'}</li>
          <li><ShieldCheck size={15} aria-hidden="true" />{p.retention.recordingDays ? `Recordings are kept ${p.retention.recordingDays} days${p.retention.autoPurge ? ', removed automatically each day' : ', removed when the Super Admin runs it'}.` : 'Recordings are kept until removed by hand.'}</li>
        </ul>
      </Panel>

      {acking && (
        <FormModal title="Acknowledge alert" description={acking.title} submitLabel="Acknowledge" onClose={() => setAcking(null)} onSubmit={ack}>
          <Field label="What was done (optional)" hint="Shown with the alert and kept in the audit log.">
            <input className="mc-input" maxLength={300} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Spoke to the agent; list was out of date" />
          </Field>
        </FormModal>
      )}
    </div>
  );
}

// ── Do Not Call ──────────────────────────────────────────────────────────────
function DoNotCall({ superAdmin }) {
  const [q, setQ] = useState('');
  const [removed, setRemoved] = useState(false);
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useLoad(() => compliance.suppression({ q: dq || undefined, includeRemoved: removed ? 'true' : undefined }), [dq, removed]);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [form, setForm] = useState({ phone: '', reason: '' });
  const [why, setWhy] = useState('');
  const toast = useToast();

  const add = async () => {
    const r = await compliance.suppress({ phone: form.phone, reason: form.reason || undefined });
    toast(r.added ? 'Number added to Do Not Call' : 'This number was already on the list');
    setAdding(false); setForm({ phone: '', reason: '' }); reload();
  };
  const remove = async () => {
    await compliance.unsuppress(removing.phone, why);
    toast('Number taken off Do Not Call'); setRemoving(null); setWhy(''); reload();
  };
  return (
    <Panel flush title="Do Not Call list" description="Numbers no one in the organisation can call, from any branch, by hand or by ARIA."
      actions={<Button size="sm" variant="primary" onClick={() => setAdding(true)}>Add a number</Button>}>
      <div className="mc-toolbar" style={{ padding: '12px 18px', margin: 0 }}>
        <input className="mc-input" style={{ maxWidth: 260 }} type="search" placeholder="Search number or lead" value={q} onChange={e => setQ(e.target.value)} aria-label="Search the Do Not Call list" />
        <label className="mc-check"><input type="checkbox" checked={removed} onChange={e => setRemoved(e.target.checked)} />Show numbers taken off the list</label>
      </div>
      <ErrorNote error={error} onRetry={reload} />
      {!data && loading ? <Loading /> : data && (data.entries.length === 0 ? <Empty title={q ? 'No match' : 'No numbers yet'}>Numbers join automatically when a lead is marked Do Not Call, when a customer asks ARIA not to call, or when consent to calls is withdrawn.</Empty> : (
        <div className="mc-table-wrap">
          <table className="mc-table">
            <thead><tr><th>Number</th><th>Why</th><th>Lead</th><th>Added</th>{superAdmin && <th />}</tr></thead>
            <tbody>
              {data.entries.map(e => (
                <tr key={e.phone} className={e.removedAt ? 'is-muted' : ''}>
                  <td className="mc-nowrap">{phone(e.phone)}{e.removedAt && <div className="mc-cell-sub">Taken off {dateTime(e.removedAt)} by {e.removedBy}: {e.removalReason}</div>}</td>
                  <td>{e.sourceLabel}{e.reason && e.reason !== e.sourceLabel && <div className="mc-cell-sub">{e.reason}</div>}</td>
                  <td>{e.leadId ? <Link to={`/leads/${e.leadId}`}>{e.leadName || 'Lead'}</Link> : <span className="mc-muted">—</span>}{e.branchName && <div className="mc-cell-sub">{e.branchName}</div>}</td>
                  <td className="mc-nowrap mc-muted">{dateTime(e.createdAt)}{e.addedBy && <div className="mc-cell-sub">{e.addedBy}</div>}</td>
                  {superAdmin && <td className="num">{!e.removedAt && <Button size="sm" variant="ghost" onClick={() => setRemoving(e)}>Take off</Button>}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {adding && (
        <FormModal title="Add a number to Do Not Call" description="Takes effect at once for every branch, for people and for ARIA." submitLabel="Add number" onClose={() => setAdding(false)} onSubmit={add}>
          <Field label="Phone number"><input className="mc-input" required inputMode="tel" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} placeholder="+91 98765 43210" /></Field>
          <Field label="Reason (optional)"><input className="mc-input" maxLength={300} value={form.reason} onChange={e => setForm(f => ({ ...f, reason: e.target.value }))} placeholder="e.g. Asked by e-mail not to be called" /></Field>
        </FormModal>
      )}
      {removing && (
        <FormModal danger title={`Take ${phone(removing.phone)} off Do Not Call?`} description="People and ARIA will be able to call this number again. Do this only with the customer's clear agreement." submitLabel="Take off the list" onClose={() => setRemoving(null)} onSubmit={remove}>
          <Field label="Why" hint="Kept in the audit log.">
            <input className="mc-input" required minLength={5} maxLength={300} value={why} onChange={e => setWhy(e.target.value)} placeholder="e.g. Customer signed a new consent form on 8 Dec" />
          </Field>
        </FormModal>
      )}
    </Panel>
  );
}

// ── Consent ──────────────────────────────────────────────────────────────────
const STATE_LABEL = { granted: 'Given', withdrawn: 'Withdrawn' };
function Consent() {
  const [search, setSearch] = useState('');
  const [active, setActive] = useState('');
  const { data, error, loading, reload } = useLoad(() => compliance.consents(active ? { phone: active } : {}), [active]);
  const [recording, setRecording] = useState(false);
  return (
    <div className="mc-stack">
      <Panel flush title="Consent records" description="What each customer agreed to, how and when. Withdrawing consent to calls also adds the number to Do Not Call."
        actions={<Button size="sm" variant="primary" onClick={() => setRecording(true)}>Record consent</Button>}>
        <form className="mc-toolbar" style={{ padding: '12px 18px', margin: 0 }} onSubmit={e => { e.preventDefault(); setActive(search.trim()); }}>
          <input className="mc-input" style={{ maxWidth: 240 }} inputMode="tel" placeholder="Phone number" value={search} onChange={e => setSearch(e.target.value)} aria-label="Find consent for a phone number" />
          <Button type="submit" size="sm">Find</Button>
          {active && <Button size="sm" variant="ghost" onClick={() => { setActive(''); setSearch(''); }}>Show recent</Button>}
        </form>
        <ErrorNote error={error} onRetry={reload} />
        {!data && loading ? <Loading /> : data && (
          <>
            {data.state && (
              <div className="mc-row" style={{ padding: '0 18px 12px', gap: 8 }}>
                {Object.entries(data.purposes).map(([k, l]) => <Badge key={k} kind={data.state[k] === 'granted' ? 'completed' : data.state[k] === 'withdrawn' ? 'dnd' : undefined}>{l}: {STATE_LABEL[data.state[k]] || 'Nothing recorded'}</Badge>)}
              </div>
            )}
            {data.history.length === 0 ? <Empty title={active ? 'Nothing recorded for this number' : 'No consent recorded yet'}>Record consent from a lead's page, or here.</Empty> : <ConsentTable rows={data.history} />}
          </>
        )}
      </Panel>
      {recording && <ConsentForm phoneNumber={active} onClose={() => setRecording(false)} onSaved={() => { setRecording(false); reload(); }} />}
    </div>
  );
}

export function ConsentTable({ rows }) {
  return (
    <div className="mc-table-wrap">
      <table className="mc-table">
        <thead><tr><th>When</th><th>Number</th><th>For</th><th>Status</th><th>How</th><th>Recorded by</th></tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.id}>
              <td className="mc-nowrap mc-muted">{dateTime(r.capturedAt)}</td>
              <td className="mc-nowrap">{phone(r.phone)}{r.leadName && <div className="mc-cell-sub">{r.leadName}</div>}</td>
              <td>{r.purposeLabel}</td>
              <td><Badge kind={r.status === 'granted' ? 'completed' : 'dnd'}>{STATE_LABEL[r.status]}</Badge></td>
              <td>{r.sourceLabel}{r.evidence && <div className="mc-cell-sub">{r.evidence}</div>}</td>
              <td className="mc-muted">{r.recordedBy}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const PURPOSES = { calls: 'Sales and service calls', recording: 'Call recording', marketing: 'Marketing messages' };
const SOURCES = { verbal_on_call: 'Said yes on a call', web_form: 'Web form', written: 'Signed form or email', imported: 'Imported list', other: 'Other' };
/** Used here and on a lead's page (with leadId). */
export function ConsentForm({ leadId, phoneNumber = '', onClose, onSaved }) {
  const [f, setF] = useState({ phone: phoneNumber, purpose: 'calls', status: 'granted', source: 'verbal_on_call', evidence: '' });
  const toast = useToast();
  const set = k => e => setF(x => ({ ...x, [k]: e.target.value }));
  const save = async () => {
    const r = await compliance.recordConsent({ ...(leadId ? { leadId } : { phone: f.phone }), purpose: f.purpose, status: f.status, source: f.source, evidence: f.evidence || undefined });
    toast(r.suppressed ? 'Consent withdrawn. The number is now on Do Not Call.' : 'Consent recorded');
    onSaved?.(r);
  };
  return (
    <FormModal title={f.status === 'withdrawn' ? 'Record withdrawn consent' : 'Record consent'} submitLabel="Save" onClose={onClose} onSubmit={save}
      description="Record only what the customer actually said or signed.">
      {!leadId && <Field label="Phone number"><input className="mc-input" required inputMode="tel" value={f.phone} onChange={set('phone')} /></Field>}
      <div className="mc-grid-2" style={{ gap: 12 }}>
        <Field label="For"><select className="mc-select" value={f.purpose} onChange={set('purpose')}>{Object.entries(PURPOSES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Status"><select className="mc-select" value={f.status} onChange={set('status')}><option value="granted">Given</option><option value="withdrawn">Withdrawn</option></select></Field>
      </div>
      <Field label="How it was captured"><select className="mc-select" value={f.source} onChange={set('source')}>{Object.entries(SOURCES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="Evidence (optional)" hint="Where the proof is, e.g. a form number or the call date."><input className="mc-input" maxLength={300} value={f.evidence} onChange={set('evidence')} /></Field>
      {f.purpose === 'calls' && f.status === 'withdrawn' && <p className="mc-note-warn">This also adds the number to the Do Not Call list for every branch.</p>}
    </FormModal>
  );
}

// ── ARIA call reviews ────────────────────────────────────────────────────────
function Reviews() {
  const [status, setStatus] = useState('open');
  const { data, error, loading, reload } = useLoad(() => compliance.reviews(status), [status]);
  const [reviewing, setReviewing] = useState(null);
  const [form, setForm] = useState({ outcome: 'ok', note: '' });
  const toast = useToast();
  const save = async () => {
    await compliance.review(reviewing.callId, form);
    toast('Review saved'); setReviewing(null); setForm({ outcome: 'ok', note: '' }); reload();
  };
  return (
    <Panel flush title="ARIA calls to check" description="Answered ARIA calls from the last 30 days with a compliance miss, a do-not-call request or no clear outcome."
      actions={<div className="mc-seg" role="group" aria-label="Show">{[['open', 'To review'], ['reviewed', 'Reviewed'], ['all', 'All']].map(([k, l]) => <button key={k} type="button" className={status === k ? 'is-active' : ''} aria-pressed={status === k} onClick={() => setStatus(k)}>{l}</button>)}</div>}>
      <ErrorNote error={error} onRetry={reload} />
      {!data && loading ? <Loading /> : data && (data.calls.length === 0 ? <Empty title={status === 'open' ? 'Nothing to review' : 'No reviewed calls'}>ARIA calls that need a person's check appear here.</Empty> : (
        <div className="mc-table-wrap">
          <table className="mc-table">
            <thead><tr><th>When</th><th>Customer</th><th>Why</th><th>Review</th><th /></tr></thead>
            <tbody>
              {data.calls.map(c => (
                <tr key={c.callId}>
                  <td className="mc-nowrap mc-muted">{dateTime(c.at)}<div className="mc-cell-sub">{c.kind}{c.durationSec ? `, ${duration(c.durationSec)}` : ''}</div></td>
                  <td>{c.leadId ? <Link to={`/leads/${c.leadId}`}>{c.leadName || 'Lead'}</Link> : <span className="mc-muted">Unknown caller</span>}{c.branchName && <div className="mc-cell-sub">{c.branchName}</div>}</td>
                  <td>{c.reasons.join('. ')}</td>
                  <td>{c.review ? <><Badge kind={c.review.outcome === 'ok' ? 'completed' : 'missed'}>{c.review.outcome === 'ok' ? 'No issue' : 'Action needed'}</Badge><div className="mc-cell-sub">{c.review.by}{c.review.note ? `: ${c.review.note}` : ''}</div></> : <span className="mc-muted">Not reviewed</span>}</td>
                  <td className="num"><Button size="sm" variant={c.review ? 'ghost' : undefined} onClick={() => { setReviewing(c); setForm({ outcome: c.review?.outcome || 'ok', note: c.review?.note || '' }); }}>{c.review ? 'Change' : 'Review'}</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {reviewing && (
        <FormModal title="Review ARIA call" description={`${reviewing.leadName || 'Unknown caller'}: ${reviewing.reasons.join('. ')}`} submitLabel="Save review" onClose={() => setReviewing(null)} onSubmit={save}>
          <div className="mc-seg" role="radiogroup" aria-label="Outcome">
            {[['ok', 'No issue'], ['action_needed', 'Action needed']].map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={form.outcome === k} className={form.outcome === k ? 'is-active' : ''} onClick={() => setForm(f => ({ ...f, outcome: k }))}>{l}</button>)}
          </div>
          <Field label={form.outcome === 'action_needed' ? 'What needs to happen' : 'Note (optional)'}>
            <input className="mc-input" required={form.outcome === 'action_needed'} minLength={form.outcome === 'action_needed' ? 5 : undefined} maxLength={500} value={form.note} onChange={e => setForm(f => ({ ...f, note: e.target.value }))} />
          </Field>
          {reviewing.leadId && <p className="mc-muted" style={{ margin: 0, fontSize: 13 }}>The transcript and AI review are on the call, in the <Link to={`/leads/${reviewing.leadId}`}>lead's timeline</Link>.</p>}
        </FormModal>
      )}
    </Panel>
  );
}

// ── Access log and export ────────────────────────────────────────────────────
const isoDay = d => d.toISOString().slice(0, 10);
function AccessLog() {
  const [action, setAction] = useState('');
  const { data, error, loading, reload } = useLoad(() => compliance.accessLog(action ? { action } : {}), [action]);
  const [from, setFrom] = useState(isoDay(new Date(Date.now() - 30 * 86400000)));
  const [to, setTo] = useState(isoDay(new Date()));
  const exportUrl = compliance.auditCsvUrl({ from: new Date(`${from}T00:00:00`).toISOString(), to: new Date(`${to}T23:59:59`).toISOString() });
  return (
    <div className="mc-stack">
      <Panel title="Export the audit log" description="Every audited action in the period, as a CSV file for a spreadsheet. The export itself is audited.">
        <div className="mc-row" style={{ alignItems: 'flex-end', gap: 12 }}>
          <Field label="From"><input className="mc-input" type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} /></Field>
          <Field label="To"><input className="mc-input" type="date" value={to} min={from} max={isoDay(new Date())} onChange={e => setTo(e.target.value)} /></Field>
          <a className="mc-btn" href={exportUrl} download><Download size={15} aria-hidden="true" />Download CSV</a>
        </div>
      </Panel>
      <Panel flush title="Sensitive access" description="Recording plays and refusals, transcript views, failed sign-ins, and changes to telephony and compliance settings."
        actions={data && <select className="mc-select" style={{ width: 220 }} value={action} onChange={e => setAction(e.target.value)} aria-label="Filter by action"><option value="">All sensitive actions</option>{data.actions.map(a => <option key={a} value={a}>{ACTION_LABEL[a] || a}</option>)}</select>}>
        <ErrorNote error={error} onRetry={reload} />
        {!data && loading ? <Loading /> : data && (data.events.length === 0 ? <Empty title="Nothing recorded" /> : (
          <div className="mc-table-wrap">
            <table className="mc-table">
              <thead><tr><th>When</th><th>Who</th><th>What</th><th>Branch</th><th>From</th></tr></thead>
              <tbody>
                {data.events.map(e => (
                  <tr key={e.id}>
                    <td className="mc-nowrap mc-muted">{dateTime(e.createdAt)}</td>
                    <td>{e.actorName || <span className="mc-muted">{e.action === 'auth.login_failed' ? (e.detail?.email || 'Unknown') : 'System'}</span>}{e.actorRole && <div className="mc-cell-sub">{ROLE_LABEL[e.actorRole] || e.actorRole}</div>}</td>
                    <td style={{ color: /failed|denied/.test(e.action) ? 'var(--danger)' : undefined }}>{ACTION_LABEL[e.action] || e.action}{e.detail?.lead && <div className="mc-cell-sub">{e.detail.lead}</div>}</td>
                    <td className="mc-muted">{e.branchName || '—'}</td>
                    <td className="mc-muted mc-nowrap">{e.ip || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </Panel>
    </div>
  );
}

// ── Policy and retention ─────────────────────────────────────────────────────
const ALERT_FIELDS = [
  ['dndAttemptsPerDay', 'Do Not Call attempts by one person in a day'],
  ['failedLoginsPerHour', 'Failed sign-ins in an hour'],
  ['recordingPlaysPerHour', 'Recordings played by one person in an hour'],
  ['providerFailuresPerHour', 'Provider call failures in an hour'],
  ['volumeSpikeFactor', 'Branch calls today, times the usual daily number'],
];
function Policy({ superAdmin }) {
  const { data, error, loading, reload } = useLoad(() => compliance.policy(), []);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  if (!data && loading) return <Loading />;
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  const p = draft || data.policy;
  const edit = (section, key, value) => setDraft({ ...p, [section]: { ...p[section], [key]: value } });
  const ro = !data.canEdit;
  const save = async e => {
    e.preventDefault(); setBusy(true);
    try {
      const r = await compliance.savePolicy({ recordingNotice: p.recordingNotice, retention: p.retention, consent: p.consent, alerts: p.alerts });
      toast(r.changed.length ? 'Policy saved' : 'Nothing changed'); setDraft(null); reload();
    } catch (err) { toast(errorMessage(err), 'error'); } finally { setBusy(false); }
  };
  const days = v => (v === '' ? null : Number(v));
  return (
    <div className="mc-stack">
    <form className="mc-stack" onSubmit={save}>
      {ro && <p className="mc-note">Only the Super Admin can change the policy.</p>}
      <fieldset className="mc-comp-fieldset" disabled={ro}>
        <Panel title="Recording notice" description="Said by ARIA before its greeting on every call. For people's calls over Exotel, add the same notice as a greeting in the Exotel call flow.">
          <label className="mc-check"><input type="checkbox" checked={p.recordingNotice.enabled} onChange={e => edit('recordingNotice', 'enabled', e.target.checked)} />ARIA says the recording notice</label>
          <Field label="Notice"><input className="mc-input" minLength={10} maxLength={200} value={p.recordingNotice.text} onChange={e => edit('recordingNotice', 'text', e.target.value)} /></Field>
        </Panel>
        <Panel title="Consent for campaigns">
          <label className="mc-check"><input type="checkbox" checked={p.consent.requireForCampaigns} onChange={e => edit('consent', 'requireForCampaigns', e.target.checked)} />ARIA campaigns call only numbers with recorded consent to calls</label>
        </Panel>
        <Panel title="Keeping recordings and transcripts" description="Leave empty to keep them until removed by hand. Scores, summaries and call records are always kept.">
          <div className="mc-grid-2" style={{ gap: 12 }}>
            <Field label="Days to keep recordings"><input className="mc-input" type="number" min={7} max={3650} value={p.retention.recordingDays ?? ''} onChange={e => edit('retention', 'recordingDays', days(e.target.value))} placeholder="Keep" /></Field>
            <Field label="Days to keep transcripts"><input className="mc-input" type="number" min={7} max={3650} value={p.retention.transcriptDays ?? ''} onChange={e => edit('retention', 'transcriptDays', days(e.target.value))} placeholder="Keep" /></Field>
          </div>
          <label className="mc-check"><input type="checkbox" checked={p.retention.autoPurge} onChange={e => edit('retention', 'autoPurge', e.target.checked)} />Remove them automatically once a day</label>
        </Panel>
        <Panel title="Alert thresholds">
          <div className="mc-grid-2" style={{ gap: 12 }}>
            {ALERT_FIELDS.map(([k, l]) => <Field key={k} label={l}><input className="mc-input" type="number" min={1} value={p.alerts[k]} onChange={e => edit('alerts', k, Number(e.target.value))} /></Field>)}
          </div>
        </Panel>
      </fieldset>
      {!ro && (
        <div className="mc-row">
          <Button type="submit" variant="primary" loading={busy} disabled={!draft}>Save policy</Button>
          {draft && <Button onClick={() => setDraft(null)}>Discard changes</Button>}
          {data.policy.updatedAt && <span className="mc-muted" style={{ fontSize: 12.5 }}>Last changed {dateTime(data.policy.updatedAt)}</span>}
        </div>
      )}
    </form>
      {superAdmin && <Retention saved={data.policy} dirty={Boolean(draft)} />}
      <p className="mc-muted" style={{ fontSize: 12.5 }}>MY CONNECT records and enforces these settings. Whether they meet TRAI (TCCCPR, DLT) or DPDP Act requirements has to be confirmed by your business and its advisers.</p>
    </div>
  );
}

function Retention({ saved, dirty }) {
  const { data, error, loading, reload } = useLoad(() => compliance.retentionPreview(), [saved.retention.recordingDays, saved.retention.transcriptDays]);
  const [confirming, setConfirming] = useState(false);
  const toast = useToast();
  const run = async () => {
    const r = await compliance.runRetention();
    toast(`Removed ${r.recordings} recording${r.recordings === 1 ? '' : 's'} and ${r.transcripts} transcript${r.transcripts === 1 ? '' : 's'}`);
    setConfirming(false); reload();
  };
  const mb = b => `${(b / 1048576).toFixed(1)} MB`;
  const nothingSet = data && !data.recordingDays && !data.transcriptDays;
  return (
    <Panel title="Remove old recordings now" description="Uses the saved policy. Check what would go before removing anything.">
      <ErrorNote error={error} onRetry={reload} />
      {!data && loading ? <Loading /> : data && (nothingSet ? <p className="mc-muted" style={{ margin: 0 }}>No retention period is saved, so nothing is due for removal.</p> : (
        <div className="mc-row" style={{ justifyContent: 'space-between' }}>
          <p style={{ margin: 0 }}>{num(data.recordings)} recording{data.recordings === 1 ? '' : 's'} ({mb(data.bytes)}) and {num(data.transcripts)} transcript{data.transcripts === 1 ? '' : 's'} are past their time.</p>
          <Button variant="danger" disabled={dirty || (!data.recordings && !data.transcripts)} title={dirty ? 'Save or discard your policy changes first' : undefined} onClick={() => setConfirming(true)}>Remove now</Button>
        </div>
      ))}
      {confirming && (
        <FormModal danger title="Remove old recordings and transcripts?" submitLabel="Remove permanently" onClose={() => setConfirming(false)} onSubmit={run}
          description={`${num(data.recordings)} recording files will be deleted from storage and ${num(data.transcripts)} transcripts cleared. This cannot be undone. Scores and call records stay.`}>
          <p className="mc-muted" style={{ margin: 0, fontSize: 13 }}>The run is recorded in the audit log.</p>
        </FormModal>
      )}
    </Panel>
  );
}
