// Phase 7: explainable priority suggestions. Every reason is shown with its points; nothing changes until
// someone accepts the suggestion or keeps their own priority with a reason (both are logged).
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Lightbulb } from 'lucide-react';
import { crm, errorMessage } from './api';
import { Button, Empty, ErrorNote, Field, Loading, Modal, Panel, PriorityBadge, useLoad, useToast } from './ui';

const URGENCY = { now: 'Call now', today: 'Call today', this_week: 'This week', no_rush: 'No rush', none: 'No calls' };
const PRIORITY = { hot: 'Hot', warm: 'Warm', cold: 'Cold' };
const CONFIDENCE = { high: 'Plenty of history', medium: 'Some history', low: 'Little history' };
const pts = p => (p > 0 ? `+${p}` : String(p));

/** The suggestion card on a lead's page. */
export function LeadSuggestion({ lead, onChanged }) {
  const toast = useToast();
  const { data: rec, error, loading, reload } = useLoad(() => crm.recommendation(lead.id), [lead.id, lead.priority, lead.status, lead.lastCallAt, lead.nextFollowUpAt]);
  const [keeping, setKeeping] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const decide = async body => {
    setBusy(true);
    try {
      const r = await crm.decidePriority(lead.id, body);
      toast(r.decision === 'accept' ? `Priority set to ${PRIORITY[r.priority]}` : `Kept ${PRIORITY[r.priority]}. Your reason is saved.`);
      setKeeping(false); setReason('');
      onChanged?.(); reload();
    } catch (e) { toast(errorMessage(e), 'error'); } finally { setBusy(false); }
  };

  if (!rec && loading) return <Panel title="Suggested next step"><Loading /></Panel>;
  if (error) return <Panel title="Suggested next step"><ErrorNote error={error} onRetry={reload} /></Panel>;
  if (!rec) return null;
  const differs = !rec.closed && rec.priority !== lead.priority;

  return (
    <Panel title="Suggested next step" description="Worked out from fixed rules on this lead's history. Every reason is listed.">
      <div className="mc-suggest">
        {!rec.closed && (
          <div className="mc-suggest-head">
            <span>Suggested priority</span><PriorityBadge priority={rec.priority} />
            <span className={`mc-urgency is-${rec.urgency}`}>{URGENCY[rec.urgency]}</span>
            <span className="mc-muted" title="Points from the rules below, starting at 30. Not a probability of buying.">{rec.score} points</span>
          </div>
        )}
        <p className="mc-suggest-action"><Lightbulb size={15} aria-hidden="true" />{rec.nextAction}</p>
        {!rec.closed && (
          <ul className="mc-suggest-reasons" aria-label="Why">
            {rec.reasons.map(r => <li key={r.text}><b className={r.points >= 0 ? 'is-up' : 'is-down'}>{pts(r.points)}</b>{r.text}</li>)}
            {rec.reasons.length === 0 && <li><b>0</b>Nothing stands out yet: starting points only</li>}
          </ul>
        )}
        <p className="mc-suggest-foot">{CONFIDENCE[rec.confidence]}. {rec.limitations}</p>
        {differs && !keeping && (
          <div className="mc-row">
            <Button size="sm" variant="primary" loading={busy} onClick={() => decide({ decision: 'accept' })}>Set to {PRIORITY[rec.priority]}</Button>
            <Button size="sm" onClick={() => setKeeping(true)}>Keep {PRIORITY[lead.priority]}</Button>
          </div>
        )}
        {differs && keeping && (
          <form className="mc-stack" style={{ gap: 8 }} onSubmit={e => { e.preventDefault(); decide({ decision: 'override', priority: lead.priority, reason }); }}>
            <Field label={`Why keep ${PRIORITY[lead.priority]}?`} hint="Saved with the lead and used to check how good the suggestions are.">
              <input className="mc-input" required minLength={5} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Budget is only approved next quarter" />
            </Field>
            <div className="mc-row">
              <Button size="sm" type="submit" variant="primary" loading={busy}>Keep {PRIORITY[lead.priority]}</Button>
              <Button size="sm" type="button" onClick={() => setKeeping(false)}>Back</Button>
            </div>
          </form>
        )}
        {!rec.closed && !differs && <p className="mc-muted" style={{ margin: 0, fontSize: 12.5 }}>The current priority matches the suggestion.</p>}
      </div>
    </Panel>
  );
}

/** Leads page: open leads whose suggested priority differs from the one set. */
export function PrioritySuggestionsModal({ onClose, onChanged }) {
  const toast = useToast();
  const { data, error, loading, reload } = useLoad(() => crm.recommendations(), []);
  const [busyId, setBusyId] = useState(null);
  const accept = async s => {
    setBusyId(s.leadId);
    try { await crm.decidePriority(s.leadId, { decision: 'accept' }); toast(`${s.leadName}: priority set to ${PRIORITY[s.priority]}`); onChanged?.(); reload(); }
    catch (e) { toast(errorMessage(e), 'error'); } finally { setBusyId(null); }
  };
  return (
    <Modal wide title="Priority suggestions" onClose={onClose}
      description="Open leads where the rules suggest a different priority. Open a lead to see every reason, or to keep its priority with a reason.">
      <ErrorNote error={error} onRetry={reload} />
      {!data && loading ? <Loading /> : data && (data.suggestions.length === 0
        ? <Empty title="Nothing to change">All {data.checked} open leads you can see match their suggested priority.</Empty>
        : (
          <>
            <p className="mc-muted" style={{ margin: '0 0 10px', fontSize: 13 }}>{data.total} of {data.checked} open leads{data.total > data.suggestions.length ? `, showing the top ${data.suggestions.length}` : ''}. {data.now ? `${data.now} need a call now.` : ''}</p>
            <ul className="mc-suggest-list">
              {data.suggestions.map(s => (
                <li key={s.leadId}>
                  <div>
                    <Link to={`/leads/${s.leadId}`} onClick={onClose}><b>{s.leadName}</b></Link>{s.company && <span className="mc-muted"> {s.company}</span>}
                    <div className="mc-row" style={{ gap: 6, marginTop: 3 }}><PriorityBadge priority={s.current} /><span aria-hidden="true">→</span><PriorityBadge priority={s.priority} /><span className={`mc-urgency is-${s.urgency}`}>{URGENCY[s.urgency]}</span></div>
                    <small>{s.reasons.filter(r => r.points).slice(0, 3).map(r => `${r.text} (${pts(r.points)})`).join('. ')}</small>
                  </div>
                  <Button size="sm" loading={busyId === s.leadId} onClick={() => accept(s)}>Set to {PRIORITY[s.priority]}</Button>
                </li>
              ))}
            </ul>
          </>
        ))}
    </Modal>
  );
}
