import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { crm, errorMessage, org } from '../api';
import { phone } from '../format';
import { Button, ErrorNote, Ext, Field, PageHeader, Panel, PriorityBadge, useLoad, useToast } from '../ui';

const TEMPLATE = 'Name,Phone,Email,Company,City,Priority,Notes\nRavi Kumar,9876543210,ravi@example.com,Kumar Traders,Chennai,hot,Wants pricing for 10 users\nMeera Das,+91 98450 12345,,Das Clinic,Bengaluru,warm,\n';

export default function ImportLeads() {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const input = useRef(null);
  const [file, setFile] = useState(null);
  const [over, setOver] = useState(false);
  const [branchId, setBranchId] = useState('');
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [plan, setPlan] = useState({ mode: 'round_robin', teamId: '', assignTo: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const branches = useLoad(() => (user.role === 'super_admin' ? org.branches() : Promise.resolve({ branches: [] })), []);
  const teams = useLoad(() => org.teams(), []);
  const people = useLoad(() => org.users({}), []);
  const targetBranch = user.role === 'super_admin' ? branchId : user.branchId;
  const branchTeams = (teams.data?.teams || []).filter(t => t.branchId === targetBranch);
  const branchPeople = (people.data?.users || []).filter(u => u.branchId === targetBranch && ['employee', 'team_leader'].includes(u.role));

  const step = result ? 3 : preview ? 2 : 1;

  const send = async dryRun => {
    const form = new FormData();
    form.append('file', file);
    if (user.role === 'super_admin') form.append('branchId', branchId);
    if (dryRun) form.append('dryRun', 'true');
    else if (plan.mode === 'assign') form.append('assignTo', plan.assignTo);
    else if (plan.mode !== 'none') { form.append('strategy', plan.mode); if (plan.teamId) form.append('teamId', plan.teamId); }
    return crm.importLeads(form);
  };

  const check = async f => {
    setFile(f); setError(''); setPreview(null);
    if (user.role === 'super_admin' && !branchId) { setError('Choose the branch these leads belong to first.'); return; }
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', f);
      if (user.role === 'super_admin') form.append('branchId', branchId);
      form.append('dryRun', 'true');
      setPreview(await crm.importLeads(form));
    } catch (e) { setError(errorMessage(e)); setFile(null); } finally { setBusy(false); }
  };

  const commit = async () => {
    setBusy(true); setError('');
    try { const r = await send(false); setResult(r); toast(`${r.imported} leads imported`); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  const reset = () => { setFile(null); setPreview(null); setResult(null); setError(''); if (input.current) input.current.value = ''; };
  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob([TEMPLATE], { type: 'text/csv' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'my-connect-leads-template.csv' });
    a.click(); URL.revokeObjectURL(url);
  };

  return (
    <>
      <Link to="/leads" className="mc-back"><ArrowLeft size={15} />Leads</Link>
      <PageHeader title="Import leads" description="Upload an Excel (.xlsx) or CSV file. You see every problem row before anything is saved." actions={<Button onClick={downloadTemplate}><Download size={15} />Download template</Button>} />

      <div className="mc-steps" aria-label="Import progress">
        {['Upload file', 'Check and choose owners', 'Done'].map((s, i) => (
          <span key={s} className={step === i + 1 ? 'is-current' : step > i + 1 ? 'is-done' : ''}><b>{i + 1}</b>{s}</span>
        ))}
      </div>
      <ErrorNote error={error} />

      {step === 1 && (
        <div className="mc-stack" style={{ marginTop: error ? 14 : 0 }}>
          {user.role === 'super_admin' && (
            <div style={{ maxWidth: 360 }}>
              <Field label="Branch" hint="Leads belong to one branch and are visible only to it.">
                <select className="mc-select" value={branchId} onChange={e => { setBranchId(e.target.value); setError(''); }}>
                  <option value="">Choose a branch</option>
                  {(branches.data?.branches || []).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </Field>
            </div>
          )}
          <div
            className={`mc-drop ${over ? 'is-over' : ''}`} role="button" tabIndex={0}
            onClick={() => input.current?.click()} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
            onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={e => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) check(f); }}
          >
            <Upload size={26} color="var(--line)" />
            <h3>{busy ? `Checking ${file?.name}…` : 'Drop your file here, or click to choose'}</h3>
            <p className="mc-muted">Excel (.xlsx) or CSV, up to 5 MB and 5,000 rows. A phone column is required; name, email, company, city, priority and notes are optional.</p>
            <input ref={input} type="file" hidden accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={e => e.target.files?.[0] && check(e.target.files[0])} />
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="mc-cols" style={{ marginTop: 14 }}>
          <div className="mc-stack" style={{ gap: 20 }}>
            <div className="mc-band">
              <div><small>Rows in file</small><b>{preview.totalRows}</b><span className="mc-row" style={{ gap: 4, flexWrap: "nowrap" }}><FileSpreadsheet size={12} style={{ flex: "none" }} /><span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{file.name}</span></span></div>
              <div className="is-good"><small>Ready to import</small><b>{preview.valid}</b><span>new leads</span></div>
              <div className={preview.errors.length ? 'is-alert' : ''}><small>Rows with problems</small><b>{preview.errors.length}</b><span>will be skipped</span></div>
              <div><small>Already in branch</small><b>{preview.duplicates.length}</b><span>will be skipped</span></div>
            </div>
            {preview.errors.length + preview.duplicates.length > 0 && (
              <Panel title="Skipped rows" description="Fix these in your file and import it again to add them." flush>
                <div className="mc-table-wrap" style={{ maxHeight: 260, overflowY: 'auto' }}>
                  <table className="mc-table">
                    <thead><tr><th>Row</th><th>Problem</th></tr></thead>
                    <tbody>
                      {[...preview.errors, ...preview.duplicates.map(d => ({ ...d, message: `${phone(d.phone)} is already a lead in this branch` }))]
                        .sort((a, b) => a.rowNumber - b.rowNumber)
                        .map(e => <tr key={`${e.rowNumber}-${e.message}`}><td className="mc-nowrap">Row {e.rowNumber}</td><td>{e.message}</td></tr>)}
                    </tbody>
                  </table>
                </div>
              </Panel>
            )}
            {preview.preview.length > 0 && (
              <Panel title="First leads in the file" flush>
                <div className="mc-table-wrap">
                  <table className="mc-table">
                    <thead><tr><th>Name</th><th>Phone</th><th>Company</th><th>City</th><th>Priority</th></tr></thead>
                    <tbody>{preview.preview.slice(0, 8).map(r => <tr key={r.rowNumber}><td className="mc-cell-main">{r.name}</td><td className="mc-nowrap">{phone(r.phone)}</td><td>{r.company}</td><td>{r.city}</td><td><PriorityBadge priority={r.priority} /></td></tr>)}</tbody>
                  </table>
                </div>
              </Panel>
            )}
          </div>

          <Panel title="Who gets these leads?">
            <div className="mc-stack">
              <div className="mc-choice">
                {[
                  ['round_robin', 'Round-robin', 'Share the leads out one at a time, in turn.'],
                  ['least_loaded', 'Balance workload', 'Give each lead to whoever has the fewest open leads.'],
                  ['assign', 'One person', 'Give all of them to one employee.'],
                  ['none', 'Leave unassigned', 'Distribute them later from the Leads page.'],
                ].map(([k, title, text]) => (
                  <label key={k} className={plan.mode === k ? 'is-on' : ''}><input type="radio" name="mode" checked={plan.mode === k} onChange={() => setPlan({ ...plan, mode: k })} /><div><strong>{title}</strong><small>{text}</small></div></label>
                ))}
              </div>
              {['round_robin', 'least_loaded'].includes(plan.mode) && (
                <Field label="Share among">
                  <select className="mc-select" value={plan.teamId} onChange={e => setPlan({ ...plan, teamId: e.target.value })}>
                    <option value="">Every employee in the branch</option>
                    {branchTeams.map(t => <option key={t.id} value={t.id}>{t.name} team ({t.memberCount})</option>)}
                  </select>
                </Field>
              )}
              {plan.mode === 'assign' && (
                <Field label="Employee">
                  <select className="mc-select" value={plan.assignTo} onChange={e => setPlan({ ...plan, assignTo: e.target.value })}>
                    <option value="">Choose a person</option>
                    {branchPeople.map(u => <option key={u.id} value={u.id}>{u.name}, ext {u.extension} ({u.openLeads} open)</option>)}
                  </select>
                </Field>
              )}
              <div className="mc-row" style={{ justifyContent: 'flex-end' }}>
                <Button onClick={reset}>Choose another file</Button>
                <Button variant="primary" loading={busy} disabled={!preview.valid || (plan.mode === 'assign' && !plan.assignTo)} onClick={commit}>Import {preview.valid} leads</Button>
              </div>
            </div>
          </Panel>
        </div>
      )}

      {step === 3 && (
        <div className="mc-stack" style={{ marginTop: 14, gap: 20 }}>
          <div className="mc-alert mc-alert-info">{result.imported} leads imported from {result.fileName}{result.errors.length + result.duplicates.length ? `, ${result.errors.length + result.duplicates.length} rows skipped` : ''}.</div>
          {result.assignment?.perEmployee?.length > 0 && (
            <Panel title="How they were shared" flush>
              <table className="mc-table">
                <thead><tr><th>Employee</th><th className="num">Received</th><th className="num">Open leads now</th></tr></thead>
                <tbody>{result.assignment.perEmployee.map(p => <tr key={p.employeeId}><td><span className="mc-row" style={{ gap: 6 }}>{p.name}<Ext>{p.extension}</Ext></span></td><td className="num">{p.assigned}</td><td className="num">{p.openLeads}</td></tr>)}</tbody>
              </table>
            </Panel>
          )}
          {result.assignment?.assignee && <p>All leads were assigned to {result.assignment.assignee.name} (ext {result.assignment.assignee.extension}).</p>}
          <div className="mc-row">
            <Button variant="primary" onClick={() => navigate('/leads?sort=created')}>View leads</Button>
            <Button onClick={reset}>Import another file</Button>
          </div>
        </div>
      )}
    </>
  );
}
