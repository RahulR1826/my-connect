// Phase 8: suspicious-activity alerts, the ARIA compliance review queue and the sensitive-access log.
//
// Alerts are worked out when the page is opened, from data already stored (audit log and calls), against
// thresholds the Super Admin can change. They are rules, not anomaly detection. Acknowledging an alert hides
// it with a note; a new period (hour or day) raises it again if the activity continues.
import { getDb, nowIso } from '../db/index.js';
import { scopeWhere } from '../auth/scope.js';
import { CALL_COLS } from '../repositories/callRepository.js';
import { httpError } from '../utils/httpError.js';
import { getPolicy } from './policy.js';

const HOUR = 3600000; const DAY = 24 * HOUR;
const hourKey = t => new Date(t).toISOString().slice(0, 13);
const dayKey = t => new Date(t).toISOString().slice(0, 10);

/** Branch filter on audit_events for the viewer (Super Admin: all, or the branch they picked). */
function auditScope(scope, alias = 'a') {
  if (scope.role === 'super_admin') return scope.branchId ? { sql: `${alias}.branch_id = ?`, params: [scope.branchId] } : { sql: '1 = 1', params: [] };
  return { sql: `${alias}.branch_id = ?`, params: [scope.branchId] };
}

export async function computeAlerts(scope, now = Date.now()) {
  const db = getDb();
  const t = (await getPolicy()).alerts;
  const sinceHour = new Date(now - HOUR).toISOString();
  const sinceDay = new Date(now - DAY).toISOString();
  const a = auditScope(scope);
  const alerts = [];

  // Someone keeps trying to call numbers on the Do Not Call list.
  for (const r of (await db.prepare(`SELECT a.actor_id, u.name, COUNT(*) n FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id
      WHERE a.action = 'compliance.dnd_blocked' AND a.created_at >= ? AND a.actor_id IS NOT NULL AND ${a.sql} GROUP BY a.actor_id HAVING n >= ?`).all(sinceDay, ...a.params, t.dndAttemptsPerDay))) {
    alerts.push({ key: `dnd:${r.actor_id}:${dayKey(now)}`, type: 'dnd_attempts', severity: 'high', title: `${r.name || 'A user'} tried to call Do Not Call numbers ${r.n} times`,
      detail: 'In the last 24 hours. Every attempt was blocked. Check whether they need guidance, or whether a list is out of date.', count: r.n });
  }
  // Many failed sign-ins (all accounts; failed sign-ins have no branch when the email is unknown).
  if (scope.role === 'super_admin') {
    const f = (await db.prepare(`SELECT COUNT(*) n, COUNT(DISTINCT ip) ips FROM audit_events WHERE action = 'auth.login_failed' AND created_at >= ?`).get(sinceHour));
    if (f.n >= t.failedLoginsPerHour) alerts.push({ key: `logins:${hourKey(now)}`, type: 'failed_logins', severity: 'high', title: `${f.n} failed sign-ins in the last hour`,
      detail: `From ${f.ips} address${f.ips === 1 ? '' : 'es'}. Sign-in is rate limited; check for a password-guessing attempt.`, count: f.n });
  }
  // Unusually many recordings played by one person.
  for (const r of (await db.prepare(`SELECT a.actor_id, u.name, COUNT(*) n FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id
      WHERE a.action = 'recording.played' AND a.created_at >= ? AND ${a.sql} GROUP BY a.actor_id HAVING n >= ?`).all(sinceHour, ...a.params, t.recordingPlaysPerHour))) {
    alerts.push({ key: `plays:${r.actor_id}:${hourKey(now)}`, type: 'recording_plays', severity: 'medium', title: `${r.name || 'A user'} played ${r.n} recordings in an hour`,
      detail: 'Check that this was for review or training.', count: r.n });
  }
  // Repeated attempts to open recordings without permission.
  for (const r of (await db.prepare(`SELECT a.actor_id, u.name, COUNT(*) n FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id
      WHERE a.action = 'recording.denied' AND a.created_at >= ? AND ${a.sql} GROUP BY a.actor_id HAVING n >= 3`).all(sinceDay, ...a.params))) {
    alerts.push({ key: `denied:${r.actor_id}:${dayKey(now)}`, type: 'recording_denied', severity: 'medium', title: `${r.name || 'A user'} was refused a recording ${r.n} times`,
      detail: 'In the last 24 hours. Only administrators can play recordings.', count: r.n });
  }
  // The calling provider keeps failing.
  const c = scopeWhere(scope, CALL_COLS);
  const pf = (await db.prepare(`SELECT COUNT(*) n FROM calls c WHERE c.status = 'failed' AND c.provider_status = 'api_error' AND c.started_at >= ? AND ${c.sql}`).get(sinceHour, ...c.params));
  if (pf.n >= t.providerFailuresPerHour) alerts.push({ key: `provider:${hourKey(now)}`, type: 'provider_failures', severity: 'high', title: `${pf.n} calls failed at the provider in the last hour`,
    detail: 'Check Central telephony: the account, balance and numbers.', count: pf.n });
  // Call volume far above normal for a branch.
  const today = (await db.prepare(`SELECT c.branch_id, b.name, COUNT(*) n FROM calls c LEFT JOIN branches b ON b.id = c.branch_id
    WHERE c.started_at >= ? AND ${c.sql} GROUP BY c.branch_id`).all(sinceDay, ...c.params));
  const base = db.prepare(`SELECT COUNT(*) n FROM calls WHERE branch_id <=> ? AND started_at >= ? AND started_at < ?`);
  for (const r of today) {
    const avg = (await base.get(r.branch_id, new Date(now - 8 * DAY).toISOString(), sinceDay)).n / 7;
    if (r.n >= 20 && avg > 0 && r.n >= avg * t.volumeSpikeFactor) {
      alerts.push({ key: `volume:${r.branch_id}:${dayKey(now)}`, type: 'volume_spike', severity: 'medium', title: `${r.name || 'No branch'}: ${r.n} calls in 24 hours`,
        detail: `About ${Math.round(r.n / avg)} times the daily average of the last week (${Math.round(avg)}). Check for a runaway campaign or misuse.`, count: r.n });
    }
  }

  const acks = new Map((await db.prepare(`SELECT k.alert_key, k.note, k.acked_at, u.name FROM compliance_alert_acks k LEFT JOIN users u ON u.id = k.acked_by
    WHERE k.alert_key IN (${alerts.map(() => '?').join(',') || "''"})`).all(...alerts.map(x => x.key))).map(r => [r.alert_key, r]));
  return alerts.map(x => {
    const k = acks.get(x.key);
    return k ? { ...x, acknowledged: { by: k.name, at: k.acked_at, note: k.note } } : { ...x, acknowledged: null };
  });
}

export async function acknowledgeAlert(scope, key, note, userId) {
  const live = (await computeAlerts(scope)).find(a => a.key === key);
  if (!live) throw httpError(404, 'This alert is no longer active');
  (await getDb().prepare(`INSERT INTO compliance_alert_acks (alert_key, note, acked_by, acked_at) VALUES (?, ?, ?, ?)
    AS new ON DUPLICATE KEY UPDATE note = new.note, acked_by = new.acked_by, acked_at = new.acked_at`)
    .run(key, String(note || '').replace(/\s+/g, ' ').trim().slice(0, 300) || null, userId, nowIso()));
  return live;
}

// ── ARIA compliance review queue ─────────────────────────────────────────────────────────────────────────
/** ARIA calls a person should check: a compliance miss, a do-not-call request, or no clear outcome. */
export async function reviewQueue(scope, { status = 'open', days = 30, limit = 100 } = {}) {
  const w = scopeWhere(scope, CALL_COLS);
  const since = new Date(Date.now() - days * DAY).toISOString();
  const rows = (await getDb().prepare(`SELECT c.id, c.mode, c.started_at, c.disposition, c.lead_id, c.duration_sec, l.name AS lead_name, b.name AS branch_name,
      r.qa_flags, r.qa_score, cr.outcome, cr.note, cr.reviewed_at, u.name AS reviewer
    FROM calls c LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN branches b ON b.id = c.branch_id
    LEFT JOIN call_recordings r ON r.call_id = c.id LEFT JOIN compliance_reviews cr ON cr.call_id = c.id LEFT JOIN users u ON u.id = cr.reviewed_by
    WHERE c.mode IN ('ai_campaign','ai_overflow') AND c.answered_at IS NOT NULL AND c.started_at >= ? AND ${w.sql}
    ORDER BY c.started_at DESC LIMIT 2000`).all(since, ...w.params));
  const out = [];
  for (const r of rows) {
    const reasons = [];
    let checks = null;
    try { checks = r.qa_flags ? JSON.parse(r.qa_flags) : null; } catch { checks = null; }
    const comp = Array.isArray(checks) ? checks.find(x => x.key === 'compliance') : checks?.compliance;
    if (comp && (comp.result === 'fail' || comp === 'fail')) reasons.push('Compliance check missed');
    if (r.disposition === 'dnd_requested') reasons.push('Customer asked not to be called: confirm the number is blocked');
    if (!r.disposition) reasons.push('No clear outcome recorded');
    if (!reasons.length) continue;
    const reviewed = Boolean(r.outcome);
    if (status === 'open' && reviewed) continue;
    if (status === 'reviewed' && !reviewed) continue;
    out.push({ callId: r.id, at: r.started_at, kind: r.mode === 'ai_overflow' ? 'Missed call ARIA picked up' : 'ARIA campaign call', leadId: r.lead_id, leadName: r.lead_name,
      branchName: r.branch_name, durationSec: r.duration_sec, score: r.qa_score, reasons,
      review: reviewed ? { outcome: r.outcome, note: r.note, at: r.reviewed_at, by: r.reviewer } : null });
    if (out.length >= limit) break;
  }
  return out;
}

export async function reviewCall(scope, callId, { outcome, note }, userId) {
  if (!['ok', 'action_needed'].includes(outcome)) throw httpError(400, 'Choose "no issue" or "action needed"');
  const n = String(note || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (outcome === 'action_needed' && n.length < 5) throw httpError(400, 'Say what needs to happen');
  const w = scopeWhere(scope, CALL_COLS);
  const call = (await getDb().prepare(`SELECT c.id, c.branch_id FROM calls c WHERE c.id = ? AND c.mode IN ('ai_campaign','ai_overflow') AND ${w.sql}`).get(callId, ...w.params));
  if (!call) throw httpError(404, 'ARIA call not found');
  (await getDb().prepare(`INSERT INTO compliance_reviews (call_id, outcome, note, reviewed_by, reviewed_at) VALUES (?, ?, ?, ?, ?)
    AS new ON DUPLICATE KEY UPDATE outcome = new.outcome, note = new.note, reviewed_by = new.reviewed_by, reviewed_at = new.reviewed_at`)
    .run(call.id, outcome, n || null, userId, nowIso()));
  return call;
}

// ── Sensitive access log and audit export ────────────────────────────────────────────────────────────────
export const SENSITIVE_ACTIONS = ['recording.played', 'recording.denied', 'transcript.viewed', 'telephony.config_updated', 'audit.exported',
  'compliance.dnd_removed', 'compliance.policy_updated', 'compliance.retention_run', 'auth.login_failed'];

export async function auditRows(scope, { from, to, actions, limit = 500 } = {}) {
  const a = auditScope(scope);
  const where = [a.sql]; const args = [...a.params];
  if (from) { where.push('a.created_at >= ?'); args.push(from); }
  if (to) { where.push('a.created_at <= ?'); args.push(to); }
  if (actions?.length) { where.push(`a.action IN (${actions.map(() => '?').join(',')})`); args.push(...actions); }
  return (await getDb().prepare(`SELECT a.*, u.name AS actor_name, b.name AS branch_name FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN branches b ON b.id = a.branch_id
    WHERE ${where.join(' AND ')} ORDER BY a.created_at DESC, a.seq DESC LIMIT ?`).all(...args, Math.min(Math.max(Number(limit) || 500, 1), 50000)));
}

const csvCell = v => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formulas
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function auditCsv(rows) {
  const head = ['time', 'action', 'actor', 'role', 'branch', 'entity', 'entity_id', 'detail', 'ip'];
  return [head.join(','), ...rows.map(r => [r.created_at, r.action, r.actor_name, r.actor_role, r.branch_name, r.entity, r.entity_id, r.detail, r.ip].map(csvCell).join(','))].join('\r\n');
}
