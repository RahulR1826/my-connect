// Dashboard and report aggregates. Every query is branch-scoped through scopeWhere.
import { getDb, nowIso } from '../db/index.js';
import { scopeWhere } from '../auth/scope.js';

const CALL_COLS = { branch: 'c.branch_id', team: 'c.team_id', owner: 'c.employee_id' };
const LEAD_COLS = { branch: 'l.branch_id', team: 'l.team_id', owner: 'l.assigned_to' };
const FU_COLS = { branch: 'f.branch_id', team: 'f.team_id', owner: 'f.employee_id' };
const ANSWERED = "c.status IN ('answered','completed','transferred')";

/**
 * SQL for a stored ISO-8601 UTC timestamp column as a local DATETIME in the viewer's timezone.
 * The offset (minutes east of UTC, e.g. 330 for IST) is checked to be a whole number in range and inlined,
 * so the expression can be used several times in one statement without repeating parameters.
 */
export function localTime(column, offsetMinutes) {
  const m = Number(offsetMinutes);
  if (!Number.isInteger(m) || m < -840 || m > 840) throw new Error('Timezone offset must be whole minutes between -840 and 840');
  return `DATE_ADD(STR_TO_DATE(LEFT(${column}, 19), '%Y-%m-%dT%H:%i:%s'), INTERVAL ${m} MINUTE)`;
}

export async function callTotals(scope, { from, to }) {
  const w = scopeWhere(scope, CALL_COLS);
  const r = (await getDb().prepare(`SELECT COUNT(*) AS total,
      SUM(c.direction = 'inbound') AS inbound, SUM(c.direction = 'outbound') AS outbound,
      SUM(${ANSWERED}) AS answered, SUM(c.status = 'missed') AS missed, SUM(c.status IN ('failed','busy','canceled')) AS failed,
      SUM(c.duration_sec) AS talk_sec, AVG(CASE WHEN ${ANSWERED} THEN c.duration_sec END) AS avg_sec,
      SUM(c.disposition = 'converted') AS conversions,
      AVG(CASE WHEN r.qa_status = 'done' THEN r.qa_score END) AS qa_avg, SUM(r.qa_status = 'done') AS qa_count
    FROM calls c LEFT JOIN call_recordings r ON r.call_id = c.id
    WHERE ${w.sql} AND c.started_at >= ? AND c.started_at < ?`).get(...w.params, from, to));
  const total = r.total || 0;
  return {
    total, inbound: r.inbound || 0, outbound: r.outbound || 0,
    answered: r.answered || 0, missed: r.missed || 0, failed: r.failed || 0,
    talkSec: r.talk_sec || 0, avgDurationSec: Math.round(r.avg_sec || 0), conversions: r.conversions || 0,
    answerRate: total ? Math.round(((r.answered || 0) / total) * 1000) / 10 : 0,
    qaAvg: r.qa_avg == null ? null : Math.round(r.qa_avg), qaCount: r.qa_count || 0,
  };
}

const BUCKETS = {
  day: t => `DATE_FORMAT(${t}, '%Y-%m-%d')`,
  // Monday of the week, in the viewer's timezone (WEEKDAY: Monday = 0).
  week: t => `DATE_FORMAT(DATE_SUB(DATE(${t}), INTERVAL WEEKDAY(${t}) DAY), '%Y-%m-%d')`,
  month: t => `DATE_FORMAT(${t}, '%Y-%m-01')`,
};

/** Calls per day, week or month. `day` is the bucket's first local date (YYYY-MM-DD). */
export async function callTrend(scope, { from, to, tz }, bucket = 'day') {
  const w = scopeWhere(scope, CALL_COLS);
  return (await getDb().prepare(`SELECT ${(BUCKETS[bucket] || BUCKETS.day)(localTime('c.started_at', tz))} AS day, COUNT(*) AS total, SUM(c.disposition = 'converted') AS conversions,
      SUM(${ANSWERED}) AS answered, SUM(c.status = 'missed') AS missed, SUM(c.status IN ('failed','busy','canceled')) AS failed,
      SUM(c.direction = 'inbound') AS inbound, SUM(c.direction = 'outbound') AS outbound
    FROM calls c WHERE ${w.sql} AND c.started_at >= ? AND c.started_at < ? GROUP BY day ORDER BY day`)
    .all(...w.params, from, to))
    .map(r => ({ day: r.day, total: r.total, conversions: r.conversions || 0, answered: r.answered || 0, missed: r.missed || 0, failed: r.failed || 0, inbound: r.inbound || 0, outbound: r.outbound || 0 }));
}

export async function pipeline(scope) {
  const w = scopeWhere(scope, LEAD_COLS);
  const rows = (await getDb().prepare(`SELECT l.status, COUNT(*) AS n, SUM(COALESCE(l.deal_value, 0)) AS value FROM leads l WHERE ${w.sql} GROUP BY l.status`).all(...w.params));
  const byStatus = Object.fromEntries(['new', 'contacted', 'interested', 'follow_up', 'converted', 'lost', 'dnd'].map(s => [s, { count: 0, value: 0 }]));
  for (const r of rows) byStatus[r.status] = { count: r.n, value: r.value || 0 };
  const total = rows.reduce((s, r) => s + r.n, 0);
  const unassigned = (await getDb().prepare(`SELECT COUNT(*) AS n FROM leads l WHERE ${w.sql} AND l.assigned_to IS NULL`).get(...w.params)).n;
  return {
    total, unassigned, byStatus,
    conversionRate: total ? Math.round((byStatus.converted.count / total) * 1000) / 10 : 0,
    convertedValue: byStatus.converted.value,
  };
}

export async function followUpTotals(scope, { from, to }) {
  const w = scopeWhere(scope, FU_COLS);
  const now = nowIso();
  const r = (await getDb().prepare(`SELECT
      SUM(f.status = 'pending' AND f.scheduled_at < ?) AS overdue,
      SUM(f.status = 'pending' AND f.scheduled_at >= ? AND f.scheduled_at < ?) AS due_in_range,
      SUM(f.status = 'pending') AS pending,
      SUM(f.status = 'completed' AND f.completed_at >= ? AND f.completed_at < ?) AS completed_in_range,
      SUM(f.status = 'missed' AND f.scheduled_at >= ? AND f.scheduled_at < ?) AS missed_in_range
    FROM follow_ups f WHERE ${w.sql}`).get(now, from, to, from, to, from, to, ...w.params));
  return {
    overdue: r.overdue || 0, due: r.due_in_range || 0, pending: r.pending || 0,
    completed: r.completed_in_range || 0, missed: r.missed_in_range || 0,
  };
}

/** Per-employee performance inside the scope (employees and team leaders). */
export async function employeePerformance(scope, { from, to }, { departmentId } = {}) {
  const w = scopeWhere(scope, { branch: 'u.branch_id', team: 'u.team_id', owner: 'u.id' });
  const orgWide = scope.role === 'super_admin' && !scope.branchId;
  return (await getDb().prepare(`SELECT u.id, u.name, u.extension, u.role, u.agent_status, b.name AS branch_name, t.name AS team_name, d.name AS department_name,
      COUNT(c.id) AS calls, SUM(${ANSWERED}) AS answered, SUM(c.status = 'missed') AS missed,
      SUM(COALESCE(c.duration_sec, 0)) AS talk_sec, SUM(c.disposition = 'converted') AS conversions,
      (SELECT COUNT(*) FROM leads l WHERE l.assigned_to = u.id AND l.status IN ('new','contacted','interested','follow_up')) AS open_leads,
      (SELECT COUNT(*) FROM follow_ups f WHERE f.employee_id = u.id AND f.status = 'pending' AND f.scheduled_at < ?) AS overdue_followups,
      (SELECT COUNT(*) FROM follow_ups f WHERE f.employee_id = u.id AND f.status = 'completed' AND f.completed_at >= ? AND f.completed_at < ?) AS followups_done,
      (SELECT AVG(r.qa_score) FROM call_recordings r JOIN calls c2 ON c2.id = r.call_id
        WHERE c2.employee_id = u.id AND r.qa_status = 'done' AND c2.started_at >= ? AND c2.started_at < ?) AS qa_avg
    FROM users u LEFT JOIN branches b ON b.id = u.branch_id LEFT JOIN teams t ON t.id = u.team_id LEFT JOIN departments d ON d.id = u.department_id
    LEFT JOIN calls c ON c.employee_id = u.id AND c.started_at >= ? AND c.started_at < ?
    WHERE ${orgWide ? '1 = 1' : w.sql} AND u.is_active = 1 AND u.role IN ('employee','team_leader')${departmentId ? ' AND u.department_id = ?' : ''}
    GROUP BY u.id ORDER BY conversions DESC, answered DESC, u.name`)
    .all(nowIso(), from, to, from, to, from, to, ...(orgWide ? [] : w.params), ...(departmentId ? [departmentId] : [])))
    .map(r => ({
      id: r.id, name: r.name, extension: r.extension, role: r.role, agentStatus: r.agent_status, branchName: r.branch_name, teamName: r.team_name,
      departmentName: r.department_name || null,
      calls: r.calls || 0, answered: r.answered || 0, missed: r.missed || 0, talkSec: r.talk_sec || 0, conversions: r.conversions || 0,
      openLeads: r.open_leads || 0, overdueFollowUps: r.overdue_followups || 0, followUpsDone: r.followups_done || 0,
      qaAvg: r.qa_avg == null ? null : Math.round(r.qa_avg),
    }));
}

/** Org-wide comparison (Super Admin only — callers must check the role). */
export async function branchComparison({ from, to }) {
  return (await getDb().prepare(`SELECT b.id, b.name, b.code, b.city, b.status,
      (SELECT COUNT(*) FROM users u WHERE u.branch_id = b.id AND u.is_active = 1 AND u.role IN ('employee','team_leader')) AS agents,
      (SELECT COUNT(*) FROM calls c WHERE c.branch_id = b.id AND c.started_at >= ? AND c.started_at < ?) AS calls,
      (SELECT COUNT(*) FROM calls c WHERE c.branch_id = b.id AND c.started_at >= ? AND c.started_at < ? AND ${ANSWERED}) AS answered,
      (SELECT COUNT(*) FROM calls c WHERE c.branch_id = b.id AND c.started_at >= ? AND c.started_at < ? AND c.status = 'missed') AS missed,
      (SELECT COALESCE(SUM(duration_sec), 0) FROM calls c WHERE c.branch_id = b.id AND c.started_at >= ? AND c.started_at < ?) AS talk_sec,
      (SELECT COUNT(*) FROM leads l WHERE l.branch_id = b.id) AS leads,
      (SELECT COUNT(*) FROM leads l WHERE l.branch_id = b.id AND l.status = 'converted') AS converted,
      (SELECT COUNT(*) FROM follow_ups f WHERE f.branch_id = b.id AND f.status = 'pending' AND f.scheduled_at < ?) AS overdue,
      (SELECT COALESCE(SUM(deal_value), 0) FROM leads l WHERE l.branch_id = b.id AND l.status = 'converted') AS revenue,
      (SELECT COALESCE(SUM(deal_value), 0) FROM leads l WHERE l.branch_id = b.id AND l.status IN ('interested','follow_up')) AS pipeline,
      (SELECT COUNT(*) FROM calls c WHERE c.branch_id = b.id AND c.started_at >= ? AND c.started_at < ? AND c.mode <> 'human') AS ai_calls,
      (SELECT COUNT(*) FROM users u WHERE u.branch_id = b.id AND u.is_active = 1 AND u.role IN ('employee','team_leader') AND u.agent_status IN ('available','ringing','on_call','wrap_up')) AS online
    FROM branches b ORDER BY b.created_at`).all(from, to, from, to, from, to, from, to, nowIso(), from, to))
    .map(r => ({ ...r, talkSec: r.talk_sec, aiCalls: r.ai_calls, conversionRate: r.leads ? Math.round((r.converted / r.leads) * 1000) / 10 : 0 }));
}

export async function recentCalls(scope, { limit = 8 } = {}) {
  const w = scopeWhere(scope, CALL_COLS);
  return (await getDb().prepare(`SELECT c.id, c.direction, c.status, c.duration_sec, c.disposition, c.started_at, c.customer_phone,
      l.id AS lead_id, l.name AS lead_name, u.name AS employee_name, u.extension
    FROM calls c LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN users u ON u.id = c.employee_id
    WHERE ${w.sql} ORDER BY c.started_at DESC LIMIT ?`).all(...w.params, limit))
    .map(r => ({ id: r.id, direction: r.direction, status: r.status, durationSec: r.duration_sec, disposition: r.disposition, startedAt: r.started_at, customerPhone: r.customer_phone, leadId: r.lead_id, leadName: r.lead_name, employeeName: r.employee_name, extension: r.extension }));
}

/** The latest calls and follow-ups in scope, newest first, for the live activity feed. */
export async function recentActivity(scope, { limit = 12 } = {}) {
  const calls = (await recentCalls(scope, { limit })).map(c => ({ kind: 'call', id: `call:${c.id}`, at: c.startedAt, call: c }));
  const w = scopeWhere(scope, FU_COLS);
  const fus = (await getDb().prepare(`SELECT f.id, f.created_at, f.scheduled_at, f.purpose, f.call_id, l.id AS lead_id, l.name AS lead_name, u.name AS employee_name
    FROM follow_ups f JOIN leads l ON l.id = f.lead_id LEFT JOIN users u ON u.id = f.employee_id
    WHERE ${w.sql} ORDER BY f.created_at DESC LIMIT ?`).all(...w.params, limit))
    .map(r => ({ kind: 'followup', id: `fu:${r.id}`, at: r.created_at, followUp: { id: r.id, scheduledAt: r.scheduled_at, purpose: r.purpose, fromCall: Boolean(r.call_id), leadId: r.lead_id, leadName: r.lead_name, employeeName: r.employee_name } }));
  return [...calls, ...fus].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, limit);
}

/** Pending follow-ups that are overdue or due before `dayEnd` (the end of the viewer's today). */
export async function followUpQueue(scope, dayEnd, { limit = 8 } = {}) {
  const w = scopeWhere(scope, FU_COLS);
  const now = nowIso();
  return (await getDb().prepare(`SELECT f.id, f.scheduled_at, f.purpose, l.id AS lead_id, l.name AS lead_name, l.company, l.status AS lead_status, l.priority,
      u.name AS employee_name, u.extension
    FROM follow_ups f JOIN leads l ON l.id = f.lead_id LEFT JOIN users u ON u.id = f.employee_id
    WHERE ${w.sql} AND f.status = 'pending' AND f.scheduled_at < ? ORDER BY f.scheduled_at LIMIT ?`).all(...w.params, dayEnd, limit))
    .map(r => ({ id: r.id, scheduledAt: r.scheduled_at, purpose: r.purpose, isOverdue: r.scheduled_at < now, leadId: r.lead_id, leadName: r.lead_name, company: r.company, leadStatus: r.lead_status, priority: r.priority, employeeName: r.employee_name, extension: r.extension }));
}
