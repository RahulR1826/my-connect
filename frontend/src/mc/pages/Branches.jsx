import { useState } from 'react';
import { Plus } from 'lucide-react';
import { org } from '../api';
import { date } from '../format';
import { Badge, Button, Empty, ErrorNote, Field, FormModal, Loading, PageHeader, Panel, useLoad, useToast } from '../ui';

export default function Branches() {
  const toast = useToast();
  const { data, error, loading, reload } = useLoad(() => org.branches(), []);
  const [modal, setModal] = useState(null);
  return (
    <>
      <PageHeader
        title="Branches"
        description="Branches share the organisation's two central numbers. They never have their own telephony account or numbers."
        actions={<Button variant="primary" onClick={() => setModal({})}><Plus size={16} />New branch</Button>}
      />
      <Panel flush>
        <ErrorNote error={error} onRetry={reload} />
        {!data && loading ? <Loading /> : data && data.branches.length === 0 ? <Empty title="No branches yet" /> : data && (
          <div className="mc-table-wrap">
            <table className="mc-table">
              <thead><tr><th>Branch</th><th>Branch admins</th><th className="num">People</th><th className="num">Teams</th><th className="num">Leads</th><th className="num">Pending follow-ups</th><th>Status</th><th>Opened</th><th /></tr></thead>
              <tbody>
                {data.branches.map(b => (
                  <tr key={b.id}>
                    <td><div className="mc-cell-main">{b.name}</div><div className="mc-cell-sub">{b.code}{b.city ? `, ${b.city}` : ''}</div></td>
                    <td>{b.admins?.length ? b.admins.join(', ') : <span className="mc-muted">None yet</span>}</td>
                    <td className="num">{b.stats.employees}</td>
                    <td className="num">{b.stats.teams}</td>
                    <td className="num">{b.stats.leads}</td>
                    <td className="num">{b.stats.openFollowUps}</td>
                    <td>{b.status === 'active' ? <Badge kind="completed">Active</Badge> : <Badge kind="canceled">Inactive</Badge>}</td>
                    <td className="mc-muted mc-nowrap">{date(b.createdAt)}</td>
                    <td className="num"><Button size="sm" variant="ghost" onClick={() => setModal({ branch: b })}>Edit</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {modal && <BranchModal branch={modal.branch} onClose={() => setModal(null)} onDone={msg => { setModal(null); toast(msg); reload(); }} />}
    </>
  );
}

function BranchModal({ branch, onClose, onDone }) {
  const [f, setF] = useState({ name: branch?.name || '', code: branch?.code || '', city: branch?.city || '', address: branch?.address || '', status: branch?.status || 'active' });
  const set = k => e => setF({ ...f, [k]: e.target.value });
  return (
    <FormModal title={branch ? `Edit ${branch.name}` : 'New branch'} submitLabel={branch ? 'Save changes' : 'Create branch'} onClose={onClose}
      description={branch ? undefined : 'Next, add a Branch Admin for it from People and extensions.'}
      onSubmit={async () => {
        const body = { name: f.name, code: f.code, city: f.city || null, address: f.address || null };
        if (branch) await org.updateBranch(branch.id, { ...body, status: f.status });
        else await org.createBranch(body);
        onDone(branch ? 'Branch updated' : `${f.name} created`);
      }}>
      <div className="mc-grid-2">
        <Field label="Branch name"><input className="mc-input" required maxLength={80} value={f.name} onChange={set('name')} /></Field>
        <Field label="Branch code" hint="Letters, numbers and dashes, e.g. MDU-01."><input className="mc-input" required maxLength={12} pattern="[A-Za-z0-9-]+" value={f.code} onChange={set('code')} /></Field>
        <Field label="City"><input className="mc-input" maxLength={60} value={f.city} onChange={set('city')} /></Field>
        {branch && <Field label="Status"><select className="mc-select" value={f.status} onChange={set('status')}><option value="active">Active</option><option value="inactive">Inactive</option></select></Field>}
      </div>
      <Field label="Address"><input className="mc-input" maxLength={200} value={f.address} onChange={set('address')} /></Field>
    </FormModal>
  );
}
