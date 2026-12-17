import { useState } from 'react';
import { Copy, KeyRound, Layers, Plus, Search, UserCog, Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { errorMessage, org } from '../api';
import { ROLE_LABEL, relative } from '../format';
import {
  Button, Empty, ErrorNote, Ext, Field, FormModal, Loading, Modal, PageHeader, Panel, RoleTag, Signal, useDebounced, useLoad, useToast,
} from '../ui';

export default function People() {
  const { user } = useAuth();
  const isAdmin = user.role === 'super_admin' || user.role === 'branch_admin';
  const [tab, setTab] = useState('people');
  const title = user.role === 'team_leader' ? 'My team' : user.role === 'super_admin' ? 'People and extensions' : 'People and teams';
  const description = user.role === 'team_leader'
    ? `Members of ${user.team?.name || 'your team'} and how they are doing.`
    : 'Every person has their own login and a unique extension, generated automatically.';
  return (
    <>
      <PageHeader title={title} description={description} />
      {isAdmin && (
        <div className="mc-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'people'} className={tab === 'people' ? 'is-active' : ''} onClick={() => setTab('people')}>People</button>
          <button role="tab" aria-selected={tab === 'teams'} className={tab === 'teams' ? 'is-active' : ''} onClick={() => setTab('teams')}>Teams</button>
          <button role="tab" aria-selected={tab === 'departments'} className={tab === 'departments' ? 'is-active' : ''} onClick={() => setTab('departments')}>Departments</button>
        </div>
      )}
      {tab === 'people' ? <PeopleTab /> : tab === 'teams' ? <TeamsTab /> : <DepartmentsTab />}
    </>
  );
}

function PeopleTab() {
  const { user } = useAuth();
  const toast = useToast();
  const isAdmin = user.role === 'super_admin' || user.role === 'branch_admin';
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [inactive, setInactive] = useState(false);
  const [departmentId, setDepartmentId] = useState('');
  const q = useDebounced(search);
  const { data, error, loading, reload } = useLoad(() => org.users({ q: q || undefined, role: role || undefined, departmentId: departmentId || undefined, includeInactive: inactive || undefined }), [q, role, departmentId, inactive]);
  const teams = useLoad(() => org.teams(), []);
  const depts = useLoad(() => org.departments(), []);
  const departments = depts.data?.departments || [];
  const branches = useLoad(() => (user.role === 'super_admin' ? org.branches() : Promise.resolve({ branches: [] })), []);
  const [modal, setModal] = useState(() => (new URLSearchParams(window.location.search).get('new') && ['super_admin', 'branch_admin'].includes(user.role) ? { type: 'create' } : null));
  const [secret, setSecret] = useState(null);

  return (
    <>
      <section className="mc-panel">
        <div className="mc-toolbar">
          <div className="mc-input-icon"><Search size={15} /><input className="mc-input" placeholder="Search name, email or extension" aria-label="Search people" value={search} onChange={e => setSearch(e.target.value)} /></div>
          {isAdmin && (
            <select className="mc-select" aria-label="Role" value={role} onChange={e => setRole(e.target.value)}>
              <option value="">All roles</option>
              {(user.role === 'super_admin' ? ['branch_admin', 'team_leader', 'employee'] : ['team_leader', 'employee']).map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </select>
          )}
          {departments.length > 0 && (
            <select className="mc-select" aria-label="Department" value={departmentId} onChange={e => setDepartmentId(e.target.value)}>
              <option value="">All departments</option>
              {departments.map(d => <option key={d.id} value={d.id}>{d.name}{d.branchName && user.role === 'super_admin' ? ` (${d.branchName})` : ''}</option>)}
              <option value="none">No department</option>
            </select>
          )}
          {isAdmin && <label className="mc-check"><input type="checkbox" checked={inactive} onChange={e => setInactive(e.target.checked)} />Show deactivated</label>}
          <div className="mc-spacer" />
          {isAdmin && <Button variant="primary" onClick={() => setModal({ type: 'create' })}><Plus size={16} />Add person</Button>}
        </div>
        <ErrorNote error={error} onRetry={reload} />
        {!data && loading ? <Loading /> : data && data.users.length === 0 ? <Empty title="Nobody matches">Try a different search.</Empty> : data && (
          <div className="mc-table-wrap">
            <table className="mc-table">
              <thead><tr><th>Name</th><th>Extension</th><th>Role</th>{user.role === 'super_admin' && <th>Branch</th>}<th>Team</th><th>Department</th><th>Status</th><th className="num">Open leads</th><th>Last sign-in</th>{isAdmin && <th />}</tr></thead>
              <tbody>
                {data.users.map(u => (
                  <tr key={u.id} style={{ opacity: u.isActive ? 1 : 0.55 }}>
                    <td><div className="mc-cell-main">{u.name}{u.id === user.id && <span className="mc-muted"> (you)</span>}</div><div className="mc-cell-sub">{u.email}</div></td>
                    <td><Ext>{u.extension}</Ext></td>
                    <td><RoleTag role={u.role} /></td>
                    {user.role === 'super_admin' && <td className="mc-muted">{u.branchName || 'All branches'}</td>}
                    <td className="mc-muted">{u.teamName || '—'}</td>
                    <td className="mc-muted">{u.departmentName || '—'}</td>
                    <td>{u.isActive ? <Signal status={u.agentStatus} /> : <span className="mc-muted">Deactivated</span>}</td>
                    <td className="num">{['employee', 'team_leader'].includes(u.role) ? u.openLeads : '—'}</td>
                    <td className="mc-muted mc-nowrap">{u.lastLoginAt ? relative(u.lastLoginAt) : 'Never'}</td>
                    {isAdmin && <td className="num">{u.id !== user.id && u.role !== 'super_admin' && (user.role === 'super_admin' || u.role !== 'branch_admin') && <Button size="sm" variant="ghost" onClick={() => setModal({ type: 'edit', person: u })}><UserCog size={15} />Manage</Button>}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {modal?.type === 'create' && (
        <CreatePersonModal teams={teams.data?.teams || []} branches={branches.data?.branches || []} departments={departments} onClose={() => setModal(null)}
          onDone={r => { setModal(null); reload(); teams.reload(); setSecret({ title: `${r.user.name} can now sign in`, user: r.user, password: r.temporaryPassword }); }} />
      )}
      {modal?.type === 'edit' && (
        <EditPersonModal person={modal.person} teams={(teams.data?.teams || []).filter(t => t.branchId === modal.person.branchId)}
          departments={departments.filter(d => !d.branchId || d.branchId === modal.person.branchId)} onClose={() => setModal(null)}
          onDone={msg => { setModal(null); toast(msg); reload(); teams.reload(); }}
          onReset={r => { setModal(null); setSecret({ title: `New password for ${modal.person.name}`, user: modal.person, password: r.temporaryPassword }); }} />
      )}
      {secret && <PasswordReveal {...secret} onClose={() => setSecret(null)} />}
    </>
  );
}

function CreatePersonModal({ teams, branches, departments, onClose, onDone }) {
  const { user } = useAuth();
  const [f, setF] = useState({ name: '', email: '', phone: '', role: 'employee', branchId: '', teamId: '', departmentId: '' });
  const set = k => e => setF({ ...f, [k]: e.target.value, ...(k === 'branchId' ? { teamId: '', departmentId: '' } : {}) });
  const branch = user.role === 'super_admin' ? f.branchId : user.branchId;
  const roles = user.role === 'super_admin' ? ['employee', 'team_leader', 'branch_admin'] : ['employee', 'team_leader'];
  return (
    <FormModal title="Add a person" description="They get their own login and the next free extension. You will see a one-time password to share with them." submitLabel="Create account" onClose={onClose}
      onSubmit={async () => {
        const body = { name: f.name, email: f.email, role: f.role };
        if (f.phone) body.phone = f.phone;
        if (user.role === 'super_admin') body.branchId = f.branchId;
        if (f.teamId && f.role !== 'branch_admin') body.teamId = f.teamId;
        if (f.departmentId) body.departmentId = f.departmentId;
        onDone(await org.createUser(body));
      }}>
      <div className="mc-grid-2">
        <Field label="Full name"><input className="mc-input" required maxLength={80} value={f.name} onChange={set('name')} /></Field>
        <Field label="Work email"><input className="mc-input" type="email" required value={f.email} onChange={set('email')} /></Field>
        <Field label="Role"><select className="mc-select" value={f.role} onChange={set('role')}>{roles.map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></Field>
        <Field label="Mobile (optional)"><input className="mc-input" inputMode="tel" value={f.phone} onChange={set('phone')} /></Field>
        {user.role === 'super_admin' && (
          <Field label="Branch"><select className="mc-select" required value={f.branchId} onChange={set('branchId')}><option value="">Choose a branch</option>{branches.filter(b => b.status === 'active').map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
        )}
        {f.role !== 'branch_admin' && (
          <Field label="Team"><select className="mc-select" value={f.teamId} onChange={set('teamId')}><option value="">No team</option>{teams.filter(t => t.branchId === branch).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        )}
        <Field label="Department"><select className="mc-select" value={f.departmentId} onChange={set('departmentId')}><option value="">No department</option>{departments.filter(d => !d.branchId || d.branchId === branch).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
      </div>
      <div className="mc-alert mc-alert-info">The extension is assigned automatically and can never be reused, so call history always points to the right person.</div>
    </FormModal>
  );
}

function EditPersonModal({ person, teams, departments, onClose, onDone, onReset }) {
  const { user } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ name: person.name, phone: person.phone || '', role: person.role, teamId: person.teamId || '', departmentId: person.departmentId || '' });
  const [busy, setBusy] = useState('');
  const set = k => e => setF({ ...f, [k]: e.target.value });
  const roles = user.role === 'super_admin' ? ['employee', 'team_leader', 'branch_admin'] : ['employee', 'team_leader'];
  const toggleActive = async () => {
    setBusy('active');
    try { await org.updateUser(person.id, { isActive: !person.isActive }); onDone(person.isActive ? `${person.name} was deactivated and signed out` : `${person.name} was reactivated`); }
    catch (e) { toast(errorMessage(e), 'error'); setBusy(''); }
  };
  const reset = async () => {
    setBusy('reset');
    try { onReset(await org.resetPassword(person.id)); } catch (e) { toast(errorMessage(e), 'error'); setBusy(''); }
  };
  return (
    <FormModal title={`Manage ${person.name}`} description={`Extension ${person.extension}, ${person.email}`} submitLabel="Save changes" onClose={onClose}
      onSubmit={async () => {
        const body = { name: f.name, phone: f.phone || null, role: f.role, teamId: f.role === 'branch_admin' ? null : f.teamId || null };
        if ((f.departmentId || null) !== (person.departmentId || null)) body.departmentId = f.departmentId || null;
        await org.updateUser(person.id, body);
        onDone('Changes saved');
      }}>
      <div className="mc-grid-2">
        <Field label="Full name"><input className="mc-input" required maxLength={80} value={f.name} onChange={set('name')} /></Field>
        <Field label="Mobile"><input className="mc-input" value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Role"><select className="mc-select" value={f.role} onChange={set('role')}>{roles.map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></Field>
        {f.role !== 'branch_admin' && <Field label="Team"><select className="mc-select" value={f.teamId} onChange={set('teamId')}><option value="">No team</option>{teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>}
        <Field label="Department">
          <select className="mc-select" value={f.departmentId} onChange={set('departmentId')}>
            <option value="">No department</option>
            {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            {person.departmentId && !departments.some(d => d.id === person.departmentId) && <option value={person.departmentId}>{person.departmentName} (closed)</option>}
          </select>
        </Field>
      </div>
      <div className="mc-panel" style={{ padding: 14, background: '#f8f9fc' }}>
        <div className="mc-row">
          <div style={{ flex: 1, minWidth: 200 }}><strong style={{ fontWeight: 500 }}>Account access</strong><div className="mc-cell-sub">{person.isActive ? 'Deactivating signs them out everywhere. Their leads stay; reassign them from Leads.' : 'This account cannot sign in.'}</div></div>
          <Button size="sm" loading={busy === 'reset'} onClick={reset}><KeyRound size={14} />Reset password</Button>
          <Button size="sm" variant={person.isActive ? 'danger' : undefined} loading={busy === 'active'} onClick={toggleActive}>{person.isActive ? 'Deactivate' : 'Reactivate'}</Button>
        </div>
      </div>
    </FormModal>
  );
}

function PasswordReveal({ title, user, password, onClose }) {
  const [copied, setCopied] = useState(false);
  const text = `MY CONNECT sign-in\nEmail: ${user.email}\nTemporary password: ${password}\nExtension: ${user.extension}`;
  return (
    <Modal title={title} description="Share these details privately. The password is shown only once." onClose={onClose}
      footer={<><Button onClick={async () => { await navigator.clipboard?.writeText(text); setCopied(true); }}><Copy size={15} />{copied ? 'Copied' : 'Copy details'}</Button><Button variant="primary" onClick={onClose}>Done</Button></>}>
      <dl className="mc-dl">
        <dt>Email</dt><dd>{user.email}</dd>
        <dt>Password</dt><dd><code style={{ fontSize: 15, fontWeight: 600, background: '#f3f5f9', padding: '2px 8px', borderRadius: 4 }}>{password}</code></dd>
        <dt>Extension</dt><dd><Ext>{user.extension}</Ext></dd>
        {user.branchName && <><dt>Branch</dt><dd>{user.branchName}</dd></>}
      </dl>
    </Modal>
  );
}

function TeamsTab() {
  const { user } = useAuth();
  const toast = useToast();
  const { data, error, loading, reload } = useLoad(() => org.teams(), []);
  const people = useLoad(() => org.users({ role: 'team_leader' }), []);
  const branches = useLoad(() => (user.role === 'super_admin' ? org.branches() : Promise.resolve({ branches: [] })), []);
  const [modal, setModal] = useState(null);
  return (
    <>
      <Panel title="Teams" description="Team leaders see and manage only their own team's leads." flush
        actions={<Button variant="primary" size="sm" onClick={() => setModal({})}><Plus size={15} />New team</Button>}>
        <ErrorNote error={error} onRetry={reload} />
        {!data && loading ? <Loading /> : data && data.teams.length === 0 ? <Empty title="No teams yet" action={<Button onClick={() => setModal({})}><Users size={15} />Create the first team</Button>} /> : data && (
          <table className="mc-table">
            <thead><tr><th>Team</th>{user.role === 'super_admin' && <th>Branch</th>}<th>Team leader</th><th className="num">Employees</th><th /></tr></thead>
            <tbody>
              {data.teams.map(t => (
                <tr key={t.id}>
                  <td className="mc-cell-main">{t.name}</td>
                  {user.role === 'super_admin' && <td className="mc-muted">{t.branchName}</td>}
                  <td>{t.leaderName || <span className="mc-muted">No leader</span>}</td>
                  <td className="num">{t.memberCount}</td>
                  <td className="num"><Button size="sm" variant="ghost" onClick={() => setModal({ team: t })}>Edit</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      {modal && (
        <TeamModal team={modal.team} leaders={people.data?.users || []} branches={branches.data?.branches || []} onClose={() => setModal(null)}
          onDone={msg => { setModal(null); toast(msg); reload(); people.reload(); }} />
      )}
    </>
  );
}

function TeamModal({ team, leaders, branches, onClose, onDone }) {
  const { user } = useAuth();
  const [f, setF] = useState({ name: team?.name || '', leaderId: team?.leaderId || '', branchId: team?.branchId || '' });
  const branch = user.role === 'super_admin' ? f.branchId : user.branchId;
  return (
    <FormModal title={team ? `Edit ${team.name}` : 'New team'} submitLabel={team ? 'Save changes' : 'Create team'} onClose={onClose}
      onSubmit={async () => {
        if (team) await org.updateTeam(team.id, { name: f.name, leaderId: f.leaderId || null });
        else await org.createTeam({ name: f.name, ...(f.leaderId ? { leaderId: f.leaderId } : {}), ...(user.role === 'super_admin' ? { branchId: f.branchId } : {}) });
        onDone(team ? 'Team updated' : `Team ${f.name} created`);
      }}>
      {user.role === 'super_admin' && !team && (
        <Field label="Branch"><select className="mc-select" required value={f.branchId} onChange={e => setF({ ...f, branchId: e.target.value, leaderId: '' })}><option value="">Choose a branch</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
      )}
      <Field label="Team name"><input className="mc-input" required maxLength={60} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Team leader" hint="Only people with the Team Leader role can lead a team.">
        <select className="mc-select" value={f.leaderId} onChange={e => setF({ ...f, leaderId: e.target.value })}>
          <option value="">No leader</option>
          {leaders.filter(l => l.branchId === branch).map(l => <option key={l.id} value={l.id}>{l.name} (ext {l.extension}){l.teamName && l.teamId !== team?.id ? `, leads ${l.teamName}` : ''}</option>)}
        </select>
      </Field>
    </FormModal>
  );
}

function DepartmentsTab() {
  const { user } = useAuth();
  const toast = useToast();
  const [closed, setClosed] = useState(false);
  const { data, error, loading, reload } = useLoad(() => org.departments({ includeInactive: closed || undefined }), [closed]);
  const branches = useLoad(() => (user.role === 'super_admin' ? org.branches() : Promise.resolve({ branches: [] })), []);
  const [modal, setModal] = useState(null);
  const canEdit = d => user.role === 'super_admin' || Boolean(d.branchId);
  const description = user.role === 'super_admin'
    ? 'Organisation-wide departments apply to every branch. A branch can add its own as well.'
    : 'Organisation-wide departments are set by the Super Admin. You can add departments for your branch.';
  return (
    <>
      <Panel title="Departments" description={description} flush
        actions={<div className="mc-row">
          <label className="mc-check"><input type="checkbox" checked={closed} onChange={e => setClosed(e.target.checked)} />Show closed</label>
          <Button variant="primary" size="sm" onClick={() => setModal({})}><Plus size={15} />New department</Button>
        </div>}>
        <ErrorNote error={error} onRetry={reload} />
        {!data && loading ? <Loading /> : data && data.departments.length === 0 ? (
          <Empty title="No departments yet" action={<Button onClick={() => setModal({})}><Layers size={15} />Create the first department</Button>}>
            Group people by what they do, such as Sales, Customer support or Collections, then filter People and Reports by department.
          </Empty>
        ) : data && (
          <table className="mc-table">
            <thead><tr><th>Department</th><th>Applies to</th><th className="num">People</th><th>Status</th><th /></tr></thead>
            <tbody>
              {data.departments.map(d => (
                <tr key={d.id} style={{ opacity: d.status === 'active' ? 1 : 0.55 }}>
                  <td><div className="mc-cell-main">{d.name}</div>{d.description && <div className="mc-cell-sub">{d.description}</div>}</td>
                  <td className="mc-muted">{d.branchId ? d.branchName : 'All branches'}</td>
                  <td className="num">{d.memberCount}</td>
                  <td>{d.status === 'active' ? 'Active' : <span className="mc-muted">Closed</span>}</td>
                  <td className="num">{canEdit(d) ? <Button size="sm" variant="ghost" onClick={() => setModal({ department: d })}>Edit</Button> : <span className="mc-muted" style={{ fontSize: 12.5 }}>Set by Super Admin</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      {modal && (
        <DepartmentModal department={modal.department} branches={(branches.data?.branches || []).filter(b => b.status === 'active')} onClose={() => setModal(null)}
          onDone={msg => { setModal(null); toast(msg); reload(); }} />
      )}
    </>
  );
}

function DepartmentModal({ department, branches, onClose, onDone }) {
  const { user } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ name: department?.name || '', description: department?.description || '', branchId: '' });
  const [busy, setBusy] = useState(false);
  const setStatus = async status => {
    setBusy(true);
    try {
      await org.updateDepartment(department.id, { status });
      onDone(status === 'inactive' ? `${department.name} was closed` : `${department.name} was reopened`);
    } catch (e) { toast(errorMessage(e), 'error'); setBusy(false); }
  };
  return (
    <FormModal title={department ? `Edit ${department.name}` : 'New department'} submitLabel={department ? 'Save changes' : 'Create department'} onClose={onClose}
      onSubmit={async () => {
        if (department) await org.updateDepartment(department.id, { name: f.name, description: f.description || null });
        else await org.createDepartment({ name: f.name, ...(f.description ? { description: f.description } : {}), ...(user.role === 'super_admin' && f.branchId ? { branchId: f.branchId } : {}) });
        onDone(department ? 'Department updated' : `Department ${f.name} created`);
      }}>
      {user.role === 'super_admin' && !department && (
        <Field label="Applies to" hint="All branches, or only one branch.">
          <select className="mc-select" value={f.branchId} onChange={e => setF({ ...f, branchId: e.target.value })}>
            <option value="">All branches (organisation-wide)</option>
            {branches.map(b => <option key={b.id} value={b.id}>{b.name} only</option>)}
          </select>
        </Field>
      )}
      <Field label="Department name"><input className="mc-input" required maxLength={60} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Description (optional)"><input className="mc-input" maxLength={200} value={f.description} onChange={e => setF({ ...f, description: e.target.value })} /></Field>
      {department && (
        <div className="mc-panel" style={{ padding: 14 }}>
          <div className="mc-row">
            <div style={{ flex: 1, minWidth: 200 }}>
              <strong style={{ fontWeight: 500 }}>{department.status === 'active' ? 'Close this department' : 'Reopen this department'}</strong>
              <div className="mc-cell-sub">{department.status === 'active' ? 'Move its people to another department first. Closed departments keep their history.' : 'People can be added to it again.'}</div>
            </div>
            <Button size="sm" variant={department.status === 'active' ? 'danger' : undefined} loading={busy} onClick={() => setStatus(department.status === 'active' ? 'inactive' : 'active')}>
              {department.status === 'active' ? 'Close' : 'Reopen'}
            </Button>
          </div>
        </div>
      )}
    </FormModal>
  );
}
