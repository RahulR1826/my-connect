// CRM follow-ups: scheduling, completion and missed tracking.
import { getDb, newId, nowIso, tx } from '../db/index.js';
import { scopeWhere } from '../auth/scope.js';
import { httpError, notFound } from '../utils/httpError.js';
import { addInteraction, findVisibleLead, recomputeNextFollowUp, validateAssignee } from './leadRepository.js';

const FU_COLS = { branch: 'f.branch_id', team: 'f.team_id', owner: 'f.employee_id' };
/** A pending follow-up becomes 'missed' this long after its scheduled time. */
export const MISSED_AFTER_MS = 24 * 60 * 60 * 1000;

const SELECT = `SELECT f.*, l.name AS lead_name, l.phone AS lead_phone, l.company AS lead_company, l.status AS lead_status, l.priority AS lead_priority,
  u.name AS employee_name, u.extension AS employee_extension
  FROM follow_ups f JOIN leads l ON l.id = f.lead_id LEFT JOIN users u ON u.id = f.employee_id`;

const map = r => r && ({
  id: r.id, leadId: r.lead_id, branchId: r.branch_id, teamId: r.team_id, callId: r.call_id,
  employeeId: r.employee_id, employeeName: r.employee_name, employeeExtension: r.employee_extension,
  scheduledAt: r.scheduled_at, purpose: r.purpose, status: r.status, outcome: r.outcome, completedAt: r.completed_at, createdAt: r.created_at,
  isOverdue: r.status === 'pending' && r.scheduled_at < nowIso(),
  lead: { name: r.lead_name, phone: r.lead_phone, company: r.lead_company, status: r.lead_status, priority: r.lead_priority },
});

async function findVisible(scope, id, db = getDb()) {
  const w = scopeWhere(scope, FU_COLS);
  const row = (await db.prepare(`${SELECT} WHERE f.id = ? AND ${w.sql}`).get(id, ...w.params));
  if (!row) throw notFound('Follow-up');
  return row;
}

export async function listFollowUps(scope, { status, range, employeeId, leadId } = {}, { pageSize = 50, offset = 0 } = {}) {
  const w = scopeWhere(scope, FU_COLS);
  const where = [w.sql], params = [...w.params];
  const now = new Date();
  const startOfDay = new Date(now); startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(now); endOfDay.setHours(23, 59, 59, 999);
  if (status) { where.push('f.status = ?'); params.push(status); }
  if (range === 'overdue') { where.push(`f.status = 'pending' AND f.scheduled_at < ?`); params.push(now.toISOString()); }
  if (range === 'today') { where.push(`f.scheduled_at BETWEEN ? AND ?`); params.push(startOfDay.toISOString(), endOfDay.toISOString()); }
  if (range === 'upcoming') { where.push(`f.status = 'pending' AND f.scheduled_at > ?`); params.push(now.toISOString()); }
  if (employeeId) { where.push('f.employee_id = ?'); params.push(employeeId); }
  if (leadId) { where.push('f.lead_id = ?'); params.push(leadId); }
  const db = getDb();
  const sqlWhere = where.join(' AND ');
  const total = (await db.prepare(`SELECT COUNT(*) AS n FROM follow_ups f WHERE ${sqlWhere}`).get(...params)).n;
  const items = (await db.prepare(`${SELECT} WHERE ${sqlWhere} ORDER BY CASE f.status WHEN 'pending' THEN 0 ELSE 1 END, f.scheduled_at ASC LIMIT ? OFFSET ?`)
    .all(...params, pageSize, offset)).map(map);
  const summary = (await db.prepare(`SELECT
      SUM(CASE WHEN f.status = 'pending' AND f.scheduled_at < ? THEN 1 ELSE 0 END) AS overdue,
      SUM(CASE WHEN f.status = 'pending' AND f.scheduled_at BETWEEN ? AND ? THEN 1 ELSE 0 END) AS due_today,
      SUM(CASE WHEN f.status = 'pending' THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN f.status = 'completed' THEN 1 ELSE 0 END) AS completed,
      SUM(CASE WHEN f.status = 'missed' THEN 1 ELSE 0 END) AS missed
    FROM follow_ups f WHERE ${w.sql}`).get(now.toISOString(), startOfDay.toISOString(), endOfDay.toISOString(), ...w.params));
  return {
    items, total,
    summary: { overdue: summary.overdue || 0, dueToday: summary.due_today || 0, pending: summary.pending || 0, completed: summary.completed || 0, missed: summary.missed || 0 },
  };
}

export async function createFollowUp(scope, { leadId, scheduledAt, purpose, employeeId, callId = null }, db = getDb()) {
  const run = async () => {
    const lead = (await findVisibleLead(scope, leadId, db));
    if (['converted', 'lost', 'dnd'].includes(lead.status)) throw httpError(400, `Cannot schedule a follow-up for a lead marked ${lead.status}`);
    let owner;
    if (scope.role === 'employee') owner = (await db.prepare('SELECT * FROM users WHERE id = ?').get(scope.userId));
    else if (employeeId) owner = (await validateAssignee(db, scope, employeeId, lead.branch_id));
    else if (lead.assigned_to) owner = (await db.prepare('SELECT * FROM users WHERE id = ?').get(lead.assigned_to));
    else owner = (await db.prepare('SELECT * FROM users WHERE id = ?').get(scope.userId));
    if (!owner?.branch_id) throw httpError(400, 'Assign the lead to an employee before scheduling a follow-up');

    const id = newId();
    (await db.prepare(`INSERT INTO follow_ups (id, lead_id, branch_id, team_id, employee_id, call_id, scheduled_at, purpose, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, leadId, lead.branch_id, owner.team_id, owner.id, callId, scheduledAt, purpose || null, scope.userId, nowIso()));
    (await addInteraction(db, {
      leadId, branchId: lead.branch_id, employeeId: scope.userId, callId, type: 'follow_up',
      notes: `Follow-up scheduled for ${scheduledAt}${purpose ? ` — ${purpose}` : ''}${owner.id !== scope.userId ? ` (owner: ${owner.name})` : ''}`,
    }));
    (await recomputeNextFollowUp(db, leadId));
    return map((await db.prepare(`${SELECT} WHERE f.id = ?`).get(id)));
  };
  return db.inTransaction ? (await run()) : (await tx(run));
}

export async function updateFollowUp(scope, id, { status, outcome, scheduledAt }) {
  return (await tx(async () => {
    const db = getDb();
    const row = (await findVisible(scope, id, db));
    if (row.status !== 'pending' && status !== 'pending' && !scheduledAt) {
      throw httpError(409, `This follow-up is already ${row.status}`);
    }
    const nextStatus = scheduledAt && !status ? 'pending' : status || row.status;
    const completedAt = nextStatus === 'completed' ? nowIso() : null;
    (await db.prepare('UPDATE follow_ups SET status = ?, outcome = COALESCE(?, outcome), scheduled_at = COALESCE(?, scheduled_at), completed_at = ? WHERE id = ?')
      .run(nextStatus, outcome || null, scheduledAt || null, completedAt, id));
    const note = scheduledAt && nextStatus === 'pending' ? `Follow-up rescheduled to ${scheduledAt}` : `Follow-up ${nextStatus}`;
    (await addInteraction(db, { leadId: row.lead_id, branchId: row.branch_id, employeeId: scope.userId, type: 'follow_up', notes: outcome ? `${note}: ${outcome}` : note }));
    (await recomputeNextFollowUp(db, row.lead_id));
    return map((await db.prepare(`${SELECT} WHERE f.id = ?`).get(id)));
  }));
}

/** Mark follow-ups pending for more than MISSED_AFTER_MS as missed. Returns the number changed. */
export async function markMissedFollowUps(now = Date.now()) {
  const cutoff = new Date(now - MISSED_AFTER_MS).toISOString();
  const db = getDb();
  return (await tx(async () => {
    const leads = (await db.prepare(`SELECT DISTINCT lead_id FROM follow_ups WHERE status = 'pending' AND scheduled_at < ?`).all(cutoff));
    const { changes } = (await db.prepare(`UPDATE follow_ups SET status = 'missed' WHERE status = 'pending' AND scheduled_at < ?`).run(cutoff));
    for (const { lead_id } of leads) (await recomputeNextFollowUp(db, lead_id));
    return changes;
  }));
}
