// Phase 6: call quality for people and for ARIA. Scores, check pass rates, who needs coaching, and calls
// flagged for a supervisor. Scores only: transcripts and evidence quotes stay on the call, for administrators.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { quality } from '../api';
import { dateTime, num } from '../format';
import { QaChip } from '../CallInsights';
import { Empty, ErrorNote, Loading, PageHeader, Panel, useLoad } from '../ui';

const PERIODS = [['7', '7 days'], ['30', '30 days'], ['90', '90 days']];
const DAY = 86400000;

export default function Quality() {
  const { user } = useAuth();
  const canSeeAria = user.role !== 'employee';
  const [agent, setAgent] = useState('human');
  const [days, setDays] = useState('30');
  const { data, error, loading, reload } = useLoad(() => {
    const to = new Date(); const from = new Date(to.getTime() - Number(days) * DAY);
    return quality.report({ agent, from: from.toISOString(), to: to.toISOString() });
  }, [agent, days]);
  const s = data?.summary;
  const aria = agent === 'aria';

  return (
    <>
      <PageHeader title={user.role === 'employee' ? 'My call quality' : 'Call quality'}
        description={aria
          ? 'How ARIA handles customers, scored on the same seven checks as people. Check flagged calls and tune ARIA from them.'
          : user.role === 'employee'
            ? 'Your answered calls, scored on seven checks. Open a call in My calls to see the feedback for it.'
            : 'Answered calls scored on seven checks. Supervisors can confirm or correct any score from the call.'} />

      <div className="mc-toolbar" style={{ marginBottom: 16 }}>
        {canSeeAria && (
          <div className="mc-seg" role="group" aria-label="Who took the calls">
            {[['human', 'People'], ['aria', 'ARIA']].map(([k, l]) => <button key={k} type="button" className={agent === k ? 'is-active' : ''} aria-pressed={agent === k} onClick={() => setAgent(k)}>{l}</button>)}
          </div>
        )}
        <div className="mc-seg" role="group" aria-label="Period">
          {PERIODS.map(([k, l]) => <button key={k} type="button" className={days === k ? 'is-active' : ''} aria-pressed={days === k} onClick={() => setDays(k)}>{l}</button>)}
        </div>
      </div>

      <ErrorNote error={error} onRetry={reload} />
      {!data && loading ? <Loading /> : data && (
        <div className="mc-stack" style={{ opacity: loading ? 0.6 : 1 }}>
          <div className="mc-band" aria-label="Summary">
            <div><small>Average score</small><b>{s.avgScore ?? '—'}</b></div>
            <div><small>Scored calls</small><b>{num(s.scored)} <span className="mc-muted" style={{ fontSize: 13, fontWeight: 400 }}>of {num(s.answered)} answered</span></b></div>
            <div><small>Not scored</small><b>{num(s.notScored + s.pending)}</b></div>
            <div><small>Compliance misses</small><b className={s.complianceFails ? 'mc-text-danger' : ''}>{num(s.complianceFails)}</b></div>
            <div><small>Reviewed by a supervisor</small><b>{num(s.reviewed)}{s.overridden ? <span className="mc-muted" style={{ fontSize: 13, fontWeight: 400 }}> ({s.overridden} changed)</span> : ''}</b></div>
            {data.copilot && (
              <div><small>AI suggestions kept</small><b>{data.copilot.acceptanceRate == null ? '—' : `${data.copilot.acceptanceRate}%`}</b>
                <span className="mc-muted" style={{ fontSize: 12 }}>{data.copilot.decided ? `${data.copilot.accepted} of ${data.copilot.decided} outcomes` : 'None used yet'}</span></div>
            )}
          </div>

          {s.answered === 0 ? (
            <Empty title="No answered calls in this period">{aria ? 'ARIA calls appear here once customers answer them.' : 'Try a longer period, or come back after a few calls.'}</Empty>
          ) : (
            <div className="mc-grid-2 mc-quality-grid">
              <Panel title="Checks" description="How often each check was met, out of the calls where it applied.">
                {s.scored === 0 ? <p className="mc-muted">No scored calls yet. {s.pending ? `${s.pending} waiting for review.` : 'AI scoring may be switched off.'}</p> : (
                  <ul className="mc-checkbars">
                    {data.checks.map(c => (
                      <li key={c.key} title={`Done ${c.pass}, missed ${c.fail}, did not apply ${c.na}`}>
                        <span>{c.label}<small>{c.weight} points</small></span>
                        <span className="mc-checkbar" aria-hidden="true"><i style={{ width: `${c.passRate ?? 0}%` }} className={c.key === 'compliance' && c.fail ? 'is-warn' : ''} /></span>
                        <b>{c.passRate == null ? '—' : `${c.passRate}%`}</b>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

              <Panel title={aria ? 'By kind of call' : 'By person'} description={aria ? 'Outbound campaigns and missed calls ARIA picked up.' : 'Lowest average first, so coaching goes where it helps most.'} flush>
                <div className="mc-table-wrap">
                  <table className="mc-table">
                    <thead><tr><th>{aria ? 'Calls' : 'Person'}</th><th className="num">Answered</th><th className="num">Scored</th><th className="num">Average</th><th className="num">Compliance misses</th></tr></thead>
                    <tbody>
                      {data.groups.map(g => (
                        <tr key={g.id}>
                          <td>{g.name}</td>
                          <td className="num">{num(g.answered)}</td>
                          <td className="num">{num(g.scored)}</td>
                          <td className="num">{g.avgScore == null ? <span className="mc-muted mc-nowrap">Not scored</span> : <QaChip qa={{ status: 'done', score: g.avgScore }} />}</td>
                          <td className="num">{g.complianceFails || <span className="mc-muted">0</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </div>
          )}

          {s.answered > 0 && (
            <Panel title="Needs a look" description={aria ? 'ARIA calls with an unclear outcome, a do-not-call request, a compliance miss or a low score.' : 'Unreviewed calls with a compliance miss or a score under 50.'} flush>
              {data.flagged.length === 0 ? <p className="mc-muted" style={{ padding: '14px 18px', margin: 0 }}>Nothing flagged in this period.</p> : (
                <div className="mc-table-wrap">
                  <table className="mc-table">
                    <thead><tr><th>When</th>{!aria && <th>Person</th>}<th>Customer</th><th>Why</th><th className="num">Score</th></tr></thead>
                    <tbody>
                      {data.flagged.map(f => (
                        <tr key={f.callId}>
                          <td className="mc-nowrap mc-muted">{dateTime(f.at)}</td>
                          {!aria && <td>{f.who}</td>}
                          <td>{f.leadId ? <Link to={`/leads/${f.leadId}`}>{f.leadName || 'Lead'}</Link> : f.leadName || <span className="mc-muted">Unknown caller</span>}{f.branchName && <span className="mc-muted"> ({f.branchName})</span>}</td>
                          <td>{f.reasons.join('. ')}</td>
                          <td className="num">{f.score == null ? <span className="mc-muted">—</span> : <QaChip qa={{ status: 'done', score: f.score }} />}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          )}
          <p className="mc-muted" style={{ fontSize: 12.5 }}>Calls the AI could not score are counted as not scored, never as zero. Scores come from fixed weights; a compliance miss caps a call at 40.</p>
        </div>
      )}
    </>
  );
}
