import { useEffect, useMemo, useState } from 'react';
import { errorMessage } from '../api';
import { CALL_STATUS_LABEL, duration, phone, toLocalInput } from '../format';
import { Button, ErrorNote, Field, Modal, useToast } from '../ui';
import { useSoftphone } from './SoftphoneContext';

const tomorrowAt11 = () => { const d = new Date(Date.now() + 86400000); d.setHours(11, 0, 0, 0); return toLocalInput(d); };

/**
 * Rule 8: opens by itself when a call ends, cannot be closed, and comes back after a
 * reload until the employee files what happened. The server refuses new calls meanwhile.
 */
export default function DispositionGate() {
  const { pending } = useSoftphone();
  if (!pending.length) return null;
  return <DispositionModal key={pending[0].id} call={pending[0]} position={1} total={pending.length} />;
}

function DispositionModal({ call, total }) {
  const sp = useSoftphone();
  const toast = useToast();
  const answered = Boolean(call.answeredAt);
  const options = useMemo(() => sp.dispositions.filter(d => d.connected === answered), [sp.dispositions, answered]);
  const [value, setValue] = useState(call.suggestedDisposition && !answered ? call.suggestedDisposition : '');
  const [notes, setNotes] = useState('');
  const [schedule, setSchedule] = useState(false);
  const [when, setWhen] = useState(tomorrowAt11);
  const [purpose, setPurpose] = useState('');
  const [leadName, setLeadName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const def = sp.dispositions.find(d => d.value === value);
  const needsFollowUp = Boolean(def?.requiresFollowUp);
  const canFollowUp = needsFollowUp || Boolean(def?.suggestFollowUp);
  useEffect(() => { setSchedule(needsFollowUp); }, [needsFollowUp]);

  const submit = async e => {
    e.preventDefault();
    if (!value) { setError('Choose what happened on the call.'); return; }
    setBusy(true); setError('');
    try {
      const body = { disposition: value };
      if (notes.trim()) body.notes = notes.trim();
      if (!call.leadId && leadName.trim()) body.leadName = leadName.trim();
      if (canFollowUp && schedule) { body.followUpAt = new Date(when).toISOString(); if (purpose.trim()) body.followUpPurpose = purpose.trim(); }
      const r = await sp.submitDisposition(call.id, body);
      toast(r.followUpId ? 'Saved to the CRM, with a follow-up' : 'Saved to the CRM');
    } catch (err) { setError(errorMessage(err)); setBusy(false); }
  };

  const facts = [
    call.direction === 'inbound' ? 'Incoming' : 'Outgoing',
    answered ? `talked ${duration(call.durationSec)}` : CALL_STATUS_LABEL[call.status]?.toLowerCase(),
    phone(call.customerPhone),
  ].filter(Boolean).join(', ');

  return (
    <Modal dismissible={false} wide
      title={`What happened on the call with ${call.leadName || 'this caller'}?`}
      description={`${facts}. Required before your next call${total > 1 ? ` (${total} calls waiting)` : ''}.`}>
      <form className="mc-stack" onSubmit={submit}>
        <ErrorNote error={error} />
        {!call.leadId && (
          <Field label="Customer name" hint="This number isn't in the CRM yet. Saving creates a lead for it.">
            <input className="mc-input" maxLength={80} value={leadName} onChange={e => setLeadName(e.target.value)} placeholder="e.g. Ravi Kumar" />
          </Field>
        )}
        <div className="mc-choice mc-choice-grid" role="radiogroup" aria-label="Call outcome">
          {options.map(d => (
            <label key={d.value} className={value === d.value ? 'is-on' : ''}>
              <input type="radio" name="disposition" checked={value === d.value} onChange={() => setValue(d.value)} />
              <span><strong>{d.label}</strong><small>{hint(d)}</small></span>
            </label>
          ))}
        </div>
        <Field label="Notes (optional)">
          <textarea className="mc-textarea" style={{ minHeight: 70 }} maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} placeholder="What did the customer say? What was promised?" />
        </Field>
        {canFollowUp && (
          <div className="mc-stack" style={{ gap: 10 }}>
            {!needsFollowUp && <label className="mc-check"><input type="checkbox" checked={schedule} onChange={e => setSchedule(e.target.checked)} />Schedule a follow-up call</label>}
            {schedule && (
              <div className="mc-grid-2">
                <Field label={needsFollowUp ? 'Call back on' : 'Follow up on'}><input className="mc-input" type="datetime-local" required min={toLocalInput(new Date())} value={when} onChange={e => setWhen(e.target.value)} /></Field>
                <Field label="Purpose (optional)"><input className="mc-input" maxLength={200} value={purpose} onChange={e => setPurpose(e.target.value)} placeholder="e.g. Share the quotation" /></Field>
              </div>
            )}
          </div>
        )}
        <div className="mc-row" style={{ justifyContent: 'flex-end' }}>
          <Button type="submit" variant="primary" loading={busy} disabled={!value}>Save to CRM</Button>
        </div>
      </form>
    </Modal>
  );
}

function hint(d) {
  if (d.value === 'converted') return 'Marks the lead converted';
  if (d.value === 'dnd_requested') return 'Never call this number again';
  if (d.value === 'callback_requested') return 'Needs a call-back time';
  if (['not_interested', 'wrong_number'].includes(d.value)) return 'Closes the lead as lost';
  if (d.value === 'interested') return 'Moves the lead to interested';
  if (d.value === 'information_shared') return 'Lead stays in contact';
  return 'Try again later';
}
