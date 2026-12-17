import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, Building, CalendarPlus, Check, Mail, MapPin, Pencil, Phone, PhoneIncoming, PhoneOutgoing, UserPlus,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { crm, errorMessage, org } from '../api';
import {
  DISPOSITION_LABEL, LEAD_STATUSES, SOURCE_LABEL, STATUS_LABEL, CALL_STATUS_LABEL, date, dateTime, dueLabel, duration, inr, phone, relative, toLocalInput,
} from '../format';
import {
  Badge, Button, Empty, ErrorNote, Ext, Field, FormModal, Loading, Panel, PriorityBadge, StatusBadge, useLoad, useToast,
} from '../ui';
import { AssignModal } from './Leads';
import { LeadSuggestion } from '../LeadSuggestion';
import { LeadCompliance } from '../LeadCompliance';
import { LeadBriefPanel } from '../CustomerBrief';
import CallButton from '../softphone/CallButton';
import { useSoftphone } from '../softphone/SoftphoneContext';

const TYPE_LABEL = {
  outbound_call: 'Outgoing call', inbound_call: 'Incoming call', ai_call: 'ARIA call (AI)', note: 'Note', follow_up: 'Follow-up',
  transfer: 'Call transferred', status_change: 'Status changed', assignment: 'Owner changed', import: 'Imported',
};

export default function LeadDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const { data, error, loading, reload, setData } = useLoad(() => crm.lead(id), [id]);
  // Refresh the timeline when a call on this screen ends or its disposition is filed.
  const sp = useSoftphone();
  const pendingCount = sp?.pending.length;
  const firstRun = useRef(true);
  useEffect(() => { if (firstRun.current) { firstRun.current = false; return; } reload(); }, [pendingCount]); // eslint-disable-line react-hooks/exhaustive-deps
  const isManager = user.role !== 'employee';
  const people = useLoad(() => (isManager ? org.users({}) : Promise.resolve({ users: [] })), [isManager]);
  const [modal, setModal] = useState(null);

  if (error && !data) return <><BackLink /><ErrorNote error={error} onRetry={reload} /></>;
  if (!data) return <Loading />;
  const { lead, timeline, followUps, calls } = data;
  const assignees = (people.data?.users || []).filter(u => ['employee', 'team_leader'].includes(u.role) && u.branchId === lead.branchId);

  const patch = async (body, message) => {
    try {
      const { lead: next } = await crm.updateLead(lead.id, body);
      setData(d => ({ ...d, lead: next }));
      toast(message);
      reload();
    } catch (e) { toast(errorMessage(e), 'error'); }
  };

  const pendingFollowUps = followUps.filter(f => f.status === 'pending');
  const closed = ['converted', 'lost', 'dnd'].includes(lead.status);

  return (
    <>
      <BackLink />
      <div className="mc-360-head" style={{ marginBottom: 20 }}>
        <div>
          <div className="mc-row" style={{ gap: 10 }}>
            <h1 className="mc-360-name">{lead.name}</h1>
            <StatusBadge status={lead.status} />
            <PriorityBadge priority={lead.priority} />
          </div>
          <div className="mc-360-meta">
            <span><Phone size={14} />{phone(lead.phone)}</span>
            {lead.company && <span><Building size={14} />{lead.company}</span>}
            {lead.city && <span><MapPin size={14} />{lead.city}</span>}
            {lead.email && <span><Mail size={14} />{lead.email}</span>}
          </div>
        </div>
        <div className="mc-head-actions">
          <Button onClick={() => setModal('edit')}><Pencil size={15} />Edit details</Button>
          {!closed && <Button onClick={() => setModal('followup')}><CalendarPlus size={15} />Schedule follow-up</Button>}
          <CallButton lead={lead} label={`Call ${lead.name.split(' ')[0]}`} />
        </div>
      </div>

      <div className="mc-360">
        <div className="mc-stack" style={{ gap: 20 }}>
          <LeadBriefPanel leadId={lead.id} key={lead.id} />
          <NoteComposer leadId={lead.id} onSaved={() => { toast('Note added'); reload(); }} />
          <Panel title="Interaction history" description="Every call, note, follow-up and change, newest first." flush>
            {timeline.length === 0 ? <Empty title="No activity yet" /> : (
              <ul className="mc-timeline">
                {timeline.map(t => (
                  <li key={t.id} className={`is-${t.call ? 'call' : t.type}`}>
                    <div className="mc-timeline-head">
                      <strong style={{ fontWeight: 500 }}>{TYPE_LABEL[t.type] || t.type}</strong>
                      {t.disposition && <Badge>{DISPOSITION_LABEL[t.disposition] || t.disposition}</Badge>}
                      {t.call && t.call.durationSec > 0 && <span className="mc-muted" style={{ fontSize: 12.5 }}>{duration(t.call.durationSec)}</span>}
                      <time dateTime={t.createdAt} title={dateTime(t.createdAt)}>{relative(t.createdAt)}</time>
                    </div>
                    {t.notes && <p>{t.notes}</p>}
                    {t.employeeName && <div className="mc-cell-sub" style={{ marginTop: 3 }}>{t.employeeName}{t.employeeExtension ? `, ext ${t.employeeExtension}` : ''}</div>}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <div className="mc-stack" style={{ gap: 20 }}>
          <LeadSuggestion lead={lead} onChanged={reload} />
          <Panel title="Lead">
            <div className="mc-stack" style={{ gap: 12 }}>
              <Field label="Status">
                <select className="mc-select" value={lead.status} onChange={e => patch({ status: e.target.value }, `Status changed to ${STATUS_LABEL[e.target.value]}`)}>
                  {LEAD_STATUSES.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                </select>
              </Field>
              <Field label="Priority">
                <select className="mc-select" value={lead.priority} onChange={e => patch({ priority: e.target.value }, 'Priority updated')}>
                  <option value="hot">Hot</option><option value="warm">Warm</option><option value="cold">Cold</option>
                </select>
              </Field>
              <dl className="mc-dl" style={{ marginTop: 4 }}>
                <dt>Owner</dt>
                <dd>{lead.assigneeName ? <span className="mc-row" style={{ gap: 6 }}>{lead.assigneeName}<Ext>{lead.assigneeExtension}</Ext></span> : <span className="mc-muted">Unassigned</span>}
                  {isManager && <div><button className="mc-btn mc-btn-sm mc-btn-ghost" style={{ paddingLeft: 0, color: 'var(--line)' }} onClick={() => setModal('assign')}><UserPlus size={14} />{lead.assigneeName ? 'Reassign' : 'Assign'}</button></div>}
                </dd>
                {lead.teamName && <><dt>Team</dt><dd>{lead.teamName}</dd></>}
                <dt>Branch</dt><dd>{lead.branchName}</dd>
                <dt>Deal value</dt><dd>{lead.dealValue != null ? inr(lead.dealValue) : <span className="mc-muted">Not set</span>}</dd>
                <dt>Source</dt><dd>{SOURCE_LABEL[lead.source] || lead.source}</dd>
                <dt>Added</dt><dd>{date(lead.createdAt)}</dd>
                <dt>Last call</dt><dd>{lead.lastCallAt ? relative(lead.lastCallAt) : 'Never'}</dd>
                {lead.notes && <><dt>Notes</dt><dd>{lead.notes}</dd></>}
              </dl>
            </div>
          </Panel>

          <Panel title="Follow-ups" flush actions={!closed && <Button size="sm" onClick={() => setModal('followup')}><CalendarPlus size={14} />Schedule</Button>}>
            {followUps.length === 0 ? <Empty title="No follow-ups">{closed ? 'This lead is closed.' : 'Schedule one so this lead is not forgotten.'}</Empty> : (
              <ul className="mc-list">
                {[...pendingFollowUps.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)), ...followUps.filter(f => f.status !== 'pending')].map(f => (
                  <FollowUpRow key={f.id} f={f} onChanged={msg => { toast(msg); reload(); }} />
                ))}
              </ul>
            )}
          </Panel>

          <LeadCompliance lead={lead} onChanged={reload} />

          <Panel title="Calls" flush description="Call recordings are available to administrators only.">
            {calls.length === 0 ? <Empty title="No calls yet" /> : (
              <ul className="mc-list">
                {calls.map(c => {
                  const Icon = c.direction === 'inbound' ? PhoneIncoming : PhoneOutgoing;
                  const missed = ['missed', 'failed', 'busy'].includes(c.status);
                  return (
                    <li key={c.id}>
                      <span className={`mc-direction ${missed ? 'is-missed' : c.direction === 'inbound' ? 'is-inbound' : ''}`}><Icon size={14} /></span>
                      <div className="mc-list-main">
                        <div className="mc-cell-main">{c.disposition ? DISPOSITION_LABEL[c.disposition] : CALL_STATUS_LABEL[c.status]}</div>
                        <div className="mc-cell-sub">{c.employeeName ? `${c.employeeName}${c.extension ? `, ext ${c.extension}` : ''}` : c.mode?.startsWith('ai_') ? 'ARIA (AI)' : ''}</div>
                        {c.aiSummary && <div className="mc-cell-sub" style={{ marginTop: 3, color: 'var(--ink-2)' }}>{c.aiSummary}</div>}
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: 13 }}>{missed ? CALL_STATUS_LABEL[c.status] : duration(c.durationSec)}</div>
                        <div className="mc-cell-sub mc-nowrap">{dateTime(c.startedAt)}</div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        </div>
      </div>

      {modal === 'edit' && <EditLeadModal lead={lead} onClose={() => setModal(null)} onDone={next => { setData(d => ({ ...d, lead: next })); setModal(null); toast('Lead updated'); }} />}
      {modal === 'followup' && <FollowUpModal lead={lead} assignees={assignees} isManager={isManager} onClose={() => setModal(null)} onDone={() => { setModal(null); toast('Follow-up scheduled'); reload(); }} />}
      {modal === 'assign' && <AssignModal ids={[lead.id]} current={lead.assignedTo} assignees={assignees} canUnassign={user.role === 'super_admin' || user.role === 'branch_admin'} onClose={() => setModal(null)} onDone={r => { setModal(null); toast(r.assignee ? `Assigned to ${r.assignee.name}` : 'Lead unassigned'); reload(); }} />}
    </>
  );
}

const BackLink = () => <Link to="/leads" className="mc-back"><ArrowLeft size={15} />Leads</Link>;

function NoteComposer({ leadId, onSaved }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async e => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true); setError('');
    try { await crm.addNote(leadId, text.trim()); setText(''); onSaved(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <form className="mc-panel mc-panel-body mc-stack" style={{ gap: 10 }} onSubmit={save}>
      <ErrorNote error={error} />
      <label className="mc-field"><span>Add a note</span>
        <textarea className="mc-textarea" style={{ minHeight: 64 }} maxLength={2000} placeholder="What did the customer say? What happens next?" value={text} onChange={e => setText(e.target.value)} />
      </label>
      <div className="mc-row" style={{ justifyContent: 'flex-end' }}><Button type="submit" variant="primary" size="sm" loading={busy} disabled={!text.trim()}>Save note</Button></div>
    </form>
  );
}

function FollowUpRow({ f, onChanged }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const act = async (body, msg) => {
    setBusy(true);
    try { await crm.updateFollowUp(f.id, body); onChanged(msg); } catch (e) { toast(errorMessage(e), 'error'); setBusy(false); }
  };
  return (
    <li>
      <div className="mc-list-main">
        <div className="mc-cell-main" style={{ color: f.isOverdue ? 'var(--danger)' : undefined }}>{f.status === 'pending' ? dueLabel(f.scheduledAt) : dateTime(f.scheduledAt)}</div>
        <div className="mc-cell-sub">{[f.purpose, f.employeeName, f.outcome].filter(Boolean).join(', ')}</div>
      </div>
      {f.status === 'pending'
        ? <Button size="sm" loading={busy} onClick={() => act({ status: 'completed' }, 'Follow-up marked done')}><Check size={14} />Done</Button>
        : <Badge kind={f.status}>{f.status[0].toUpperCase() + f.status.slice(1)}</Badge>}
    </li>
  );
}

function EditLeadModal({ lead, onClose, onDone }) {
  const [f, setF] = useState({ name: lead.name, phone: lead.phone, email: lead.email || '', company: lead.company || '', city: lead.city || '', dealValue: lead.dealValue ?? '', notes: lead.notes || '' });
  const set = k => e => setF({ ...f, [k]: e.target.value });
  return (
    <FormModal title="Edit lead" submitLabel="Save changes" onClose={onClose} onSubmit={async () => {
      const body = { name: f.name, phone: f.phone, email: f.email || null, company: f.company || null, city: f.city || null, notes: f.notes || null, dealValue: f.dealValue === '' ? null : Number(f.dealValue) };
      onDone((await crm.updateLead(lead.id, body)).lead);
    }}>
      <div className="mc-grid-2">
        <Field label="Name"><input className="mc-input" required maxLength={100} value={f.name} onChange={set('name')} /></Field>
        <Field label="Phone"><input className="mc-input" required value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Email"><input className="mc-input" type="email" value={f.email} onChange={set('email')} /></Field>
        <Field label="Company"><input className="mc-input" value={f.company} onChange={set('company')} /></Field>
        <Field label="City"><input className="mc-input" value={f.city} onChange={set('city')} /></Field>
        <Field label="Deal value (₹)"><input className="mc-input" type="number" min="0" step="1" value={f.dealValue} onChange={set('dealValue')} /></Field>
      </div>
      <Field label="Notes"><textarea className="mc-textarea" maxLength={2000} value={f.notes} onChange={set('notes')} /></Field>
    </FormModal>
  );
}

export function FollowUpModal({ lead, assignees = [], isManager, onClose, onDone }) {
  const tomorrow = new Date(Date.now() + 86400000); tomorrow.setHours(11, 0, 0, 0);
  const [when, setWhen] = useState(toLocalInput(tomorrow));
  const [purpose, setPurpose] = useState('');
  const [owner, setOwner] = useState('');
  const quick = [['In 2 hours', () => new Date(Date.now() + 2 * 3600000)], ['Tomorrow 11 am', () => tomorrow], ['In 3 days', () => { const d = new Date(tomorrow.getTime() + 2 * 86400000); return d; }], ['Next week', () => new Date(tomorrow.getTime() + 6 * 86400000)]];
  return (
    <FormModal title={`Follow up with ${lead.name}`} submitLabel="Schedule follow-up" onClose={onClose} onSubmit={async () => {
      const body = { leadId: lead.id, scheduledAt: new Date(when).toISOString() };
      if (purpose) body.purpose = purpose;
      if (owner) body.employeeId = owner;
      onDone(await crm.createFollowUp(body));
    }}>
      <div className="mc-row" style={{ gap: 6 }}>{quick.map(([label, fn]) => <Button key={label} size="sm" onClick={() => setWhen(toLocalInput(fn()))}>{label}</Button>)}</div>
      <Field label="Date and time"><input className="mc-input" type="datetime-local" required value={when} min={toLocalInput(new Date())} onChange={e => setWhen(e.target.value)} /></Field>
      <Field label="Purpose"><input className="mc-input" maxLength={300} placeholder="For example: send the quotation" value={purpose} onChange={e => setPurpose(e.target.value)} /></Field>
      {isManager && assignees.length > 0 && (
        <Field label="Who calls back" hint="Defaults to the lead's owner.">
          <select className="mc-select" value={owner} onChange={e => setOwner(e.target.value)}>
            <option value="">{lead.assigneeName ? `${lead.assigneeName} (owner)` : 'Me'}</option>
            {assignees.filter(a => a.id !== lead.assignedTo).map(a => <option key={a.id} value={a.id}>{a.name} (ext {a.extension})</option>)}
          </select>
        </Field>
      )}
    </FormModal>
  );
}
