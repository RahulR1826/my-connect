import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { calls, errorMessage } from '../api';
import { CALL_STATUS_LABEL, dateTime, duration, phone, toLocalInput } from '../format';
import { Button, ErrorNote, Field, Modal, useToast } from '../ui';
import { useSoftphone } from './SoftphoneContext';

const LEAD_STATUS = { new: 'New', contacted: 'Contacted', interested: 'Interested', follow_up: 'Follow-up', converted: 'Converted', lost: 'Lost', dnd: 'Do not call' };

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
  const [copilot, setCopilot] = useState(null); // the AI suggestion, when one is ready
  const [copilotAction, setCopilotAction] = useState(null); // 'applied' | 'dismissed'

  const def = sp.dispositions.find(d => d.value === value);
  const needsFollowUp = Boolean(def?.requiresFollowUp);
  const canFollowUp = needsFollowUp || Boolean(def?.suggestFollowUp);
  const keepSchedule = useRef(false);
  useEffect(() => {
    if (keepSchedule.current) { keepSchedule.current = false; return; }
    setSchedule(needsFollowUp);
  }, [needsFollowUp]);

  /** Fills the form from the suggestion. Nothing is saved: the employee still checks it and presses Save. */
  const applySuggestion = s => {
    const next = sp.dispositions.find(d => d.value === s.disposition);
    if (Boolean(next?.requiresFollowUp) !== needsFollowUp) keepSchedule.current = true;
    setValue(s.disposition);
    const parts = [s.intent && `Wants: ${s.intent}.`, s.objections?.length && `Raised: ${s.objections.join('; ')}.`, s.nextAction].filter(Boolean);
    if (parts.length) setNotes(parts.join(' ').slice(0, 2000));
    if (s.followUp) {
      setSchedule(true);
      if (s.followUp.at) setWhen(toLocalInput(new Date(s.followUp.at)));
      if (s.followUp.purpose) setPurpose(s.followUp.purpose);
    } else setSchedule(Boolean(next?.requiresFollowUp));
    setCopilotAction('applied');
  };

  const submit = async e => {
    e.preventDefault();
    if (!value) { setError('Choose what happened on the call.'); return; }
    setBusy(true); setError('');
    try {
      const body = { disposition: value };
      if (notes.trim()) body.notes = notes.trim();
      if (!call.leadId && leadName.trim()) body.leadName = leadName.trim();
      if (canFollowUp && schedule) { body.followUpAt = new Date(when).toISOString(); if (purpose.trim()) body.followUpPurpose = purpose.trim(); }
      if (copilot) body.copilotAction = copilotAction || 'ignored';
      const r = await sp.submitDisposition(call.id, body);
      toast(r.followUpId ? 'Saved to the CRM, with a follow-up' : 'Saved to the CRM', 'success');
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
        {answered && (
          <CopilotPanel callId={call.id} dispositions={sp.dispositions} action={copilotAction} onReady={setCopilot}
            onApply={applySuggestion} onDismiss={() => setCopilotAction('dismissed')} />
        )}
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

/**
 * Phase 6 wrap-up copilot. Shows the AI's reading of the call once the recording has been reviewed.
 * It is advice: it only fills the form when the employee asks, and the server saves only what they submit.
 * If the AI is off or fails, this says so in one line and the form works as before.
 */
function CopilotPanel({ callId, dispositions, action, onReady, onApply, onDismiss }) {
  const sp = useSoftphone();
  const [state, setState] = useState({ status: 'none' });
  const load = useCallback(() => calls.copilot(callId).then(d => { setState(d); if (d.status === 'ready') onReady(d.suggestion); }).catch(() => setState({ status: 'failed' })), [callId, onReady]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => sp.subscribe('call:analysed', e => { if (e?.callId === callId) load(); }), [sp, callId, load]);
  const waiting = state.status === 'none' || state.status === 'pending';
  useEffect(() => { // fallback if the live event is missed: check again every 8 s for up to 3 minutes
    if (!waiting) return undefined;
    const started = Date.now();
    const t = setInterval(() => { if (Date.now() - started > 180000) clearInterval(t); else load(); }, 8000);
    return () => clearInterval(t);
  }, [waiting, load]);

  if (state.status === 'none' && state.aiEnabled === false) return null;
  if (waiting) {
    return <p className="mc-copilot-note" role="status"><Loader2 size={14} className="mc-spin" aria-hidden="true" />The AI is reviewing the recording. You can fill in the form now. A suggestion appears here if it is ready first.</p>;
  }
  if (state.status !== 'ready' || !state.suggestion) {
    return <p className="mc-copilot-note" role="status">{state.status === 'unavailable' && !state.aiEnabled ? 'AI suggestions are off on this server.' : 'No AI suggestion for this call.'} Fill in the form as usual.</p>;
  }
  if (action === 'dismissed') return <p className="mc-copilot-note">Suggestion dismissed.</p>;

  const s = state.suggestion;
  const label = dispositions.find(d => d.value === s.disposition)?.label || s.disposition;
  const quotes = (s.evidence || []).filter(e => e.verified);
  return (
    <section className="mc-copilot" aria-label="AI suggestion">
      <header>
        <Sparkles size={15} aria-hidden="true" />
        <b>AI suggestion</b>
        {s.confidence != null && <span className="mc-muted" title="The model's own estimate of how sure it is. It is not a measured accuracy.">Model's estimate: {Math.round(s.confidence * 100)}% sure</span>}
      </header>
      <dl>
        <div><dt>Outcome</dt><dd><strong>{label}</strong>{s.leadStatusAfter && <span className="mc-muted">, lead becomes {LEAD_STATUS[s.leadStatusAfter] || s.leadStatusAfter}</span>}</dd></div>
        {s.intent && <div><dt>Customer wants</dt><dd>{s.intent}</dd></div>}
        {s.objections?.length > 0 && <div><dt>Raised</dt><dd>{s.objections.join('; ')}</dd></div>}
        {s.nextAction && <div><dt>Next step</dt><dd>{s.nextAction}</dd></div>}
        {s.followUp && <div><dt>Follow-up</dt><dd>{s.followUp.at ? dateTime(s.followUp.at) : 'Recommended, pick a time'}{s.followUp.purpose ? `: ${s.followUp.purpose}` : ''}</dd></div>}
      </dl>
      {quotes.length > 0 && (
        <ul className="mc-copilot-quotes" aria-label="What the customer said">
          {quotes.map(q => <li key={q.quote}>“{q.quote}”</li>)}
        </ul>
      )}
      <div className="mc-row">
        {action === 'applied'
          ? <span className="mc-muted">Form filled from the suggestion. Check it, change anything, then save.</span>
          : <><Button size="sm" variant="primary" type="button" onClick={() => onApply(s)}>Use suggestion</Button>
            <Button size="sm" type="button" onClick={onDismiss}>Dismiss</Button></>}
      </div>
    </section>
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
