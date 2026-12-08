import { useEffect, useState } from 'react';
import { Copy, Lock, PhoneIncoming, PhoneOutgoing, PlugZap, ShieldCheck } from 'lucide-react';
import { errorMessage, org, telephony } from '../api';
import { PROVIDER_LABEL, dateTime, phone } from '../format';
import { Button, ErrorNote, Ext, Field, Loading, PageHeader, Panel, RoleTag, Signal, useLoad, useToast } from '../ui';

const PROVIDER_NOTE = {
  simulator: 'Simulation. Two browsers talk to each other; no phone network, no bill. For demos and training.',
  exotel: 'Live calls over the Indian phone network. Needs a KYC-verified Exotel account and two ExoPhones.',
  twilio: 'Not implemented in this build.',
  plivo: 'Not implemented in this build.',
};
const FIELD_LABEL = { accountSid: 'Account SID', authToken: 'Auth token', apiKey: 'API key', apiToken: 'API token', subdomain: 'Region', authId: 'Auth ID' };
const SUBDOMAIN_LABEL = { 'api.exotel.com': 'Singapore (api.exotel.com)', 'api.in.exotel.com': 'Mumbai (api.in.exotel.com)' };
const CAPABILITY_TEXT = c => [
  c.carrier ? 'Calls go over the real phone network' : 'No real phone calls: browser-to-browser audio',
  c.agentEndpoint === 'phone' ? "Employees talk on their own mobile, which rings first" : 'Employees talk in the browser',
  c.recording === 'provider' ? 'The provider records each call; MY CONNECT downloads it after the call' : 'The browser records each answered call',
  c.transfer ? 'Live transfer to another extension' : 'No live transfer',
];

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
  const { config, providerFields, implementedProviders = Object.keys(providerFields), capabilities = {}, exotelSubdomains = [] } = data;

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
              {Object.keys(providerFields).map(p => {
                const ready = implementedProviders.includes(p);
                return (
                  <label key={p} className={form.provider === p ? 'is-on' : ''} style={{ position: 'relative', opacity: ready ? 1 : 0.55 }}>
                    <input type="radio" name="provider" disabled={!ready} checked={form.provider === p} onChange={() => changeProvider(p)} />
                    <strong>{PROVIDER_LABEL[p]}{!ready ? '' : capabilities[p]?.carrier ? ' (live)' : p === 'simulator' ? ' (simulation)' : ''}</strong><small>{PROVIDER_NOTE[p]}</small>
                  </label>
                );
              })}
            </div>
            {form.provider === 'exotel' && !config.encryptionAvailable && (
              <p className="mc-dock-warn" style={{ margin: 0 }}>The server has no TELEPHONY_ENCRYPTION_KEY, so it cannot store secrets. Set it on the server, or set the EXOTEL_* environment variables instead.</p>
            )}
            {form.provider === 'exotel' && config.exotel?.source === 'environment' && (
              <p className="mc-muted" style={{ margin: 0, fontSize: 13 }}>Exotel details currently come from the server's EXOTEL_* environment variables. Values typed here take priority.</p>
            )}
            <div className="mc-grid-2">
              <Field label="Incoming number"><input className="mc-input" required value={form.incomingNumber} onChange={e => setForm({ ...form, incomingNumber: e.target.value })} /></Field>
              <Field label="Outgoing number"><input className="mc-input" required value={form.outgoingNumber} onChange={e => setForm({ ...form, outgoingNumber: e.target.value })} /></Field>
              {providerFields[form.provider].map(k => k === 'subdomain' ? (
                <Field key={k} label={FIELD_LABEL[k]} hint="Where your Exotel account lives.">
                  <select className="mc-select" value={form.credentials[k] || ''} onChange={e => setForm({ ...form, credentials: { ...form.credentials, [k]: e.target.value } })}>
                    <option value="">Default (Singapore)</option>
                    {exotelSubdomains.map(d => <option key={d} value={d}>{SUBDOMAIN_LABEL[d] || d}</option>)}
                  </select>
                </Field>
              ) : (
                <Field key={k} label={FIELD_LABEL[k] || k} hint={form.credentials[k]?.startsWith('••••') ? 'Saved. Type a new value to replace it.' : undefined}>
                  <input className="mc-input" autoComplete="off" type={/token|key/i.test(k) ? 'password' : 'text'} value={form.credentials[k] || ''} onChange={e => setForm({ ...form, credentials: { ...form.credentials, [k]: e.target.value } })} />
                </Field>
              ))}
              <Field label="Ring time before a call counts as missed" hint="Seconds, 5 to 120."><input className="mc-input" type="number" min={5} max={120} required value={form.ringTimeoutSec} onChange={e => setForm({ ...form, ringTimeoutSec: e.target.value })} /></Field>
            </div>
            <div className="mc-row" style={{ justifyContent: 'flex-end' }}><Button type="submit" variant="primary" loading={saving}>Save telephony settings</Button></div>
          </div>
        </form>

        <div className="mc-stack">
        <Panel title={`${config.providerLabel || PROVIDER_LABEL[config.provider]} in use`}>
          <ul className="mc-stack" style={{ margin: 0, paddingLeft: 18, gap: 6, fontSize: 13.5 }}>
            {CAPABILITY_TEXT(config.capabilities || {}).map(t => <li key={t}>{t}</li>)}
          </ul>
        </Panel>
        {config.exotel && <ExotelStatus config={config} />}
        <Panel title="Rules this setup enforces">
          <ul className="mc-stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 12, fontSize: 13.5 }}>
            <li className="mc-row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}><Lock size={16} color="var(--line)" style={{ flex: 'none', marginTop: 2 }} /><span>Only the Super Admin can see or change the provider account. Credentials are never shown in full again after saving.</span></li>
            <li className="mc-row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}><PhoneIncoming size={16} color="var(--line)" style={{ flex: 'none', marginTop: 2 }} /><span>Exactly two numbers exist: one incoming, one outgoing. Adding a third number or a branch number is refused.</span></li>
            <li className="mc-row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}><ShieldCheck size={16} color="var(--line)" style={{ flex: 'none', marginTop: 2 }} /><span>Every answered call is recorded automatically. This cannot be switched off. Only administrators can play recordings.</span></li>
          </ul>
        </Panel>
        </div>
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

/** Exotel connection: test button, webhook URLs to paste into Exotel, last webhook and last error. */
function ExotelStatus({ config }) {
  const toast = useToast();
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState(null);
  const ex = config.exotel;
  const test = async () => {
    setTesting(true); setResult(null);
    try { setResult(await telephony.test()); } catch (e) { setResult({ ok: false, message: errorMessage(e) }); } finally { setTesting(false); }
  };
  const copy = async v => { try { await navigator.clipboard.writeText(v); toast('Copied'); } catch { toast('Copy failed. Select the text and copy it.', 'error'); } };
  const urls = ex.webhookUrls;
  const rows = urls ? [
    ['Status callback (sent with every outbound call automatically)', urls.status],
    ['Connect applet, dynamic "dial whom" URL (inbound flow)', urls.dialWhom],
    ['Passthru applet after Connect (inbound flow)', urls.passthru],
  ] : [];
  return (
    <Panel title="Exotel connection">
      <div className="mc-stack" style={{ gap: 12, fontSize: 13.5 }}>
        <p style={{ margin: 0 }}>{ex.configured ? `Account ${ex.accountSid} (${ex.source === 'environment' ? 'from server environment' : 'saved here'}), region ${ex.subdomain}.` : 'Account details are incomplete.'}</p>
        <div className="mc-row">
          <Button onClick={test} loading={testing} disabled={!ex.configured}><PlugZap size={15} />Test connection</Button>
          {result && <span style={{ color: result.ok ? '#1f7a4d' : 'var(--danger, #b42318)' }}>{result.message}</span>}
        </div>
        <dl className="mc-dl">
          <dt>Last webhook</dt><dd>{config.lastWebhookAt ? dateTime(config.lastWebhookAt) : 'None received yet'}</dd>
          <dt>Last provider error</dt><dd>{config.lastProviderError ? `${config.lastProviderError} (${dateTime(config.lastProviderErrorAt)})` : 'None'}</dd>
        </dl>
        {urls ? rows.map(([label, v]) => (
          <div key={label}>
            <div className="mc-muted" style={{ fontSize: 12.5, marginBottom: 4 }}>{label}</div>
            <div className="mc-row" style={{ flexWrap: 'nowrap' }}>
              <input className="mc-input" readOnly value={v} onFocus={e => e.target.select()} style={{ fontSize: 12 }} aria-label={label} />
              <Button onClick={() => copy(v)} aria-label={`Copy ${label}`}><Copy size={15} /></Button>
            </div>
          </div>
        )) : <p className="mc-dock-warn" style={{ margin: 0 }}>Set PUBLIC_URL on the server (the public https address of this app) to get the webhook URLs Exotel needs.</p>}
        <p className="mc-muted" style={{ margin: 0, fontSize: 12.5 }}>These URLs contain a secret token. Keep them private. Each employee also needs a mobile number on their account: Exotel rings it for every call.</p>
      </div>
    </Panel>
  );
}
