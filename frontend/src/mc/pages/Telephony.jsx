import { useEffect, useState } from 'react';
import { Bot, Copy, Lock, PhoneIncoming, PhoneOutgoing, PlugZap, ShieldCheck } from 'lucide-react';
import { errorMessage, org, telephony } from '../api';
import { PROVIDER_LABEL, dateTime, phone } from '../format';
import { Button, ErrorNote, Ext, Field, Loading, PageHeader, Panel, RoleTag, Signal, useLoad, useToast } from '../ui';

const PROVIDER_NOTE = {
  simulator: 'Simulation. Two browsers talk to each other; no phone network, no bill. For training and testing.',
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

  const changeProvider = p => setForm(f => ({ ...f, provider: p, credentials: p === config.provider ? { ...config.credentials } : Object.fromEntries(providerFields[p].map(k => [k, (p === 'exotel' && config.exotel?.credentials?.[k]) || ''])) }));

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
              <p className="mc-muted" style={{ margin: 0, fontSize: 13 }}>Your Exotel account is already set on the server, so there is nothing to type. A full set typed here takes priority.</p>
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
        <Panel title="Rules this setup enforces">
          <ul className="mc-stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 12, fontSize: 13.5 }}>
            <li className="mc-row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}><Lock size={16} color="var(--line)" style={{ flex: 'none', marginTop: 2 }} /><span>Only the Super Admin can see or change the provider account. Credentials are never shown in full again after saving.</span></li>
            <li className="mc-row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}><PhoneIncoming size={16} color="var(--line)" style={{ flex: 'none', marginTop: 2 }} /><span>Exactly two numbers exist: one incoming, one outgoing. Adding a third number or a branch number is refused.</span></li>
            <li className="mc-row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}><ShieldCheck size={16} color="var(--line)" style={{ flex: 'none', marginTop: 2 }} /><span>Every answered call is recorded automatically. This cannot be switched off. Only administrators can play recordings.</span></li>
          </ul>
        </Panel>
        </div>
      </div>

      <div className={`${config.exotel ? 'mc-cols-even' : ''} mc-section`}>
        {config.exotel && <ExotelStatus config={config} />}
        <AriaOverflow />
      </div>

      <div className="mc-section"><CallMenu directory={directory.data?.directory} /></div>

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
    ...(urls.gather ? [['Gather applet at the start of the inbound flow, dynamic URL: plays the call menu from Telephony → Call menu ("Press 1 for …")', urls.gather]] : []),
    ['Connect applet, dynamic "dial whom" URL (inbound flow)', urls.dialWhom],
    ['Passthru applet after Connect (inbound flow). Answers 200 normally and 302 when ARIA takes the call', urls.passthru],
    ...(urls.ariaStream ? [['Voicebot (AgentStream) applet on the Passthru 302 branch: ARIA answers missed calls', urls.ariaStream]] : []),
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
        {urls ? (
          <details className="mc-telephony-urls">
            <summary>Webhook addresses for the Exotel call flow ({rows.length})</summary>
            <div className="mc-stack" style={{ gap: 12, marginTop: 12 }}>
              {rows.map(([label, v]) => (
                <div key={label}>
                  <div className="mc-muted" style={{ fontSize: 12.5, marginBottom: 4 }}>{label}</div>
                  <div className="mc-row" style={{ flexWrap: 'nowrap' }}>
                    <input className="mc-input" readOnly value={v} onFocus={e => e.target.select()} style={{ fontSize: 12 }} aria-label={label} />
                    <Button onClick={() => copy(v)} aria-label={`Copy ${label}`}><Copy size={15} /></Button>
                  </div>
                </div>
              ))}
              <p className="mc-muted" style={{ margin: 0, fontSize: 12.5 }}>These addresses contain a secret token. Keep them private.</p>
            </div>
          </details>
        ) : <p className="mc-dock-warn" style={{ margin: 0 }}>Set PUBLIC_URL on the server (the public https address of this app) to get the webhook URLs Exotel needs.</p>}
        <p className="mc-muted" style={{ margin: 0, fontSize: 12.5 }}>Each employee needs a mobile number on their account: Exotel rings it for every call.</p>
      </div>
    </Panel>
  );
}

const LINE_LABEL = { twilio: 'Twilio', exotel: 'Exotel (Voicebot / AgentStream)' };

/** Which phone line ARIA uses: its own calls, and how missed calls reach it. People always call over Exotel. */
function AriaLines({ view, form, saving, onSave }) {
  const toast = useToast();
  const l = view.lines;
  if (!l) return null; // a server from before this setting existed
  const set = (key, value, message) => onSave({ ...form, [key]: value }, message);
  const copy = async v => { try { await navigator.clipboard.writeText(v); toast('Copied'); } catch { toast('Copy failed. Select the text and copy it.', 'error'); } };
  return (
    <div className="mc-stack" style={{ gap: 10, paddingTop: 4 }}>
      <Field label="ARIA's own calls (AI campaigns and test calls) go out through">
        <select className="mc-input" value={form.outboundVia} disabled={saving || l.forced} onChange={e => set('outboundVia', e.target.value, 'ARIA\'s calling line saved')}>
          <option value="auto">Automatic (now: {LINE_LABEL[l.outbound]})</option>
          <option value="twilio">Twilio{l.twilio.number ? ` (${l.twilio.number})` : ''}</option>
          <option value="exotel">Exotel Voicebot (AgentStream)</option>
        </select>
      </Field>
      <p className="mc-muted" style={{ margin: 0, fontSize: 12.5 }}>
        Now: <strong>ARIA via {LINE_LABEL[l.outbound]}</strong>{l.forced ? ' (set on the server with ARIA_TRANSPORT)' : ''}. People's calls always go over Exotel; every ARIA call is saved to the same CRM.
        {l.outbound === 'twilio' && !l.twilio.ready && <> Twilio is not ready: {l.twilio.missing.join(', ')}.</>}
        {l.outbound === 'exotel' && !l.exotel.ready && <> Exotel Voicebot is not ready: {l.exotel.missing.join(', ')}.</>}
        {' '}A Twilio trial account only calls numbers verified in Twilio.
      </p>
      <Field label="Missed calls reach ARIA through">
        <select className="mc-input" value={form.via} disabled={saving} onChange={e => set('via', e.target.value, 'Overflow route saved')}>
          <option value="agentstream">Exotel Voicebot applet (Passthru 302 branch)</option>
          <option value="twilio_number">ARIA's Twilio number{l.twilio.number ? ` (${l.twilio.number})` : ''}: Exotel dials it when nobody answers</option>
        </select>
      </Field>
      {form.via === 'twilio_number' && (
        <div className="mc-stack" style={{ gap: 6, fontSize: 12.5 }}>
          <span className="mc-muted">In the Twilio console, set this number's "A call comes in" webhook (HTTP POST) to:</span>
          {l.twilio.voiceUrl ? (
            <div className="mc-row" style={{ flexWrap: 'nowrap' }}>
              <input className="mc-input" readOnly value={l.twilio.voiceUrl} onFocus={e => e.target.select()} style={{ fontSize: 12 }} aria-label="Twilio voice webhook URL" />
              <Button onClick={() => copy(l.twilio.voiceUrl)} aria-label="Copy the Twilio voice webhook URL"><Copy size={15} /></Button>
            </div>
          ) : <span className="mc-dock-warn">Needs a public https URL (PUBLIC_URL or the ngrok tunnel).</span>}
          <span className="mc-muted">No Voicebot applet is needed: the Connect applet's dial-whom URL answers with ARIA's number once no employee can take the call. On an Exotel trial, Exotel may only dial numbers verified on the Exotel account, so verify ARIA's Twilio number there too.</span>
        </div>
      )}
    </div>
  );
}

/** Phase 5: ARIA answers incoming calls that no employee could take. Human routing always goes first. */
function AriaOverflow() {
  const toast = useToast();
  const [view, setView] = useState(null), [form, setForm] = useState(null), [saving, setSaving] = useState(false), [err, setErr] = useState('');
  const formOf = st => ({ enabled: st.enabled, start: st.start, end: st.end, maxConcurrent: st.maxConcurrent, via: st.via, outboundVia: st.outboundVia });
  const load = () => telephony.overflow().then(v => { setView(v); setForm(formOf(v.settings)); }).catch(e => setErr(errorMessage(e)));
  useEffect(() => { load(); }, []);
  const save = async (next, message) => {
    setSaving(true); setErr('');
    try { const v = await telephony.saveOverflow({ ...next, maxConcurrent: Number(next.maxConcurrent) }); setView(v); setForm(formOf(v.settings)); toast(message || (v.settings.enabled ? 'ARIA overflow is on' : 'ARIA overflow is off')); }
    catch (e) { setErr(errorMessage(e)); } finally { setSaving(false); }
  };
  if (!view || !form) return <Panel title="ARIA answers missed calls">{err ? <ErrorNote error={err} /> : <Loading />}</Panel>;
  const s = view.settings;
  return (
    <Panel title="ARIA answers missed calls" description="When no employee answers an incoming call, ARIA picks up, helps the caller and books a call-back for your team.">
      <div className="mc-stack" style={{ gap: 12, fontSize: 13.5 }}>
        <div className="mc-row" style={{ justifyContent: 'space-between' }}>
          <span className="mc-row" style={{ gap: 8 }}><Bot size={16} /><strong>{s.enabled ? 'On' : 'Off'}</strong><span className="mc-muted">{view.reasonNow}</span></span>
          <Button variant={s.enabled ? undefined : 'primary'} loading={saving} onClick={() => save({ ...form, enabled: !s.enabled })}>{s.enabled ? 'Turn off' : 'Turn on'}</Button>
        </div>
        {!view.ready.ready && <p className="mc-dock-warn" style={{ margin: 0 }}>ARIA cannot answer phone calls yet. Missing: {view.ready.missing.join(', ')}. Callers get the missed-call follow-up instead.</p>}
        {view.killSwitch && <p className="mc-dock-warn" style={{ margin: 0 }}>The ARIA kill switch is on (AI campaigns page), so ARIA takes no calls.</p>}
        <div className="mc-row" style={{ gap: 10, alignItems: 'flex-end' }}>
          <Field label="From"><input className="mc-input" type="time" value={form.start} onChange={e => setForm({ ...form, start: e.target.value })} /></Field>
          <Field label="Until"><input className="mc-input" type="time" value={form.end} onChange={e => setForm({ ...form, end: e.target.value })} /></Field>
          <Field label="Calls at once"><input className="mc-input" type="number" min="1" max="10" value={form.maxConcurrent} onChange={e => setForm({ ...form, maxConcurrent: e.target.value })} style={{ width: 90 }} /></Field>
          <Button loading={saving} onClick={() => save(form)}>Save hours</Button>
        </div>
        {err && <ErrorNote error={err} />}
        <AriaLines view={view} form={form} saving={saving} onSave={save} />
        <dl className="mc-dl">
          <dt>Last 7 days</dt><dd>{view.last7.calls} call{view.last7.calls === 1 ? '' : 's'} sent to ARIA, {view.last7.answered} answered, {view.last7.resolved} with a clear outcome</dd>
          <dt>On a call now</dt><dd>{view.active}</dd>
        </dl>
        <p className="mc-muted" style={{ margin: 0, fontSize: 12.5 }}>Order: the dialled extension, the caller's lead owner, then available employees in the branch. ARIA only answers after all of them. Unclear calls and callers who hang up still get a call-back follow-up. Times are {s.timezone}.</p>
      </div>
    </Panel>
  );
}

const MENU_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const greetingText = options => (options.length
  ? `Welcome to MY CONNECT. ${options.map(o => `Press ${o.key} for ${o.label}.`).join(' ')} Or stay on the line and we will connect you.`
  : 'Welcome to MY CONNECT. Please stay on the line and we will connect you.');

/** "Press 1 for Sakas, press 2 for Sales": what each key on the incoming line connects to. */
function CallMenu({ directory }) {
  const toast = useToast();
  const menu = useLoad(() => telephony.callMenu(), []);
  const depts = useLoad(() => org.departments({}), []);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (menu.data) setForm({ enabled: menu.data.menu.enabled, options: menu.data.menu.options.map(o => ({ key: o.key, label: o.label, target: o.userId ? `u:${o.userId}` : `d:${o.departmentId}` })) });
  }, [menu.data]);

  if (!form) return <Panel title="Call menu">{menu.error ? <ErrorNote error={menu.error} onRetry={menu.reload} /> : <Loading />}</Panel>;
  const people = (directory || []).filter(d => ['employee', 'team_leader', 'branch_admin'].includes(d.role));
  const departments = depts.data?.departments || [];
  const nameOf = target => {
    const [kind, id] = String(target || '').split(':');
    if (kind === 'u') return people.find(p => p.id === id)?.name.split(' ')[0] || '';
    if (kind === 'd') return departments.find(d => d.id === id)?.name || '';
    return '';
  };
  const shown = form.options.filter(o => o.target).map(o => ({ key: o.key, label: o.label.trim() || nameOf(o.target) }));
  const setOpt = (i, patch) => setForm(f => ({ ...f, options: f.options.map((o, j) => (j === i ? { ...o, ...patch } : o)) }));
  const freeKey = () => MENU_KEYS.find(k => !form.options.some(o => o.key === k));
  const add = () => { const key = freeKey(); if (key) setForm(f => ({ ...f, options: [...f.options, { key, label: '', target: '' }] })); };

  const save = async e => {
    e.preventDefault();
    setSaving(true); setErr('');
    try {
      const options = form.options.map(o => {
        if (!o.target) throw new Error(`Key ${o.key}: choose who it connects to`);
        const [kind, id] = o.target.split(':');
        return { key: o.key, label: o.label.trim() || undefined, ...(kind === 'u' ? { userId: id } : { departmentId: id }) };
      });
      const r = await telephony.saveCallMenu({ enabled: form.enabled, options });
      menu.setData({ menu: r.menu });
      toast(r.menu.enabled ? 'Call menu saved and on' : 'Call menu saved (off)');
    } catch (e2) { setErr(errorMessage(e2)); }
    finally { setSaving(false); }
  };

  return (
    <Panel title="Call menu" description="What a caller hears on the incoming number before they are connected. Each key rings that person, or the free person in that department who has waited longest. If they can't pick up, the call goes on as usual: the customer's own person, anyone free in the branch, then ARIA. Callers who press nothing are connected as usual, and four-digit extensions still work.">
      <form onSubmit={save} className="mc-stack">
        <ErrorNote error={err} />
        <label className="mc-row" style={{ gap: 8, fontSize: 14 }}>
          <input type="checkbox" checked={form.enabled} onChange={e => setForm({ ...form, enabled: e.target.checked })} />
          Play the call menu to callers
        </label>
        {form.options.length === 0 && <p className="mc-muted" style={{ margin: 0, fontSize: 13.5 }}>No options yet. Add one, for example "Press 1 for Sakas".</p>}
        {form.options.map((o, i) => (
          <div key={i} className="mc-menu-row">
            <Field label="Key">
              <select className="mc-select" value={o.key} onChange={e => setOpt(i, { key: e.target.value })} aria-label={`Key for option ${i + 1}`}>
                {MENU_KEYS.filter(k => k === o.key || !form.options.some(x => x.key === k)).map(k => <option key={k} value={k}>{k}</option>)}
              </select>
            </Field>
            <Field label="Connects to">
              <select className="mc-select" required value={o.target} onChange={e => setOpt(i, { target: e.target.value })}>
                <option value="">Choose a person or department</option>
                <optgroup label="People">{people.map(p => <option key={p.id} value={`u:${p.id}`}>{p.name} (ext {p.extension}{p.branchName ? `, ${p.branchName}` : ''})</option>)}</optgroup>
                {departments.length > 0 && <optgroup label="Departments">{departments.map(d => <option key={d.id} value={`d:${d.id}`}>{d.name}{d.branchName ? ` (${d.branchName})` : ''}</option>)}</optgroup>}
              </select>
            </Field>
            <Field label="Caller hears">
              <input className="mc-input" maxLength={40} value={o.label} placeholder={nameOf(o.target) || 'Name'} onChange={e => setOpt(i, { label: e.target.value })} />
            </Field>
            <Button onClick={() => setForm(f => ({ ...f, options: f.options.filter((_, j) => j !== i) }))} aria-label={`Remove key ${o.key}`}>Remove</Button>
          </div>
        ))}
        <div className="mc-row" style={{ justifyContent: 'space-between' }}>
          <Button onClick={add} disabled={!freeKey()}>Add option</Button>
          <Button type="submit" variant="primary" loading={saving}>Save call menu</Button>
        </div>
        <div className="mc-menu-greeting">
          <b>Callers hear</b>
          <p>{greetingText([...shown].sort((a, b) => a.key.localeCompare(b.key)))}</p>
          <small>On the customer phone simulator this is read out and shown with buttons. On Exotel, paste this text into the greeting of the IVR (Gather) step before the Connect step in your call flow, with up to 1 digit; Exotel passes the key to MY CONNECT.</small>
        </div>
      </form>
    </Panel>
  );
}
