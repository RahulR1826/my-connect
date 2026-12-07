// Dashboard and report aggregates. Every query is branch-scoped through scopeWhere.
import { getDb, nowIso } from '../db/index.js';
import { scopeWhere } from '../auth/scope.js';

const CALL_COLS = { branch: 'c.branch_id', team: 'c.team_id', owner: 'c.employee_id' };
const LEAD_COLS = { branch: 'l.branch_id', team: 'l.team_id', owner: 'l.assigned_to' };
const FU_COLS = { branch: 'f.branch_id', team: 'f.team_id', owner: 'f.employee_id' };
const ANSWERED = "c.status IN ('answered','completed','transferred')";

/** SQLite date modifier for the viewer's timezone offset, e.g. '+330 minutes' for IST. */
export const tzModifier = offsetMinutes => `${offsetMinutes >= 0 ? '+' : '-'}${Math.abs(offsetMinutes)} minutes`;

export function callTotals(scope, { from, to }) {
  const w = scopeWhere(scope, CALL_COLS);
  const r = getDb().prepare(`SELECT COUNT(*) AS total,
      SUM(c.direction = 'inbound') AS inbound, SUM(c.direction = 'outbound') AS outbound,
      SUM(${ANSWERED}) AS answered, SUM(c.status = 'missed') AS missed, SUM(c.status IN ('failed','busy','canceled')) AS failed,
      SUM(c.duration_sec) AS talk_sec, AVG(CASE WHEN ${ANSWERED} THEN c.duration_sec END) AS avg_sec,
      SUM(c.disposition = 'converted') AS conversions
    FROM calls c WHERE ${w.sql} AND c.started_at >= ? AND c.started_at < ?`).get(...w.params, from, to);
  const total = r.total || 0;
  return {
    total, inbound: r.inbound || 0, outbound: r.outbound || 0,
    answered: r.answered || 0, missed: r.missed || 0, failed: r.failed || 0,
    talkSec: r.talk_sec || 0, avgDurationSec: Math.round(r.avg_sec || 0), conversions: r.conversions || 0,
    answerRate: total ? Math.round(((r.answered || 0) / total) * 1000) / 10 : 0,
  };
}

export function callTrend(scope, { from, to, tz }) {
  const w = scopeWhere(scope, CALL_COLS);
  return getDb().prepare(`SELECT date(c.started_at, ?) AS day, COUNT(*) AS total,
      SUM(${ANSWERED}) AS answered, SUM(c.status = 'missed') AS missed, SUM(c.status IN ('failed','busy','canceled')) AS failed,
      SUM(c.direction = 'inbound') AS inbound, SUM(c.direction = 'outbound') AS outbound
    FROM calls c WHERE ${w.sql} AND c.started_at >= ? AND c.started_at < ? GROUP BY day ORDER BY day`)
    .all(tzModifier(tz), ...w.params, from, to)
    .map(r => ({ day: r.day, total: r.total, answered: r.answered || 0, missed: r.missed || 0, failed: r.failed || 0, inbound: r.inbound || 0, outbound: r.outbound || 0 }));
}

export function pipeline(scope) {
  const w = scopeWhere(scope, LEAD_COLS);
  const rows = getDb().prepare(`SELECT l.status, COUNT(*) AS n, SUM(COALESCE(l.deal_value, 0)) AS value FROM leads l WHERE ${w.sql} GROUP BY l.status`).all(...w.params);
  const byStatus = Object.fromEntries(['new', 'contacted', 'interested', 'follow_up', 'converted', 'lost', 'dnd'].map(s => [s, { count: 0, value: 0 }]));
  for (const r of rows) byStatus[r.status] = { count: r.n, value: r.value || 0 };
  const total = rows.reduce((s, r) => s + r.n, 0);
  const unassigned = getDb().prepare(`SELECT COUNT(*) AS n FROM leads l WHERE ${w.sql} AND l.assigned_to IS NULL`).get(...w.params).n;
  return {
    total, unassigned, byStatus,
    conversionRate: total ? Math.round((byStatus.converted.count / total) * 1000) / 10 : 0,
    convertedValue: byStatus.converted.value,
  };
}

export function followUpTotals(scope, { from, to }) {
  const w = scopeWhere(scope, FU_COLS);
  const now = nowIso();
  const r = getDb().prepare(`SELECT
      SUM(f.status = 'pending' AND f.scheduled_at < ?) AS overdue,
      SUM(f.status = 'pending' AND f.scheduled_at >= ? AND f.scheduled_at < ?) AS due_in_range,
      SUM(f.status = 'pending') AS pending,
      SUM(f.status = 'completed' AND f.completed_at >= ? AND f.completed_at < ?) AS completed_in_range,
      SUM(f.status = 'missed' AND f.scheduled_at >= ? AND f.scheduled_at < ?) AS missed_in_range
    FROM follow_ups f WHERE ${w.sql}`).get(now, from, to, from, to, from, to, ...w.params);
  return {
    overdue: r.overdue || 0, due: r.due_in_range || 0, pending: r.pending || 0,
    completed: r.completed_in_range || 0, missed: r.missed_in_range || 0,
  };
}

/** Per-employee performance inside the scope (employees and team leaders). */
export function employeePerformance(scope, { from, to }) {
  const w = scopeWhere(scope, { branch: 'u.branch_id', team: 'u.team_id', owner: 'u.id' });
  const orgWide = scope.role === 'super_admin' && !scope.branchId;
  return getDb().prepare(`SELECT u.id, u.name, u.extension, u.role, u.agent_status, b.name AS branch_name, t.name AS team_name,
      COUNT(c.id) AS calls, SUM(${ANSWERED}) AS answered, SUM(c.status = 'missed') AS missed,
      SUM(COALESCE(c.duration_sec, 0)) AS talk_sec, SUM(c.disposition = 'converted') AS conversions,
      (SELECT COUNT(*) FROM leads l WHERE l.assigned_to = u.id AND l.status IN ('new','contacted','interested','follow_up')) AS open_leads,
      (SELECT COUNT(*) FROM follow_ups f WHERE f.employee_id = u.id AND f.status = 'pending' AND f.scheduled_at < ?) AS overdue_followups,
      (SELECT COUNT(*) FROM follow_ups f WHERE f.employee_id = u.id AND f.status = 'completed' AND f.completed_at >= ? AND f.completed_at < ?) AS followups_done
    FROM users u LEFT JOIN branches b ON b.id = u.branch_id LEFT JOIN teams t ON t.id = u.team_id
    LEFT JOIN calls c ON c.employee_id = u.id AND c.started_at >= ? AND c.started_at < ?
    WHERE ${orgWide ? '1 = 1' : w.sql} AND u.is_active = 1 AND u.role IN ('employee','team_leader')
    GROUP BY u.id ORDER BY conversions DESC, answered DESC, u.name`)
    .all(nowIso(), from, to, from, to, ...(orgWide ? [] : w.params))
    .map(r => ({
      id: r.id, name: r.name, extension: r.extension, role: r.role, agentStatus: r.agent_status, branchName: r.branch_name, teamName: r.team_name,
      calls: r.calls || 0, answered: r.answered || 0, missed: r.missed || 0, talkSec: r.talk_sec || 0, conversions: r.conversions || 0,
      openLeads: r.open_leads || 0, overdueFollowUps: r.overdue_followups || 0, followUpsDone: r.followups_done || 0,
    }));
}

/** Org-wide comparison (Super Admin only — callers must check the role). */
export function branchComparison({ from, to }) {
  return getDb().prepare(`SELECT b.id, b.name, b.code, b.city, b.status,
      (SELECT COUNT(*) FROM users u WHERE u.branch_id = b.id AND u.is_active = 1 AND u.role IN ('employee','team_leader')) AS agents,
      (SELECT COUNT(*) FROM calls c WHERE c.branch_id = b.id AND c.started_at >= ? AND c.started_at < ?) AS calls,
      (SELECT COUNT(*) FROM calls c WHERE c.branch_id = b.id AND c.started_at >= ? AND c.started_at < ? AND ${ANSWERED}) AS answered,
      (SELECT COUNT(*) FROM calls c WHERE c.branch_id = b.id AND c.started_at >= ? AND c.started_at < ? AND c.status = 'missed') AS missed,
      (SELECT COALESCE(SUM(duration_sec), 0) FROM calls c WHERE c.branch_id = b.id AND c.started_at >= ? AND c.started_at < ?) AS talk_sec,
      (SELECT COUNT(*) FROM leads l WHERE l.branch_id = b.id) AS leads,
      (SELECT COUNT(*) FROM leads l WHERE l.branch_id = b.id AND l.status = 'converted') AS converted,
      (SELECT COUNT(*) FROM follow_ups f WHERE f.branch_id = b.id AND f.status = 'pending' AND f.scheduled_at < ?) AS overdue
    FROM branches b ORDER BY b.created_at`).all(from, to, from, to, from, to, from, to, nowIso())
    .map(r => ({ ...r, talkSec: r.talk_sec, conversionRate: r.leads ? Math.round((r.converted / r.leads) * 1000) / 10 : 0 }));
}

export function recentCalls(scope, { limit = 8 } = {}) {
  const w = scopeWhere(scope, CALL_COLS);
  return getDb().prepare(`SELECT c.id, c.direction, c.status, c.duration_sec, c.disposition, c.started_at, c.customer_phone,
      l.id AS lead_id, l.name AS lead_name, u.name AS employee_name, u.extension
    FROM calls c LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN users u ON u.id = c.employee_id
    WHERE ${w.sql} ORDER BY c.started_at DESC LIMIT ?`).all(...w.params, limit)
    .map(r => ({ id: r.id, direction: r.direction, status: r.status, durationSec: r.duration_sec, disposition: r.disposition, startedAt: r.started_at, customerPhone: r.customer_phone, leadId: r.lead_id, leadName: r.lead_name, employeeName: r.employee_name, extension: r.extension }));
}
