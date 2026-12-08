// Phase 8: consent and Do Not Call for one lead. Anyone who can see the lead can record consent or stop calls.
import { useState } from 'react';
import { Ban, ShieldCheck } from 'lucide-react';
import { compliance } from './api';
import { dateTime } from './format';
import { Badge, Button, ErrorNote, Field, FormModal, Loading, Panel, useLoad, useToast } from './ui';
import { ConsentForm } from './pages/Compliance';

const STATE = { granted: ['completed', 'Given'], withdrawn: ['dnd', 'Withdrawn'] };

export function LeadCompliance({ lead, onChanged }) {
  const { data, error, loading, reload } = useLoad(() => compliance.consents({ leadId: lead.id }), [lead.id, lead.status]);
  const [modal, setModal] = useState(null);
  const [reason, setReason] = useState('');
  const toast = useToast();
  const block = async () => {
    const r = await compliance.suppress({ leadId: lead.id, reason: reason || undefined });
    toast(r.added ? 'Number added to Do Not Call' : 'This number was already on Do Not Call');
    setModal(null); setReason(''); reload(); onChanged?.();
  };
  const sup = data?.suppression;
  return (
    <Panel title="Consent and Do Not Call" actions={data && !sup && <Button size="sm" variant="ghost" onClick={() => setModal('block')}><Ban size={14} />Stop calls</Button>}>
      <ErrorNote error={error} onRetry={reload} />
      {!data && loading ? <Loading /> : data && (
        <div className="mc-stack" style={{ gap: 10 }}>
          {sup
            ? <p className="mc-note-warn" style={{ display: 'flex', gap: 8 }}><Ban size={15} aria-hidden="true" style={{ flex: 'none', marginTop: 1 }} />On Do Not Call: {sup.reason}. No one can call this number, by hand or by ARIA.</p>
            : <p className="mc-muted" style={{ margin: 0, fontSize: 13, display: 'flex', gap: 7 }}><ShieldCheck size={15} aria-hidden="true" style={{ flex: 'none', marginTop: 1 }} />Not on Do Not Call.</p>}
          <div className="mc-row" style={{ gap: 6 }}>
            {Object.entries(data.purposes).map(([k, l]) => {
              const s = STATE[data.state[k]];
              return <Badge key={k} kind={s?.[0]}>{l}: {s?.[1] || 'Not recorded'}</Badge>;
            })}
          </div>
          {data.history[0] && <small className="mc-muted">Last recorded {dateTime(data.history[0].capturedAt)} by {data.history[0].recordedBy} ({data.history[0].sourceLabel.toLowerCase()})</small>}
          <div><Button size="sm" onClick={() => setModal('consent')}>Record consent</Button></div>
        </div>
      )}
      {modal === 'consent' && <ConsentForm leadId={lead.id} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); onChanged?.(); }} />}
      {modal === 'block' && (
        <FormModal danger title={`Stop all calls to ${lead.name}?`} submitLabel="Add to Do Not Call" onClose={() => setModal(null)} onSubmit={block}
          description="The number goes on the Do Not Call list for every branch, for people and for ARIA. Only the Super Admin can take it off.">
          <Field label="Reason (optional)"><input className="mc-input" maxLength={300} value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Asked by e-mail not to be called" /></Field>
        </FormModal>
      )}
    </Panel>
  );
}
