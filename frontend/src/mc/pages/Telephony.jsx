import { useEffect, useState } from 'react';
import { Lock, PhoneIncoming, PhoneOutgoing, ShieldCheck } from 'lucide-react';
import { errorMessage, org, telephony } from '../api';
import { PROVIDER_LABEL, dateTime, phone } from '../format';
import { Button, ErrorNote, Ext, Field, Loading, PageHeader, Panel, RoleTag, Signal, useLoad, useToast } from '../ui';

const PROVIDER_NOTE = {
  simulator: 'Real two-way browser audio with no phone bill. Best for demos and training.',
  twilio: 'Global cloud telephony. Trial accounts can only call verified numbers.',
  exotel: 'Indian cloud telephony. Needs a KYC-verified business account.',
  plivo: 'Cloud telephony with Indian numbers and call recording.',
};
const FIELD_LABEL = { accountSid: 'Account SID', authToken: 'Auth token', apiKey: 'API key', apiToken: 'API token', subdomain: 'Subdomain (e.g. api.exotel.com)', authId: 'Auth ID' };

export default function Telephony() {
  const toast = useToast();
  const { data, error, loading, reload, setData } = useLoad(() => telephony.config(), []);
  const directory = useLoad(() => org.directory(), []);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    if (data) setForm({ provider: data.config.provider, incomingNumber: data.config.incomingNumber, outgoingNumber: data.config.outgoingNumber, ringTimeoutSec: data.config.ringTimeoutSec, credentials: { ...data.config.credentials } });
  }, [data]);

  if (error && !data) return <ErrorNote error={error} onRetry={reload} />;
  if (!data || !form) return <Loading />;
  const { config, providerFields } = data;

  const changeProvider = p => setForm(f => ({ ...f, provider: p, credentials: p === config.provider ? { ...config.credentials } : Object.fromEntries(providerFields[p].map(k => [k, ''])) }));

  const save = async e => {
    e.preventDefault();
    setSaving(true); setSaveError('');
    try {
      const body = { provider: form.provider, incomingNumber: form.incomingNumber, outgoingNumber: form.outgoingNumber, ringTimeoutSec: Number(form.ringTimeoutSec) };
      if (providerFields[form.provider].length) body.credentials = form.credentials;
      const r = await telephony.update(body);
      setData(d => ({ ...d, config: r.config }));
      toast('Central telephony saved');
    } catch (err) { setSaveError(errorMessage(err)); } finally { setSaving(false); }
  };

  return (
    <>
      <PageHeader title="Central telephony" description="One provider account and exactly two virtual numbers serve every branch. Only you, the Super Admin, can change them." />

      <div className="mc-lines" aria-label="Central numbers">
        <div className="mc-line">
          <div className="mc-line-label"><PhoneIncoming size={16} />Incoming line</div>
          <div className="mc-line-number">{phone(config.incomingNumber)}</div>
          <p>Customers of every branch call this number and reach an employee by extension.</p>
        </div>
        <div className="mc-line">
          <div className="mc-line-label"><PhoneOutgoing size={16} />Outgoing line</div>
          <div className="mc-line-number">{phone(config.outgoingNumber)}</div>
          <p>Every outbound call from every branch shows this caller ID.</p>
        </div>
      </div>

      <div className="mc-cols mc-section">
        <form className="mc-panel" onSubmit={save}>
          <div className="mc-panel-head"><div><h2>Provider account</h2><p>{config.updatedBy ? `Last changed by ${config.updatedBy}, ${dateTime(config.updatedAt)}` : 'Using the default configuration.'}</p></div></div>
          <div className="mc-panel-body mc-stack">
            <ErrorNote error={saveError} />
            <div className="mc-provider" role="radiogroup" aria-label="Provider">
              {Object.keys(providerFields).map(p => (
                <label key={p} className={form.provider === p ? 'is-on' : ''} style={{ position: 'relative' }}>
                  <input type="radio" name="provider" checked={form.provider === p} onChange={() => changeProvider(p)} />
                  <strong>{PROVIDER_LABEL[p]}</strong><small>{PROVIDER_NOTE[p]}</small>
                </label>
              ))}
            </div>
            <div className="mc-grid-2">
              <Field label="Incoming number"><input className="mc-input" required value={form.incomingNumber} onChange={e => setForm({ ...form, incomingNumber: e.target.value })} /></Field>
              <Field label="Outgoing number"><input className="mc-input" required value={form.outgoingNumber} onChange={e => setForm({ ...form, outgoingNumber: e.target.value })} /></Field>
              {providerFields[form.provider].map(k => (
                <Field key={k} label={FIELD_LABEL[k] || k} hint={form.credentials[k]?.startsWith('••••') ? 'Saved. Type a new value to replace it.' : undefined}>
                  <input className="mc-input" autoComplete="off" type={/token|key/i.test(k) ? 'password' : 'text'} value={form.credentials[k] || ''} onChange={e => setForm({ ...form, credentials: { ...form.credentials, [k]: e.target.value } })} />
                </Field>
              ))}
              <Field label="Ring time before a call counts as missed" hint="Seconds, 5 to 120."><input className="mc-input" type="number" min={5} max={120} required value={form.ringTimeoutSec} onChange={e => setForm({ ...form, ringTimeoutSec: e.target.value })} /></Field>
            </div>
            <div className="mc-row" style={{ justifyContent: 'flex-end' }}><Button type="submit" variant="primary" loading={saving}>Save telephony settings</Button></div>
          </div>
        </form>

        <Panel title="Rules this setup enforces">
          <ul className="mc-stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 12, fontSize: 13.5 }}>
            <li className="mc-row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}><Lock size={16} color="var(--line)" style={{ flex: 'none', marginTop: 2 }} /><span>Only the Super Admin can see or change the provider account. Credentials are never shown in full again after saving.</span></li>
            <li className="mc-row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}><PhoneIncoming size={16} color="var(--line)" style={{ flex: 'none', marginTop: 2 }} /><span>Exactly two numbers exist: one incoming, one outgoing. Adding a third number or a branch number is refused.</span></li>
            <li className="mc-row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}><ShieldCheck size={16} color="var(--line)" style={{ flex: 'none', marginTop: 2 }} /><span>Every answered call is recorded automatically. This cannot be switched off. Only administrators can play recordings.</span></li>
          </ul>
        </Panel>
      </div>

      <div className="mc-section">
        <Panel title="Extension directory" description="Calls to the incoming line reach these extensions." flush>
          {!directory.data ? <Loading /> : (
            <div className="mc-table-wrap">
              <table className="mc-table">
                <thead><tr><th>Extension</th><th>Name</th><th>Role</th><th>Branch</th><th>Team</th><th>Status</th></tr></thead>
                <tbody>{directory.data.directory.map(d => <tr key={d.id}><td><Ext>{d.extension}</Ext></td><td className="mc-cell-main">{d.name}</td><td><RoleTag role={d.role} /></td><td className="mc-muted">{d.branchName || 'All branches'}</td><td className="mc-muted">{d.teamName || '—'}</td><td><Signal status={d.agentStatus} /></td></tr>)}</tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
