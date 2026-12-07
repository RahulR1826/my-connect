// AI summary and QA feedback for one call. The transcript arrives only for administrators (the server decides).
import { useState } from 'react';
import { Check, Minus, RotateCcw, Sparkles, X } from 'lucide-react';
import { calls, errorMessage } from './api';
import { Button, ErrorNote, Loading, useLoad, useToast } from './ui';

const MOOD = { positive: 'Positive', neutral: 'Neutral', negative: 'Negative' };
const band = score => (score >= 80 ? 'good' : score >= 60 ? 'fair' : 'low');

/** Compact score for tables: a number when scored, otherwise where the analysis stands. */
export function QaChip({ qa }) {
  if (!qa) return null;
  if (qa.status === 'done' && qa.score != null) return <span className={`mc-qa mc-qa-${band(qa.score)}`} title="AI quality score out of 100">{qa.score}</span>;
  const label = { pending: 'Queued', processing: 'Analysing…', skipped: 'Not scored', failed: 'Failed' }[qa.status] || qa.status;
  return <span className="mc-qa mc-qa-none">{label}</span>;
}

export default function CallInsights({ callId, canRerun, qaStatus }) {
  const { data, error, loading, reload } = useLoad(() => calls.insights(callId), [callId, qaStatus]);
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const rerun = async () => {
    setBusy(true);
    try { await calls.reanalyse(callId); toast('Analysis queued. The result appears here when it is ready.'); reload(); }
    catch (e) { toast(errorMessage(e), 'error'); }
    finally { setBusy(false); }
  };

  if (!data && loading) return <Loading label="Loading AI feedback…" />;
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!data) return null;
  const qa = data.qa;
  const waiting = qa && ['pending', 'processing'].includes(qa.status);

  return (
    <div className="mc-insights">
      <div className="mc-insights-head">
        <Sparkles size={15} aria-hidden="true" />
        <b>AI review</b>
        {qa?.status === 'done' && <QaChip qa={qa} />}
        {data.sentiment && <span className="mc-muted">Customer mood: {MOOD[data.sentiment] || data.sentiment}</span>}
        {canRerun && !waiting && <Button size="sm" onClick={rerun} loading={busy} style={{ marginLeft: 'auto' }}><RotateCcw size={13} />Run again</Button>}
      </div>

      {waiting && <p className="mc-muted">The recording is being transcribed and reviewed. This usually takes under a minute.</p>}
      {qa && ['skipped', 'failed'].includes(qa.status) && <p className="mc-muted">{qa.coaching}</p>}
      {data.summary && <p className="mc-insights-summary">{data.summary}</p>}

      {qa?.status === 'done' && (
        <>
          <ul className="mc-qa-checks" aria-label="Quality checks">
            {qa.checks.map(c => (
              <li key={c.key} className={`is-${c.result}`}>
                {c.result === 'pass' ? <Check size={14} aria-label="Done" /> : c.result === 'fail' ? <X size={14} aria-label="Missed" /> : <Minus size={14} aria-label="Did not apply" />}
                <span><b>{c.label}</b>{c.note && <small>{c.note}</small>}</span>
              </li>
            ))}
          </ul>
          {qa.coaching && <p className="mc-insights-coach"><b>Coaching: </b>{qa.coaching}</p>}
        </>
      )}

      {'transcript' in data && data.transcript && (
        <details className="mc-transcript">
          <summary>Transcript (administrators only)</summary>
          <p>{data.transcript}</p>
        </details>
      )}
      {!data.aiEnabled && canRerun && <p className="mc-muted" style={{ fontSize: 12.5 }}>AI is switched off on this server. Add an LLM key in the backend settings to turn on summaries and scoring.</p>}
    </div>
  );
}
