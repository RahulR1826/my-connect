import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { FileUp, Lightbulb, Plus, Search, Shuffle, UserPlus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { crm, org } from '../api';
import CallButton from '../softphone/CallButton';
import { PrioritySuggestionsModal } from '../LeadSuggestion';
import { LEAD_STATUSES, STATUS_LABEL, dueLabel, phone, relative } from '../format';
import {
  Button, Empty, ErrorNote, Ext, Field, FormModal, Loading, Modal, PageHeader, Pager, Panel, PriorityBadge, StatusBadge,
  useDebounced, useLoad, useToast,
} from '../ui';

const PAGE_SIZE = 25;

export default function Leads() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const isManager = user.role !== 'employee';
  const isAdmin = user.role === 'super_admin' || user.role === 'branch_admin';

  const [search, setSearch] = useState(params.get('q') || '');
  const q = useDebounced(search);
  const filters = {
    status: params.get('status') || '',
    priority: params.get('priority') || '',
    assignedTo: params.get('assignedTo') || '',
    due: params.get('due') || '',
    branchId: params.get('branchId') || '',
    sort: params.get('sort') || 'recent',
    page: Number(params.get('page') || 1),
  };
  const setFilter = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next, { replace: true });
  };
  useEffect(() => { if ((params.get('q') || '') !== q) setFilter('q', q); /* eslint-disable-next-line */ }, [q]);

  const { data, error, loading, reload } = useLoad(
    () => crm.leads({ ...filters, q: q || undefined, pageSize: PAGE_SIZE, status: filters.status || undefined, priority: filters.priority || undefined, assignedTo: filters.assignedTo || undefined, due: filters.due || undefined, branchId: filters.branchId || undefined }),
    [params.toString(), q],
  );
  const people = useLoad(() => (isManager ? org.users({}) : Promise.resolve({ users: [] })), [isManager]);
  const branches = useLoad(() => (user.role === 'super_admin' ? org.branches() : Promise.resolve({ branches: [] })), [user.role]);
  const assignees = (people.data?.users || []).filter(u => ['employee', 'team_leader'].includes(u.role));

  const [selected, setSelected] = useState(new Set());
  useEffect(() => setSelected(new Set()), [params.toString(), q]);
  const pageIds = useMemo(() => (data?.items || []).map(l => l.id), [data]);
  const allOnPage = pageIds.length > 0 && pageIds.every(id => selected.has(id));
  const toggle = id => setSelected(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const [modal, setModal] = useState(() => (params.get('new') ? { type: 'create' } : null));
  const totalAll = data ? Object.values(data.counts).reduce((a, b) => a + b, 0) : 0;

  return (
    <>
      <PageHeader
        title={user.role === 'employee' ? 'My leads' : 'Leads'}
        description={user.role === 'employee' ? 'Customers assigned to you.' : user.role === 'team_leader' ? 'Leads owned by your team.' : user.role === 'super_admin' ? 'The central customer database across all branches.' : `The customer database for ${user.branch?.name}.`}
        actions={<>
          {isAdmin && <Link to="/leads/import" className="mc-btn"><FileUp size={16} />Import from Excel or CSV</Link>}
          <Button onClick={() => setModal({ type: 'suggestions' })}><Lightbulb size={16} />Priority suggestions</Button>
          {isManager && <Button onClick={() => setModal({ type: 'distribute' })}><Shuffle size={16} />Distribute unassigned</Button>}
          <Button variant="primary" onClick={() => setModal({ type: 'create' })}><Plus size={16} />Add lead</Button>
        </>}
      />

      <div className="mc-tabs" role="tablist" aria-label="Lead status">
        <button role="tab" aria-selected={!filters.status} className={!filters.status ? 'is-active' : ''} onClick={() => setFilter('status', '')}>All <span className="mc-count">{totalAll}</span></button>
        {LEAD_STATUSES.map(s => (
          <button key={s} role="tab" aria-selected={filters.status === s} className={filters.status === s ? 'is-active' : ''} onClick={() => setFilter('status', s)}>
            {STATUS_LABEL[s]} <span className="mc-count">{data?.counts?.[s] ?? 0}</span>
          </button>
        ))}
      </div>

      <section className="mc-panel">
        <div className="mc-toolbar">
          <div className="mc-input-icon"><Search size={15} /><input className="mc-input" placeholder="Search name, phone, company, city" aria-label="Search leads" value={search} onChange={e => setSearch(e.target.value)} /></div>
          {user.role === 'super_admin' && (
            <select className="mc-select" aria-label="Branch" value={filters.branchId} onChange={e => setFilter('branchId', e.target.value)}>
              <option value="">All branches</option>
              {(branches.data?.branches || []).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          <select className="mc-select" aria-label="Priority" value={filters.priority} onChange={e => setFilter('priority', e.target.value)}>
            <option value="">Any priority</option><option value="hot">Hot</option><option value="warm">Warm</option><option value="cold">Cold</option>
          </select>
          {isManager && (
            <select className="mc-select" aria-label="Owner" value={filters.assignedTo} onChange={e => setFilter('assignedTo', e.target.value)}>
              <option value="">Any owner</option>
              <option value="unassigned">Unassigned</option>
              {assignees.map(u => <option key={u.id} value={u.id}>{u.name} (ext {u.extension})</option>)}
            </select>
          )}
          <select className="mc-select" aria-label="Follow-up due" value={filters.due} onChange={e => setFilter('due', e.target.value)}>
            <option value="">Any follow-up</option><option value="overdue">Follow-up overdue</option><option value="today">Follow-up due today</option>
          </select>
          <div className="mc-spacer" />
          <select className="mc-select" aria-label="Sort" value={filters.sort} onChange={e => setFilter('sort', e.target.value)}>
            <option value="recent">Recently updated</option><option value="priority">Priority</option><option value="follow_up">Next follow-up</option><option value="name">Name</option><option value="created">Newest</option>
          </select>
        </div>

        {isManager && selected.size > 0 && (
          <div className="mc-bulk">
            <strong>{selected.size} selected</strong>
            <Button size="sm" onClick={() => setModal({ type: 'assign', ids: [...selected] })}><UserPlus size={15} />Assign to…</Button>
            <Button size="sm" onClick={() => setModal({ type: 'distribute', ids: [...selected] })}><Shuffle size={15} />Distribute</Button>
            <div className="mc-spacer" />
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear selection</Button>
          </div>
        )}

        <ErrorNote error={error} onRetry={reload} />
        {!data && loading ? <Loading /> : data && data.items.length === 0 ? (
          <Empty title={q || filters.status || filters.priority || filters.assignedTo || filters.due ? 'No leads match these filters' : 'No leads yet'}
            action={isAdmin ? <Link to="/leads/import" className="mc-btn mc-btn-primary"><FileUp size={16} />Import leads</Link> : null}>
            {q || filters.status ? 'Try a different search or clear the filters.' : 'Leads appear here once they are imported or added.'}
          </Empty>
        ) : data && (
          <div className="mc-table-wrap" style={{ opacity: loading ? 0.6 : 1 }}>
            <table className="mc-table">
              <thead>
                <tr>
                  {isManager && <th className="w-check"><input type="checkbox" aria-label="Select all on this page" checked={allOnPage} onChange={() => setSelected(s => { const n = new Set(s); pageIds.forEach(id => (allOnPage ? n.delete(id) : n.add(id))); return n; })} /></th>}
                  <th>Lead</th><th>Phone</th><th>Status</th><th>Priority</th>
                  {isManager && <th>Owner</th>}
                  {user.role === 'super_admin' && <th>Branch</th>}
                  <th>Next follow-up</th><th>Last call</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map(l => (
                  <tr key={l.id} className={`is-link ${selected.has(l.id) ? 'is-selected' : ''}`} onClick={() => navigate(`/leads/${l.id}`)}>
                    {isManager && <td className="w-check" onClick={e => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${l.name}`} checked={selected.has(l.id)} onChange={() => toggle(l.id)} /></td>}
                    <td><div className="mc-cell-main">{l.name}</div><div className="mc-cell-sub">{[l.company, l.city].filter(Boolean).join(', ')}</div></td>
                    <td className="mc-nowrap"><span className="mc-row" style={{ gap: 6, flexWrap: 'nowrap' }}>{phone(l.phone)}<CallButton lead={l} size="sm" variant="ghost" iconOnly /></span></td>
                    <td><StatusBadge status={l.status} /></td>
                    <td><PriorityBadge priority={l.priority} /></td>
                    {isManager && <td>{l.assigneeName ? <div className="mc-row" style={{ gap: 6, flexWrap: 'nowrap' }}><span className="mc-nowrap">{l.assigneeName}</span><Ext>{l.assigneeExtension}</Ext></div> : <span className="mc-muted">Unassigned</span>}</td>}
                    {user.role === 'super_admin' && <td className="mc-muted mc-nowrap">{l.branchCode}</td>}
                    <td className="mc-nowrap" style={{ color: l.nextFollowUpAt && l.nextFollowUpAt < new Date().toISOString() ? 'var(--danger)' : undefined }}>{l.nextFollowUpAt ? dueLabel(l.nextFollowUpAt) : <span className="mc-muted">None</span>}</td>
                    <td className="mc-nowrap mc-muted">{l.lastCallAt ? relative(l.lastCallAt) : 'Never'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && <Pager page={filters.page} pageSize={PAGE_SIZE} total={data.total} onPage={p => setFilter('page', String(p))} />}
      </section>

      {modal?.type === 'create' && <CreateLeadModal user={user} assignees={assignees} branches={branches.data?.branches || []} onClose={() => setModal(null)} onDone={lead => { setModal(null); toast(`Lead ${lead.name} added`); navigate(`/leads/${lead.id}`); }} />}
      {modal?.type === 'assign' && <AssignModal ids={modal.ids} assignees={assignees} canUnassign={isAdmin} onClose={() => setModal(null)} onDone={r => { setModal(null); toast(r.assignee ? `${r.assigned} lead${r.assigned === 1 ? '' : 's'} assigned to ${r.assignee.name}` : `${r.assigned} lead${r.assigned === 1 ? '' : 's'} unassigned`); setSelected(new Set()); reload(); }} />}
      {modal?.type === 'suggestions' && <PrioritySuggestionsModal onClose={() => setModal(null)} onChanged={reload} />}
      {modal?.type === 'distribute' && <DistributeModal ids={modal.ids} user={user} assignees={assignees} branches={branches.data?.branches || []} onClose={() => setModal(null)} onDone={r => { setModal(null); toast(r.distributed ? `${r.distributed} leads distributed across ${r.perEmployee.filter(p => p.assigned).length} people` : 'There were no unassigned leads to distribute'); setSelected(new Set()); reload(); }} />}
    </>
  );
}

function CreateLeadModal({ user, assignees, branches, onClose, onDone }) {
  const [f, setF] = useState({ name: '', phone: '', email: '', company: '', city: '', priority: 'warm', notes: '', assignedTo: '', branchId: '' });
  const set = k => e => setF({ ...f, [k]: e.target.value });
  const branchAssignees = user.role === 'super_admin' ? assignees.filter(a => a.branchId === f.branchId) : assignees;
  return (
    <FormModal title="Add a lead" description={user.role === 'employee' ? 'The lead is assigned to you.' : undefined} submitLabel="Add lead" onClose={onClose}
      onSubmit={async () => {
        const body = { name: f.name, phone: f.phone, priority: f.priority };
        for (const k of ['email', 'company', 'city', 'notes']) if (f[k]) body[k] = f[k];
        if (f.assignedTo) body.assignedTo = f.assignedTo;
        if (user.role === 'super_admin') body.branchId = f.branchId;
        onDone((await crm.createLead(body)).lead);
      }}>
      {user.role === 'super_admin' && (
        <Field label="Branch"><select className="mc-select" required value={f.branchId} onChange={set('branchId')}><option value="">Choose a branch</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
      )}
      <div className="mc-grid-2">
        <Field label="Name"><input className="mc-input" required maxLength={100} value={f.name} onChange={set('name')} /></Field>
        <Field label="Phone" hint="10-digit Indian numbers get +91 added."><input className="mc-input" required inputMode="tel" value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Email"><input className="mc-input" type="email" value={f.email} onChange={set('email')} /></Field>
        <Field label="Company"><input className="mc-input" value={f.company} onChange={set('company')} /></Field>
        <Field label="City"><input className="mc-input" value={f.city} onChange={set('city')} /></Field>
        <Field label="Priority"><select className="mc-select" value={f.priority} onChange={set('priority')}><option value="hot">Hot</option><option value="warm">Warm</option><option value="cold">Cold</option></select></Field>
      </div>
      {user.role !== 'employee' && (
        <Field label="Owner" hint={user.role === 'team_leader' ? 'Leave empty to own it yourself.' : 'Leave empty to distribute later.'}>
          <select className="mc-select" value={f.assignedTo} onChange={set('assignedTo')}>
            <option value="">{user.role === 'team_leader' ? 'Me' : 'Unassigned'}</option>
            {branchAssignees.map(u => <option key={u.id} value={u.id}>{u.name} (ext {u.extension})</option>)}
          </select>
        </Field>
      )}
      <Field label="Notes"><textarea className="mc-textarea" maxLength={2000} value={f.notes} onChange={set('notes')} /></Field>
    </FormModal>
  );
}

export function AssignModal({ ids, assignees, canUnassign, onClose, onDone, current }) {
  const [to, setTo] = useState('');
  return (
    <FormModal title={ids.length === 1 ? 'Assign lead' : `Assign ${ids.length} leads`} description="Pending follow-ups move to the new owner." submitLabel="Assign" onClose={onClose}
      onSubmit={async () => onDone(await crm.assign(ids, to === '__none' ? null : to))}>
      <Field label="New owner">
        <select className="mc-select" required value={to} onChange={e => setTo(e.target.value)}>
          <option value="">Choose a person</option>
          {assignees.filter(u => u.id !== current).map(u => <option key={u.id} value={u.id}>{u.name}, ext {u.extension}{u.teamName ? `, ${u.teamName}` : ''} ({u.openLeads} open)</option>)}
          {canUnassign && <option value="__none">Nobody (unassign)</option>}
        </select>
      </Field>
    </FormModal>
  );
}

function DistributeModal({ ids, user, assignees, branches, onClose, onDone }) {
  const teams = useLoad(() => org.teams(), []);
  const [strategy, setStrategy] = useState('workload');
  const [teamId, setTeamId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [fair, setFair] = useState({ maxOpenLeads: 60, maxExtraPerRun: 2, preferContinuity: true });
  const [preview, setPreview] = useState(null);
  const branchTeams = (teams.data?.teams || []).filter(t => user.role !== 'super_admin' || t.branchId === branchId);
  const poolSize = assignees.filter(a => a.role === 'employee' && (!teamId || a.teamId === teamId) && (user.role !== 'super_admin' || a.branchId === branchId) && (user.role !== 'team_leader' || a.teamId === user.teamId)).length;
  const body = () => {
    const b = { strategy };
    if (ids) b.leadIds = ids;
    if (teamId) b.teamId = teamId;
    if (user.role === 'super_admin') b.branchId = branchId;
    if (strategy === 'workload') Object.assign(b, { maxOpenLeads: Number(fair.maxOpenLeads), maxExtraPerRun: Number(fair.maxExtraPerRun), preferContinuity: fair.preferContinuity });
    return b;
  };
  if (preview) return <WorkloadPreview preview={preview} onBack={() => setPreview(null)} onClose={onClose} onApply={async () => onDone(await crm.distribute(body()))} />;
  return (
    <FormModal title={ids ? `Distribute ${ids.length} selected leads` : 'Distribute unassigned leads'} submitLabel={strategy === 'workload' ? 'Preview' : 'Distribute'} onClose={onClose}
      description={ids ? 'The selected leads are shared out among employees.' : 'Every open lead without an owner is shared out among employees, hot leads first.'}
      onSubmit={async () => {
        if (strategy === 'workload') setPreview(await crm.distribute({ ...body(), dryRun: true }));
        else onDone(await crm.distribute(body()));
      }}>
      {user.role === 'super_admin' && (
        <Field label="Branch"><select className="mc-select" required value={branchId} onChange={e => { setBranchId(e.target.value); setTeamId(''); }}><option value="">Choose a branch</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
      )}
      <div className="mc-choice">
        <label className={strategy === 'round_robin' ? 'is-on' : ''}><input type="radio" name="strategy" checked={strategy === 'round_robin'} onChange={() => setStrategy('round_robin')} /><div><strong>Round-robin</strong><small>Deal leads one at a time to each person in turn, starting with whoever has the fewest open leads.</small></div></label>
        <label className={strategy === 'least_loaded' ? 'is-on' : ''}><input type="radio" name="strategy" checked={strategy === 'least_loaded'} onChange={() => setStrategy('least_loaded')} /><div><strong>Fewest open leads</strong><small>Each lead goes to whoever currently has the fewest open leads, evening out uneven queues.</small></div></label>
        <label className={strategy === 'workload' ? 'is-on' : ''}><input type="radio" name="strategy" checked={strategy === 'workload'} onChange={() => setStrategy('workload')} /><div><strong>Workload-aware</strong><small>Also weighs overdue follow-ups, who is working now, hot leads already held and who has spoken to the customer before. You see the plan and the reasons before anything is assigned.</small></div></label>
      </div>
      {strategy === 'workload' && (
        <div className="mc-stack" style={{ gap: 10 }}>
          <div className="mc-grid-2">
            <Field label="Most open leads per person" hint="Nobody above this gets more."><input className="mc-input" type="number" min="1" max="1000" required value={fair.maxOpenLeads} onChange={e => setFair(f => ({ ...f, maxOpenLeads: e.target.value }))} /></Field>
            <Field label="Extra above an even share" hint="How uneven one batch may be."><input className="mc-input" type="number" min="0" max="50" required value={fair.maxExtraPerRun} onChange={e => setFair(f => ({ ...f, maxExtraPerRun: e.target.value }))} /></Field>
          </div>
          <label className="mc-check"><input type="checkbox" checked={fair.preferContinuity} onChange={e => setFair(f => ({ ...f, preferContinuity: e.target.checked }))} />Prefer someone who has spoken to the customer before</label>
        </div>
      )}
      {user.role !== 'team_leader' && (
        <Field label="Share among" hint={`${poolSize} employee${poolSize === 1 ? '' : 's'} will receive leads.`}>
          <select className="mc-select" value={teamId} onChange={e => setTeamId(e.target.value)}>
            <option value="">Everyone in the branch</option>
            {branchTeams.map(t => <option key={t.id} value={t.id}>{t.name} team</option>)}
          </select>
        </Field>
      )}
      {user.role === 'team_leader' && <p className="mc-muted">Leads are shared among the {poolSize} employees in your team.</p>}
    </FormModal>
  );
}

const STATUS_WORD = { available: 'Available', on_call: 'On a call', ringing: 'Ringing', wrap_up: 'Wrapping up', break: 'On a break', offline: 'Offline' };

/** The workload-aware plan, with the reason for every assignment. Nothing is assigned until Apply. */
function WorkloadPreview({ preview, onBack, onClose, onApply }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const b = preview.balance;
  const apply = async () => { setBusy(true); setError(''); try { await onApply(); } catch (e) { setError(e.response?.data?.error || e.message); setBusy(false); } };
  return (
    <Modal wide title={`Plan: ${preview.planned} lead${preview.planned === 1 ? '' : 's'} to assign`} onClose={onClose}
      description={`Each person holds between ${b.before.min} and ${b.before.max} open leads now, and between ${b.after.min} and ${b.after.max} after this plan. Nothing is assigned until you apply it.`}>
      <ErrorNote error={error} />
      <div className="mc-table-wrap">
        <table className="mc-table">
          <thead><tr><th>Person</th><th>Now</th><th className="num">Open leads</th><th className="num">Overdue follow-ups</th><th className="num">Gets</th></tr></thead>
          <tbody>{preview.perEmployee.map(p => (
            <tr key={p.employeeId}><td>{p.name} <Ext>{p.extension}</Ext></td><td className="mc-muted">{STATUS_WORD[p.status] || p.status}</td>
              <td className="num">{p.openLeads - p.assigned}</td><td className="num">{p.overdue || <span className="mc-muted">0</span>}</td><td className="num"><b>{p.assigned}</b></td></tr>
          ))}</tbody>
        </table>
      </div>
      <ul className="mc-plan-list" aria-label="Each assignment">
        {preview.assignments.slice(0, 100).map(a => (
          <li key={a.leadId}><span><b>{a.leadName}</b> <PriorityBadge priority={a.priority} /></span><span>to <b>{a.name}</b>: {a.reasons.join(', ')}</span></li>
        ))}
      </ul>
      {preview.unplaced.length > 0 && <p className="mc-report-warn" role="status">{preview.unplaced.length} lead{preview.unplaced.length === 1 ? '' : 's'} stay unassigned: {preview.unplaced[0].reason}.</p>}
      <div className="mc-row" style={{ justifyContent: 'flex-end' }}>
        <Button onClick={onBack} disabled={busy}>Back</Button>
        <Button variant="primary" loading={busy} disabled={!preview.planned} onClick={apply}>Assign {preview.planned} lead{preview.planned === 1 ? '' : 's'}</Button>
      </div>
    </Modal>
  );
}
