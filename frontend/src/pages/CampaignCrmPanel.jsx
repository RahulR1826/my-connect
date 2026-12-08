// Phase 4: ARIA campaign audience from CRM leads, calling rules, outcomes, and the global kill switch.
import { useEffect, useState } from 'react';
import { Loader2, OctagonX, Play, UserPlus, Eye } from 'lucide-react';
import api from '../services/api';

const STATUSES = [['new', 'New'], ['contacted', 'Contacted'], ['interested', 'Interested'], ['follow_up', 'Follow-up']];
const DISPOSITIONS = { interested: 'Interested', not_interested: 'Not interested', callback_requested: 'Callback booked', information_shared: 'Info shared', dnd_requested: 'Asked not to be called', busy: 'Busy', no_answer: 'No answer', switched_off: 'Unreachable' };
const SKIP_LABELS = { closed: 'already converted or lost', dnd: 'on Do Not Call', invalid: 'invalid number', duplicate: 'already in this campaign', otherCampaign: 'queued in another campaign', noConsent: 'no recorded consent to calls' };
const err = e => e.response?.data?.error || e.message;

/** Page-wide banner: the global stop for every ARIA campaign call. */
export function AriaKillSwitch({ onChange }) {
  const [state, setState] = useState(null), [busy, setBusy] = useState(false), [msg, setMsg] = useState('');
  useEffect(() => { api.get('/campaign/kill-switch').then(r => setState(r.data)).catch(() => setState({ on: false })); }, []);
  const flip = async on => {
    if (on && !window.confirm('Stop all ARIA campaign calling now? Running campaigns pause and calls in progress are hung up.')) return;
    setBusy(true); setMsg('');
    try {
      const { data } = await api.put('/campaign/kill-switch', { on });
      setState(data);
      setMsg(on ? `All ARIA calling stopped. ${data.paused} campaign(s) paused, ${data.ended} call(s) hung up.` : 'ARIA calling allowed again. Campaigns stay paused until you start them.');
      onChange?.();
    } catch (e) { setMsg(err(e)); } finally { setBusy(false); }
  };
  if (!state) return null;
  return <div className={`vi-killswitch ${state.on ? 'is-on' : ''}`} role="region" aria-label="ARIA kill switch">
    <div>
      <strong>{state.on ? 'ARIA calling is stopped' : 'ARIA calling is allowed'}</strong>
      <p>{state.on ? 'No campaign can dial until you allow calling again.' : 'Stops every ARIA campaign at once and hangs up calls in progress.'}{msg && <span className="block mt-1">{msg}</span>}</p>
    </div>
    {state.on
      ? <button disabled={busy} className="btn-ghost border" onClick={() => flip(false)}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} Allow calling</button>
      : <button disabled={busy} className="btn-danger" onClick={() => flip(true)}>{busy ? <Loader2 size={14} className="animate-spin" /> : <OctagonX size={14} />} Stop all ARIA calls</button>}
  </div>;
}

/** Outcomes from the CRM call ledger, plus the campaign's calling rules. */
export function CampaignOutcomes({ detail }) {
  const o = detail.outcomes, p = detail.policy;
  if (!o || !p) return null;
  const tiles = [['Calls', o.calls], ['Connect rate', `${o.connectRate}%`], ['Avg talk', o.avgTalkSec ? `${o.avgTalkSec}s` : '—'], ['Handed to a person', o.handovers], ['Needs review', o.review]];
  return <div className="space-y-3">
    <div className="vi-outcome-tiles">{tiles.map(([k, v]) => <div key={k}><strong>{v}</strong><span>{k}</span></div>)}</div>
    {Object.keys(o.byDisposition).length > 0 && <div className="flex flex-wrap gap-2 text-xs">{Object.entries(o.byDisposition).sort((a, b) => b[1] - a[1]).map(([k, v]) => <span key={k} className="bg-slate-50 border border-slate-100 px-2.5 py-1.5 rounded-lg"><strong>{v}</strong> {DISPOSITIONS[k] || k}</span>)}</div>}
    <p className="text-xs text-slate-500">Calls {p.callingStart} to {p.callingEnd} ({detail.timezone || 'IST'}). Busy and no-answer are retried up to {p.maxAttempts} attempt{p.maxAttempts > 1 ? 's' : ''}, {p.retryDelayMin} minutes apart. Interested customers become a follow-up for their owner, due within the hour.</p>
  </div>;
}

/** Pick campaign contacts from CRM leads: preview first, then add. */
export function AddCrmLeads({ campaignId, disabled, onAdded }) {
  const [branches, setBranches] = useState([]), [branchId, setBranchId] = useState(''), [statuses, setStatuses] = useState(['new', 'contacted']);
  const [limit, setLimit] = useState(50), [preview, setPreview] = useState(null), [busy, setBusy] = useState(false), [msg, setMsg] = useState('');
  useEffect(() => { api.get('/branches').then(r => setBranches(r.data.branches || [])).catch(() => {}); }, []);
  useEffect(() => { setPreview(null); }, [branchId, statuses, limit, campaignId]);
  const body = dryRun => ({ branchId: branchId || null, statuses, limit: Number(limit), dryRun });
  const run = async dryRun => {
    setBusy(true); setMsg('');
    try {
      const { data } = await api.post(`/campaign/${campaignId}/leads`, body(dryRun));
      if (dryRun) setPreview(data);
      else { setPreview(null); setMsg(`${data.added} lead${data.added === 1 ? '' : 's'} added from the CRM.`); onAdded?.(); }
    } catch (e) { setMsg(err(e)); } finally { setBusy(false); }
  };
  const toggle = s => setStatuses(statuses.includes(s) ? statuses.filter(x => x !== s) : [...statuses, s]);
  const skipped = preview ? Object.entries(preview.skipped).filter(([, n]) => n > 0) : [];
  return <div className="vi-crm-leads space-y-3">
    <div><h4 className="font-semibold">Add leads from the CRM</h4><p className="text-xs text-slate-500">Each contact stays linked to its lead, so ARIA's outcome updates that lead's status and timeline. Converted, lost and Do Not Call leads are never added.</p></div>
    <div className="flex flex-wrap items-end gap-3 text-sm">
      <label className="vi-field">Branch<select value={branchId} onChange={e => setBranchId(e.target.value)}><option value="">All branches</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      <fieldset className="flex flex-wrap gap-3 items-center"><legend className="text-xs text-slate-500 mb-1">Lead status</legend>{STATUSES.map(([v, l]) => <label key={v} className="flex items-center gap-1.5"><input type="checkbox" checked={statuses.includes(v)} onChange={() => toggle(v)} />{l}</label>)}</fieldset>
      <label className="vi-field" style={{ width: 110 }}>Up to<input type="number" min="1" max="1000" value={limit} onChange={e => setLimit(e.target.value)} /></label>
    </div>
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy || disabled || !statuses.length} className="btn-ghost border" onClick={() => run(true)}><Eye size={14} /> Preview</button>
      <button type="button" disabled={busy || disabled || !preview?.eligible} className="btn-primary" onClick={() => run(false)}>{busy ? <Loader2 size={14} className="animate-spin" /> : <UserPlus size={14} />} Add {preview?.eligible ?? ''} lead{preview?.eligible === 1 ? '' : 's'}</button>
    </div>
    {disabled && <p className="text-xs text-slate-500">Pause the campaign to add leads.</p>}
    {preview && <div className="text-sm bg-slate-50 rounded-lg p-3" role="status">
      <p><strong>{preview.eligible}</strong> of {preview.matched} matching leads can be called.{skipped.length > 0 && ` Left out: ${skipped.map(([k, n]) => `${n} ${SKIP_LABELS[k]}`).join(', ')}.`}</p>
      {preview.sample.length > 0 && <p className="text-xs text-slate-500 mt-1">For example: {preview.sample.map(s => `${s.name}${s.branch ? ` (${s.branch})` : ''}`).join(', ')}</p>}
    </div>}
    {msg && <p className="text-sm" role="status">{msg}</p>}
  </div>;
}
