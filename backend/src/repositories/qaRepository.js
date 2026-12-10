// Phase 6: QA review by supervisors and quality reporting for people and ARIA.
//
// The AI marks each of the seven checks; a Super Admin or Branch Admin (own branch) can confirm the result or
// change any check. The score is always recomputed by the same code (fixed weights, compliance cap at 40),
// never typed in. Every review is kept in qa_score_changes and the audit log; the AI's own score stays in qa_ai_score.
import { getDb, newId, nowIso, tx } from '../db/index.js';
import { scopeWhere } from '../auth/scope.js';
import { QA_CHECKS, scoreChecks } from '../ai/callIntelligence.js';
import { httpError } from '../utils/httpError.js';

const CALL_COLS = { branch: 'c.branch_id', team: 'c.team_id', owner: 'c.employee_id' };
const RESULTS = ['pass', 'fail', 'na'];
const LOW_SCORE = 50;
const parse = s => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

/** Confirm or change the AI's QA checks for one call. `checks` = { key: 'pass' | 'fail' | 'na' } (only the ones to set). */
export async function reviewQa(user, callId, { checks = {}, reason = '' } = {}) {
  const db = getDb();
  return (await tx(async () => {
    const row = (await db.prepare('SELECT * FROM call_recordings WHERE call_id = ?').get(callId));
    if (!row || row.qa_status !== 'done') throw httpError(409, 'This call has no QA score to review yet');
    const old = parse(row.qa_flags) || [];
    for (const [k, v] of Object.entries(checks)) {
      if (!QA_CHECKS.some(c => c.key === k)) throw httpError(400, `Unknown QA check "${k}"`);
      if (!RESULTS.includes(v)) throw httpError(400, 'Each check is pass, fail or na');
    }
    const next = old.map(c => (checks[c.key] && checks[c.key] !== c.result
      ? { ...c, result: checks[c.key], aiResult: c.aiResult ?? c.result, changedBy: user.name || null }
      : c));
    const changed = next.some((c, i) => c.result !== old[i].result);
    const why = String(reason || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    if (changed && why.length < 5) throw httpError(400, 'Say why you are changing the score (at least a few words)');
    const score = scoreChecks(next);
    const kind = changed ? 'overridden' : 'confirmed';
    const status = changed || row.qa_review_status === 'overridden' ? 'overridden' : 'confirmed';
    const now = nowIso();
    (await db.prepare(`UPDATE call_recordings SET qa_flags = ?, qa_score = ?, qa_ai_score = COALESCE(qa_ai_score, ?), qa_review_status = ?,
      qa_reviewed_by = ?, qa_reviewed_at = ? WHERE call_id = ?`).run(JSON.stringify(next), score, row.qa_score, status, user.id, now, callId));
    (await db.prepare(`INSERT INTO qa_score_changes (id, call_id, changed_by, kind, old_score, new_score, old_checks, new_checks, reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(newId(), callId, user.id, kind, row.qa_score, score,
      JSON.stringify(old.map(c => ({ key: c.key, result: c.result }))), JSON.stringify(next.map(c => ({ key: c.key, result: c.result }))), why || null, now));
    return { kind, oldScore: row.qa_score, score, reviewStatus: status, changedChecks: next.filter((c, i) => c.result !== old[i].result).map(c => c.key) };
  }));
}

/** Every confirm / override for a call, newest first. */
export async function qaHistory(callId) {
  return (await getDb().prepare(`SELECT q.*, u.name AS by_name FROM qa_score_changes q LEFT JOIN users u ON u.id = q.changed_by
    WHERE q.call_id = ? ORDER BY q.created_at DESC`).all(callId)).map(r => {
    const before = parse(r.old_checks) || []; const after = parse(r.new_checks) || [];
    return {
      id: r.id, kind: r.kind, by: r.by_name, at: r.created_at, oldScore: r.old_score, newScore: r.new_score, reason: r.reason,
      changes: after.filter(a => before.find(b => b.key === a.key)?.result !== a.result)
        .map(a => ({ key: a.key, label: QA_CHECKS.find(c => c.key === a.key)?.label, from: before.find(b => b.key === a.key)?.result, to: a.result })),
    };
  });
}

/**
 * Quality report for answered calls in a date range, for people ('human') or ARIA ('aria'), in the viewer's scope.
 * Calls without a score are counted as "not scored", never as zero.
 */
export async function qaReport(scope, { from, to, agent = 'human' }) {
  const w = scopeWhere(scope, CALL_COLS);
  const aria = agent === 'aria';
  const rows = (await getDb().prepare(`SELECT c.id, c.started_at, c.mode, c.employee_id, c.lead_id, c.disposition, c.ai_campaign_id, c.ai_intent,
      u.name AS employee_name, l.name AS lead_name, b.name AS branch_name,
      r.qa_status, r.qa_score, r.qa_flags, r.qa_review_status, cp.status AS cp_status, cp.decision AS cp_decision
    FROM calls c LEFT JOIN call_recordings r ON r.call_id = c.id LEFT JOIN call_copilot cp ON cp.call_id = c.id
      LEFT JOIN users u ON u.id = c.employee_id LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN branches b ON b.id = c.branch_id
    WHERE ${w.sql} AND c.answered_at IS NOT NULL AND c.started_at >= ? AND c.started_at < ? AND ${aria ? "c.mode IN ('ai_campaign','ai_overflow')" : "c.mode = 'human'"}
    ORDER BY c.started_at DESC LIMIT 5000`).all(...w.params, from, to));

  const summary = { answered: rows.length, scored: 0, pending: 0, notScored: 0, avgScore: null, complianceFails: 0, reviewed: 0, overridden: 0 };
  const byCheck = Object.fromEntries(QA_CHECKS.map(c => [c.key, { key: c.key, label: c.label, weight: c.weight, pass: 0, fail: 0, na: 0 }]));
  const groups = new Map();
  const copilot = { suggested: 0, decided: 0, accepted: 0, changed: 0 };
  const flagged = [];
  let total = 0;

  for (const r of rows) {
    const gKey = aria ? r.mode : r.employee_id || 'unknown';
    const gName = aria ? (r.mode === 'ai_overflow' ? 'Missed-call overflow' : 'Outbound campaigns') : r.employee_name || 'Unknown';
    const g = groups.get(gKey) || { id: gKey, name: gName, answered: 0, scored: 0, total: 0, complianceFails: 0 };
    g.answered++;
    const checks = r.qa_status === 'done' ? parse(r.qa_flags) || [] : [];
    const compliance = checks.find(c => c.key === 'compliance')?.result === 'fail';
    if (r.qa_status === 'done' && r.qa_score != null) {
      summary.scored++; total += r.qa_score; g.scored++; g.total += r.qa_score;
      for (const c of checks) if (byCheck[c.key] && RESULTS.includes(c.result)) byCheck[c.key][c.result]++;
      if (compliance) { summary.complianceFails++; g.complianceFails++; }
      if (r.qa_review_status === 'confirmed' || r.qa_review_status === 'overridden') summary.reviewed++;
      if (r.qa_review_status === 'overridden') summary.overridden++;
    } else if (['pending', 'processing'].includes(r.qa_status)) summary.pending++;
    else summary.notScored++;
    groups.set(gKey, g);

    if (!aria && r.cp_status === 'ready') {
      copilot.suggested++;
      const d = parse(r.cp_decision);
      if (d) { copilot.decided++; if (d.disposition === 'accepted') copilot.accepted++; else copilot.changed++; }
    }

    const reasons = [];
    const unreviewed = (r.qa_review_status || 'unreviewed') === 'unreviewed';
    if (r.qa_status === 'done' && unreviewed && compliance) reasons.push('Compliance check failed');
    if (r.qa_status === 'done' && unreviewed && r.qa_score != null && r.qa_score < LOW_SCORE && !compliance) reasons.push(`Low score (${r.qa_score})`);
    if (aria && !r.disposition) reasons.push('ARIA could not tell the outcome');
    if (aria && r.disposition === 'dnd_requested') reasons.push('Customer asked not to be called (check it was honoured)');
    if (reasons.length && flagged.length < 25) {
      flagged.push({ callId: r.id, at: r.started_at, who: aria ? 'ARIA' : r.employee_name, leadId: r.lead_id || null, leadName: r.lead_name || null, branchName: r.branch_name || null,
        score: r.qa_status === 'done' ? r.qa_score : null, reviewStatus: r.qa_review_status || null, reasons });
    }
  }
  summary.avgScore = summary.scored ? Math.round(total / summary.scored) : null;
  const rate = (a, b) => (b ? Math.round((a / b) * 100) : null);
  return {
    agent: aria ? 'aria' : 'human', from, to, summary,
    checks: Object.values(byCheck).map(c => ({ ...c, passRate: rate(c.pass, c.pass + c.fail) })),
    groups: [...groups.values()].map(g => ({ id: g.id, name: g.name, answered: g.answered, scored: g.scored, avgScore: g.scored ? Math.round(g.total / g.scored) : null, complianceFails: g.complianceFails }))
      .sort((a, b) => (a.avgScore ?? 101) - (b.avgScore ?? 101)),
    copilot: aria ? null : { ...copilot, acceptanceRate: rate(copilot.accepted, copilot.decided) },
    flagged,
  };
}
