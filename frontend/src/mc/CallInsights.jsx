// AI summary and QA feedback for one call. The transcript and evidence quotes arrive only for administrators
// (the server decides). Administrators can confirm the AI's checks or change them; the score is recomputed
// by the server's rubric and every review is kept in the call's score history.
import { useState } from 'react';
import { Check, History, Minus, PencilLine, RotateCcw, Sparkles, X } from 'lucide-react';
import { calls, errorMessage } from './api';
import { dateTime } from './format';
import { Button, ErrorNote, Field, Loading, useLoad, useToast } from './ui';

const MOOD = { positive: 'Positive', neutral: 'Neutral', negative: 'Negative' };
const RESULT = { pass: 'Done', fail: 'Missed', na: 'Did not apply' };
const band = score => (score >= 80 ? 'good' : score >= 60 ? 'fair' : 'low');
const ResultIcon = ({ result }) => (result === 'pass' ? <Check size={14} aria-label="Done" /> : result === 'fail' ? <X size={14} aria-label="Missed" /> : <Minus size={14} aria-label="Did not apply" />);

/** Compact score for tables: a number when scored, otherwise where the analysis stands. */
export function QaChip({ qa }) {
  if (!qa) return null;
  if (qa.status === 'done' && qa.score != null) {
    const reviewed = qa.reviewStatus === 'overridden' || qa.review?.status === 'overridden';
    return <span className={`mc-qa mc-qa-${band(qa.score)}`} title={reviewed ? 'Quality score out of 100, changed by a supervisor' : 'AI quality score out of 100'}>{qa.score}{reviewed ? '*' : ''}</span>;
  }
  const label = { pending: 'Queued', processing: 'Analysing…', skipped: 'Not scored', failed: 'Not scored' }[qa.status] || qa.status;
  return <span className="mc-qa mc-qa-none">{label}</span>;
}

export default function CallInsights({ callId, canRerun, qaStatus }) {
  const { data, error, loading, reload, setData } = useLoad(() => calls.insights(callId), [callId, qaStatus]);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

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
  const done = qa?.status === 'done';
  const review = qa?.review;

  return (
    <div className="mc-insights">
      <div className="mc-insights-head">
        <Sparkles size={15} aria-hidden="true" />
        <b>{data.agent === 'aria' ? 'ARIA call review' : 'AI review'}</b>
        {done && <QaChip qa={qa} />}
        {data.sentiment && <span className="mc-muted">Customer mood: {MOOD[data.sentiment] || data.sentiment}</span>}
        {canRerun && !waiting && !editing && (
          <span className="mc-row" style={{ marginLeft: 'auto', gap: 6 }}>
            {done && <Button size="sm" onClick={() => setEditing(true)}><PencilLine size={13} />Review score</Button>}
            <Button size="sm" onClick={rerun} loading={busy}><RotateCcw size={13} />Run again</Button>
          </span>
        )}
      </div>

      {waiting && <p className="mc-muted">{qa.source === 'transcript' ? 'ARIA\'s conversation is being reviewed.' : 'The recording is being transcribed and reviewed. This usually takes under a minute.'}</p>}
      {qa && ['skipped', 'failed'].includes(qa.status) && <p className="mc-muted"><b>Not scored.</b> {qa.coaching}</p>}
      {data.summary && <p className="mc-insights-summary">{data.summary}</p>}

      {done && review && review.status !== 'unreviewed' && (
        <p className="mc-qa-review-note">
          {review.status === 'overridden'
            ? <>Score changed by {review.by || 'a supervisor'}{review.at ? ` on ${dateTime(review.at)}` : ''}. The AI gave {qa.aiScore ?? '—'}.</>
            : <>Checked and confirmed by {review.by || 'a supervisor'}{review.at ? ` on ${dateTime(review.at)}` : ''}.</>}
        </p>
      )}

      {done && (editing
        ? <QaReviewForm callId={callId} qa={qa} onCancel={() => setEditing(false)}
            onSaved={next => { setData(next); setEditing(false); }} />
        : (
          <>
            <ul className="mc-qa-checks" aria-label="Quality checks">
              {qa.checks.map(c => (
                <li key={c.key} className={`is-${c.result}`}>
                  <ResultIcon result={c.result} />
                  <span>
                    <b>{c.label}</b>
                    {c.note && <small>{c.note}</small>}
                    {c.evidence && <q className={c.evidenceVerified ? '' : 'is-unverified'} title={c.evidenceVerified ? 'Found in the transcript' : 'This quote was not found in the transcript'}>{c.evidence}</q>}
                    <small className="mc-qa-meta">
                      {c.confidence != null && <>Model's estimate: {Math.round(c.confidence * 100)}% sure</>}
                      {c.aiResult && c.aiResult !== c.result && <>{c.confidence != null ? '. ' : ''}AI said: {RESULT[c.aiResult]}</>}
                    </small>
                  </span>
                </li>
              ))}
            </ul>
            {qa.coaching && <p className="mc-insights-coach"><b>Coaching: </b>{qa.coaching}</p>}
            <p className="mc-qa-foot">
              {qa.model ? `Scored by ${qa.model}${qa.scoredAt ? ` on ${dateTime(qa.scoredAt)}` : ''}. ` : ''}
              Confidence figures are the model's own estimates, not measured accuracy. The score is worked out from fixed weights, and a compliance miss caps it at 40.
              {canRerun && <> <button type="button" className="mc-linklike" onClick={() => setShowHistory(v => !v)}><History size={12} aria-hidden="true" /> {showHistory ? 'Hide score history' : 'Score history'}</button></>}
            </p>
            {showHistory && <QaHistory callId={callId} />}
          </>
        ))}

      {'transcript' in data && data.transcript && (
        <details className="mc-transcript">
          <summary>{qa?.source === 'transcript' ? 'ARIA conversation (administrators only)' : 'Transcript (administrators only)'}</summary>
          <p>{data.transcript}</p>
        </details>
      )}
      {!data.aiEnabled && canRerun && <p className="mc-muted" style={{ fontSize: 12.5 }}>AI is switched off on this server. Add an LLM key in the backend settings to turn on summaries and scoring.</p>}
    </div>
  );
}

/** Supervisor review: set each check, give a reason for any change, save. The server recomputes the score. */
function QaReviewForm({ callId, qa, onCancel, onSaved }) {
  const toast = useToast();
  const [results, setResults] = useState(() => Object.fromEntries(qa.checks.map(c => [c.key, c.result])));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const changed = qa.checks.filter(c => results[c.key] !== c.result).map(c => c.key);

  const save = async e => {
    e.preventDefault();
    if (changed.length && reason.trim().length < 5) { setError('Say why you are changing the score.'); return; }
    setBusy(true); setError('');
    try {
      const r = await calls.reviewQa(callId, { checks: Object.fromEntries(changed.map(k => [k, results[k]])), reason: reason.trim() || undefined });
      toast(r.kind === 'overridden' ? `Score changed from ${r.oldScore} to ${r.score}` : 'Score confirmed');
      onSaved(r.insights);
    } catch (err) { setError(errorMessage(err)); setBusy(false); }
  };

  return (
    <form className="mc-qa-review" onSubmit={save}>
      <ErrorNote error={error} />
      <ul aria-label="Set each check">
        {qa.checks.map(c => (
          <li key={c.key} className={results[c.key] !== c.result ? 'is-changed' : ''}>
            <span><b>{c.label}</b>{c.note && <small>AI: {RESULT[c.result]}. {c.note}</small>}</span>
            <div className="mc-seg" role="group" aria-label={c.label}>
              {Object.entries(RESULT).map(([v, l]) => (
                <button key={v} type="button" className={results[c.key] === v ? 'is-active' : ''} aria-pressed={results[c.key] === v}
                  onClick={() => setResults(r => ({ ...r, [c.key]: v }))}>{l}</button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {changed.length > 0 && (
        <Field label="Why are you changing it?" hint="Kept in the score history and the audit log.">
          <textarea className="mc-textarea" style={{ minHeight: 60 }} maxLength={500} value={reason} onChange={e => setReason(e.target.value)}
            placeholder="e.g. The price question was answered at 2:10" />
        </Field>
      )}
      <div className="mc-row" style={{ justifyContent: 'flex-end' }}>
        <Button type="button" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" loading={busy}>{changed.length ? `Save ${changed.length} change${changed.length > 1 ? 's' : ''}` : 'Confirm score'}</Button>
      </div>
    </form>
  );
}

function QaHistory({ callId }) {
  const { data, error, loading, reload } = useLoad(() => calls.qaHistory(callId), [callId]);
  if (loading && !data) return <Loading label="Loading history…" />;
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!data?.history.length) return <p className="mc-muted" style={{ fontSize: 12.5 }}>No one has reviewed this score yet.</p>;
  return (
    <ol className="mc-qa-history">
      {data.history.map(h => (
        <li key={h.id}>
          <b>{h.kind === 'overridden' ? `${h.oldScore ?? '—'} → ${h.newScore ?? '—'}` : `Confirmed at ${h.newScore ?? '—'}`}</b>
          <span className="mc-muted"> {h.by || 'Unknown'}, {dateTime(h.at)}</span>
          {h.changes.length > 0 && <small>{h.changes.map(c => `${c.label}: ${RESULT[c.from]} to ${RESULT[c.to]}`).join('. ')}.</small>}
          {h.reason && <small>“{h.reason}”</small>}
        </li>
      ))}
    </ol>
  );
}
