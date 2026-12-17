// CRM: leads, interaction timeline, assignment, distribution and imports.
import { getDb, newId, nowIso, tx } from '../db/index.js';
import { canAccessBranch, scopeWhere } from '../auth/scope.js';
import { httpError, notFound } from '../utils/httpError.js';
import { cleanFairness, planWorkload } from '../services/workloadPlanner.js';
import { syncLeadDnd } from '../compliance/suppression.js';

export const LEAD_STATUSES = ['new', 'contacted', 'interested', 'follow_up', 'converted', 'lost', 'dnd'];
export const OPEN_STATUSES = ['new', 'contacted', 'interested', 'follow_up'];
const CLOSED_STATUSES = ['converted', 'lost', 'dnd'];
const LEAD_COLS = { branch: 'l.branch_id', team: 'l.team_id', owner: 'l.assigned_to' };

const SELECT = `SELECT l.*, b.name AS branch_name, b.code AS branch_code, t.name AS team_name,
  u.name AS assignee_name, u.extension AS assignee_extension
  FROM leads l JOIN branches b ON b.id = l.branch_id
  LEFT JOIN teams t ON t.id = l.team_id LEFT JOIN users u ON u.id = l.assigned_to`;

export const mapLead = r => r && ({
  id: r.id, branchId: r.branch_id, branchName: r.branch_name, branchCode: r.branch_code,
  teamId: r.team_id, teamName: r.team_name || null,
  assignedTo: r.assigned_to, assigneeName: r.assignee_name || null, assigneeExtension: r.assignee_extension || null,
  name: r.name, phone: r.phone, email: r.email, company: r.company, city: r.city,
  source: r.source, status: r.status, priority: r.priority, notes: r.notes, dealValue: r.deal_value,
  lastCallAt: r.last_call_at, nextFollowUpAt: r.next_follow_up_at, createdAt: r.created_at, updatedAt: r.updated_at,
});

// ── Helpers ──────────────────────────────────────────────────────────────────
export async function addInteraction(db, { leadId, branchId, employeeId = null, callId = null, type, disposition = null, notes = null, sentiment = null }) {
  (await db.prepare(`INSERT INTO lead_interactions (id, lead_id, branch_id, employee_id, call_id, type, disposition, notes, sentiment, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(newId(), leadId, branchId, employeeId, callId, type, disposition, notes, sentiment, nowIso()));
}

export async function recomputeNextFollowUp(db, leadId) {
  (await db.prepare(`UPDATE leads SET next_follow_up_at = (SELECT MIN(scheduled_at) FROM follow_ups WHERE lead_id = ? AND status = 'pending'), updated_at = ? WHERE id = ?`)
    .run(leadId, nowIso(), leadId));
}

/** The lead row if `scope` may see it; otherwise 404 (never 403, so ids can't be probed). */
export async function findVisibleLead(scope, id, db = getDb()) {
  const w = scopeWhere(scope, LEAD_COLS);
  const row = (await db.prepare(`${SELECT} WHERE l.id = ? AND ${w.sql}`).get(id, ...w.params));
  if (!row) throw notFound('Lead');
  return row;
}

/** Validate that `assigneeId` can own leads in `branchId`, as seen by `scope`. */
export async function validateAssignee(db, scope, assigneeId, branchId) {
  const u = (await db.prepare('SELECT * FROM users WHERE id = ?').get(assigneeId));
  if (!u || !u.is_active || u.branch_id !== branchId) throw httpError(400, 'Leads can only be assigned to an active member of the same branch');
  if (!['employee', 'team_leader'].includes(u.role)) throw httpError(400, 'Leads can only be assigned to employees or team leaders');
  if (scope.role === 'team_leader' && u.team_id !== scope.teamId && u.id !== scope.userId) {
    throw httpError(403, 'Team leaders can only assign leads within their own team');
  }
  return u;
}

async function resolveBranch(scope, requested) {
  const branchId = scope.role === 'super_admin' ? requested : scope.branchId;
  if (!branchId) throw httpError(400, 'Choose a branch');
  if (!canAccessBranch(scope, branchId)) throw notFound('Branch');
  if (!(await getDb().prepare('SELECT 1 FROM branches WHERE id = ?').get(branchId))) throw notFound('Branch');
  return branchId;
}

// ── Queries ──────────────────────────────────────────────────────────────────
/** Open leads the viewer can see, most recently active first (for priority suggestions). */
export async function openLeadsInScope(scope, { limit = 300, branchId } = {}) {
  const w = scopeWhere(scope, LEAD_COLS);
  const extra = branchId ? ' AND l.branch_id = ?' : '';
  return (await getDb().prepare(`${SELECT} WHERE ${w.sql} AND l.status IN ('new','contacted','interested','follow_up')${extra} ORDER BY l.updated_at DESC LIMIT ?`)
    .all(...w.params, ...(branchId ? [branchId] : []), limit));
}
export const leadScopeSql = scope => scopeWhere(scope, LEAD_COLS);

export async function listLeads(scope, f = {}, { pageSize = 25, offset = 0 } = {}) {
  const w = scopeWhere(scope, LEAD_COLS);
  const where = [w.sql], params = [...w.params];
  if (f.status) { where.push('l.status = ?'); params.push(f.status); }
  if (f.open) { where.push(`l.status IN (${OPEN_STATUSES.map(() => '?').join(',')})`); params.push(...OPEN_STATUSES); }
  if (f.priority) { where.push('l.priority = ?'); params.push(f.priority); }
  if (f.source) { where.push('l.source = ?'); params.push(f.source); }
  if (f.teamId) { where.push('l.team_id = ?'); params.push(f.teamId); }
  if (f.assignedTo === 'unassigned') where.push('l.assigned_to IS NULL');
  else if (f.assignedTo === 'me') { where.push('l.assigned_to = ?'); params.push(scope.userId); }
  else if (f.assignedTo) { where.push('l.assigned_to = ?'); params.push(f.assignedTo); }
  if (f.q) {
    where.push('(l.name LIKE ? OR l.phone LIKE ? OR l.company LIKE ? OR l.email LIKE ? OR l.city LIKE ?)');
    const like = `%${f.q}%`; params.push(like, like, like, like, like);
  }
  if (f.due === 'overdue') { where.push('l.next_follow_up_at IS NOT NULL AND l.next_follow_up_at < ?'); params.push(nowIso()); }
  if (f.due === 'today') {
    const end = new Date(); end.setHours(23, 59, 59, 999);
    where.push('l.next_follow_up_at IS NOT NULL AND l.next_follow_up_at <= ?'); params.push(end.toISOString());
  }
  const order = {
    recent: 'l.updated_at DESC',
    name: 'l.name COLLATE NOCASE ASC',
    priority: "CASE l.priority WHEN 'hot' THEN 0 WHEN 'warm' THEN 1 ELSE 2 END, l.updated_at DESC",
    follow_up: 'l.next_follow_up_at IS NULL, l.next_follow_up_at ASC',
    created: 'l.created_at DESC',
  }[f.sort] || 'l.updated_at DESC';

  const db = getDb();
  const sqlWhere = where.join(' AND ');
  const total = (await db.prepare(`SELECT COUNT(*) AS n FROM leads l WHERE ${sqlWhere}`).get(...params)).n;
  const items = (await db.prepare(`${SELECT} WHERE ${sqlWhere} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...params, pageSize, offset)).map(mapLead);
  // Pipeline counts for the tabs ignore the status filter but respect scope.
  const counts = Object.fromEntries(LEAD_STATUSES.map(s => [s, 0]));
  for (const r of (await db.prepare(`SELECT l.status, COUNT(*) AS n FROM leads l WHERE ${w.sql} GROUP BY l.status`).all(...w.params))) counts[r.status] = r.n;
  return { items, total, counts };
}

export async function getLeadDetail(scope, id) {
  const db = getDb();
  const lead = mapLead((await findVisibleLead(scope, id, db)));
  const timeline = (await db.prepare(`SELECT i.*, u.name AS employee_name, u.extension AS employee_extension, c.direction AS call_direction, c.duration_sec AS call_duration, c.status AS call_status
    FROM lead_interactions i LEFT JOIN users u ON u.id = i.employee_id LEFT JOIN calls c ON c.id = i.call_id
    WHERE i.lead_id = ? ORDER BY i.created_at DESC LIMIT 200`).all(id)).map(r => ({
    id: r.id, type: r.type, disposition: r.disposition, notes: r.notes, sentiment: r.sentiment, createdAt: r.created_at,
    employeeId: r.employee_id, employeeName: r.employee_name, employeeExtension: r.employee_extension,
    callId: r.call_id, call: r.call_id ? { direction: r.call_direction, durationSec: r.call_duration, status: r.call_status } : null,
  }));
  const followUps = (await db.prepare(`SELECT f.*, u.name AS employee_name FROM follow_ups f LEFT JOIN users u ON u.id = f.employee_id
    WHERE f.lead_id = ? ORDER BY f.scheduled_at DESC`).all(id)).map(r => ({
    id: r.id, scheduledAt: r.scheduled_at, purpose: r.purpose, status: r.status, outcome: r.outcome, completedAt: r.completed_at,
    employeeId: r.employee_id, employeeName: r.employee_name, isOverdue: r.status === 'pending' && r.scheduled_at < nowIso(),
  }));
  // Call history only: recording access lives behind /api/recordings (Rules 6–7).
  const calls = (await db.prepare(`SELECT c.id, c.direction, c.status, c.duration_sec, c.disposition, c.started_at, c.ai_summary, u.name AS employee_name, u.extension
    FROM calls c LEFT JOIN users u ON u.id = c.employee_id WHERE c.lead_id = ? ORDER BY c.started_at DESC LIMIT 50`).all(id)).map(r => ({
    id: r.id, direction: r.direction, status: r.status, durationSec: r.duration_sec, disposition: r.disposition,
    startedAt: r.started_at, aiSummary: r.ai_summary, employeeName: r.employee_name, extension: r.extension,
  }));
  return { lead, timeline, followUps, calls };
}

// ── Mutations ────────────────────────────────────────────────────────────────
export async function createLead(scope, data) {
  return (await tx(async () => {
    const db = getDb();
    const branchId = (await resolveBranch(scope, data.branchId));
    if ((await db.prepare('SELECT 1 FROM leads WHERE branch_id = ? AND phone = ?').get(branchId, data.phone))) {
      throw httpError(409, 'A lead with this phone number already exists in this branch');
    }
    let assignee = null;
    if (scope.role === 'employee') assignee = (await validateAssignee(db, scope, scope.userId, branchId));
    else if (data.assignedTo) assignee = (await validateAssignee(db, scope, data.assignedTo, branchId));
    else if (scope.role === 'team_leader') assignee = (await validateAssignee(db, scope, scope.userId, branchId));

    const id = newId(), now = nowIso();
    (await db.prepare(`INSERT INTO leads (id, branch_id, team_id, assigned_to, name, phone, email, company, city, source, status, priority, notes, deal_value, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?)`).run(
      id, branchId, assignee?.team_id || null, assignee?.id || null, data.name, data.phone, data.email || null, data.company || null,
      data.city || null, data.source || 'manual', data.priority || 'warm', data.notes || null, data.dealValue ?? null, scope.userId, now, now));
    (await addInteraction(db, { leadId: id, branchId, employeeId: scope.userId, type: 'note', notes: 'Lead created' + (assignee ? ` and assigned to ${assignee.name} (ext ${assignee.extension})` : '') }));
    return mapLead((await db.prepare(`${SELECT} WHERE l.id = ?`).get(id)));
  }));
}

export async function updateLead(scope, id, patch) {
  return (await tx(async () => {
    const db = getDb();
    const row = (await findVisibleLead(scope, id, db));
    if (patch.phone && patch.phone !== row.phone && (await db.prepare('SELECT 1 FROM leads WHERE branch_id = ? AND phone = ? AND id <> ?').get(row.branch_id, patch.phone, id))) {
      throw httpError(409, 'A lead with this phone number already exists in this branch');
    }
    const fields = ['name', 'phone', 'email', 'company', 'city', 'status', 'priority', 'notes', 'deal_value'];
    const next = {};
    for (const f of fields) {
      const key = f === 'deal_value' ? 'dealValue' : f;
      next[f] = patch[key] !== undefined ? patch[key] : row[f];
    }
    (await db.prepare(`UPDATE leads SET name = ?, phone = ?, email = ?, company = ?, city = ?, status = ?, priority = ?, notes = ?, deal_value = ?, updated_at = ? WHERE id = ?`)
      .run(next.name, next.phone, next.email, next.company, next.city, next.status, next.priority, next.notes, next.deal_value, nowIso(), id));
    (await syncLeadDnd(id, db));
    if (patch.status && patch.status !== row.status) {
      (await addInteraction(db, { leadId: id, branchId: row.branch_id, employeeId: scope.userId, type: 'status_change', notes: `Status changed from ${row.status} to ${patch.status}` }));
      if (CLOSED_STATUSES.includes(patch.status)) {
        (await db.prepare(`UPDATE follow_ups SET status = 'canceled', outcome = COALESCE(outcome, ?) WHERE lead_id = ? AND status = 'pending'`)
          .run(`Lead marked ${patch.status}`, id));
        (await recomputeNextFollowUp(db, id));
      }
    }
    return mapLead((await db.prepare(`${SELECT} WHERE l.id = ?`).get(id)));
  }));
}

export async function addNote(scope, id, notes) {
  return (await tx(async () => {
    const db = getDb();
    const row = (await findVisibleLead(scope, id, db));
    (await addInteraction(db, { leadId: id, branchId: row.branch_id, employeeId: scope.userId, type: 'note', notes }));
    (await db.prepare('UPDATE leads SET updated_at = ? WHERE id = ?').run(nowIso(), id));
    return (await getLeadDetail(scope, id)).timeline[0];
  }));
}

/** Assign (or, for admins, unassign with assigneeId = null) a set of visible leads. */
export async function assignLeads(scope, leadIds, assigneeId) {
  return (await tx(async () => {
    const db = getDb();
    const rows = [];
    for (const id of leadIds) rows.push(await findVisibleLead(scope, id, db));
    if (assigneeId === null && !['super_admin', 'branch_admin'].includes(scope.role)) throw httpError(403, 'Only administrators can unassign leads');
    const branchIds = new Set(rows.map(r => r.branch_id));
    if (branchIds.size > 1) throw httpError(400, 'Assign leads from one branch at a time');
    const branchId = rows[0].branch_id;
    const assignee = assigneeId ? (await validateAssignee(db, scope, assigneeId, branchId)) : null;
    const now = nowIso();
    const upd = db.prepare('UPDATE leads SET assigned_to = ?, team_id = ?, updated_at = ? WHERE id = ?');
    let changed = 0;
    const handedOver = []; // leads that moved from one person to another: the new owner is told, with the brief
    for (const r of rows) {
      if (r.assigned_to === (assignee?.id || null)) continue;
      (await upd.run(assignee?.id || null, assignee ? assignee.team_id : r.team_id, now, r.id));
      // Pending follow-ups move with the lead so nothing is orphaned.
      if (assignee) (await db.prepare(`UPDATE follow_ups SET employee_id = ?, team_id = ? WHERE lead_id = ? AND status = 'pending'`).run(assignee.id, assignee.team_id, r.id));
      (await addInteraction(db, {
        leadId: r.id, branchId, employeeId: scope.userId, type: 'assignment',
        notes: assignee ? `${r.assignee_name ? `Reassigned from ${r.assignee_name} to` : 'Assigned to'} ${assignee.name} (ext ${assignee.extension})` : `Unassigned from ${r.assignee_name}`,
      }));
      if (r.assigned_to && assignee) handedOver.push({ id: r.id, name: r.name });
      changed++;
    }
    return { assigned: changed, handedOver, assignee: assignee ? { id: assignee.id, name: assignee.name, extension: assignee.extension } : null };
  }));
}

/**
 * Distribute leads across a pool of employees.
 * strategy 'round_robin' — deal leads in turn, starting with whoever holds the fewest open leads.
 * strategy 'least_loaded' — each lead goes to whoever currently holds the fewest open leads.
 */
export async function distributeLeads(scope, { branchId: requestedBranch, leadIds, strategy = 'round_robin', teamId, employeeIds, limit, fairness, dryRun = false }) {
  return (await tx(async () => {
    const db = getDb();
    const branchId = (await resolveBranch(scope, requestedBranch));
    if (scope.role === 'team_leader') teamId = scope.teamId;

    let pool;
    if (employeeIds?.length) {
      pool = [];
      for (const id of employeeIds) pool.push(await validateAssignee(db, scope, id, branchId));
    } else {
      const params = [branchId];
      let sql = `SELECT * FROM users WHERE branch_id = ? AND is_active = 1 AND role = 'employee'`;
      if (teamId) { sql += ' AND team_id = ?'; params.push(teamId); }
      pool = (await db.prepare(sql).all(...params));
    }
    if (!pool.length) throw httpError(400, 'No active employees available to receive leads');

    let leads;
    if (leadIds?.length) {
      leads = [];
      for (const id of leadIds) leads.push(await findVisibleLead(scope, id, db));
      if (leads.some(l => l.branch_id !== branchId)) throw httpError(400, 'All leads must belong to the selected branch');
    } else {
      const w = scopeWhere(scope, LEAD_COLS);
      leads = (await db.prepare(`${SELECT} WHERE ${w.sql} AND l.branch_id = ? AND l.assigned_to IS NULL AND l.status IN ('new','contacted','interested','follow_up')
        ORDER BY CASE l.priority WHEN 'hot' THEN 0 WHEN 'warm' THEN 1 ELSE 2 END, l.created_at LIMIT ?`).all(...w.params, branchId, limit || 5000));
    }
    if (!leads.length) return { distributed: 0, perEmployee: [], strategy, dryRun };
    if (strategy === 'workload') return distributeByWorkload(db, scope, branchId, pool, leads, cleanFairness(fairness), dryRun);

    const load = new Map();
    for (const u of pool) load.set(u.id, (await db.prepare(`SELECT COUNT(*) AS n FROM leads WHERE assigned_to = ? AND status IN ('new','contacted','interested','follow_up')`).get(u.id)).n);
    const byLoad = () => [...pool].sort((a, b) => load.get(a.id) - load.get(b.id) || Number(a.extension) - Number(b.extension));
    const ordered = byLoad();
    const tally = new Map(pool.map(u => [u.id, 0]));
    const upd = db.prepare('UPDATE leads SET assigned_to = ?, team_id = ?, updated_at = ? WHERE id = ?');
    const now = nowIso();

    for (const [i, lead] of leads.entries()) {
      const target = strategy === 'least_loaded' ? byLoad()[0] : ordered[i % ordered.length];
      if (lead.assigned_to === target.id) continue;
      (await upd.run(target.id, target.team_id, now, lead.id));
      (await db.prepare(`UPDATE follow_ups SET employee_id = ?, team_id = ? WHERE lead_id = ? AND status = 'pending'`).run(target.id, target.team_id, lead.id));
      (await addInteraction(db, { leadId: lead.id, branchId, employeeId: scope.userId, type: 'assignment', notes: `Auto-assigned to ${target.name} (ext ${target.extension}) by ${strategy.replace('_', '-')} distribution` }));
      load.set(target.id, load.get(target.id) + 1);
      tally.set(target.id, tally.get(target.id) + 1);
    }
    const perEmployee = pool.map(u => ({ employeeId: u.id, name: u.name, extension: u.extension, assigned: tally.get(u.id), openLeads: load.get(u.id) }));
    return { distributed: perEmployee.reduce((s, p) => s + p.assigned, 0), strategy, perEmployee };
  }));
}

/**
 * Phase 7 'workload' strategy: each lead goes to the person with the lowest workload penalty, within fairness
 * limits, with the reasons kept. dryRun returns the plan without assigning anything (a preview for admins).
 * Writes are conditional on the lead's owner not having changed since it was read, so two managers
 * distributing at once can never both assign the same lead.
 */
async function distributeByWorkload(db, scope, branchId, pool, leads, fairness, dryRun) {
  const p = await planWorkload(db, pool, leads, fairness);
  const assignments = p.plan.map(x => ({
    leadId: x.lead.id, leadName: x.lead.name, priority: x.lead.priority, previousOwner: x.lead.assignee_name || null,
    employeeId: x.agent.id, name: x.agent.name, extension: x.agent.extension, reasons: x.reasons, runnerUp: x.runnerUp,
  }));
  const perEmployee = pool.map(u => ({ employeeId: u.id, name: u.name, extension: u.extension, assigned: p.tally.get(u.id), openLeads: p.load.get(u.id).openLeads, overdue: p.load.get(u.id).overdue, status: p.load.get(u.id).status }));
  const unplaced = p.unplaced.map(x => ({ leadId: x.lead.id, leadName: x.lead.name, reason: x.reason }));
  const base = { strategy: 'workload', fairness, perEmployee, unplaced, balance: { before: p.before, after: p.after } };
  if (dryRun) return { ...base, dryRun: true, distributed: 0, planned: assignments.length, assignments };

  const now = nowIso();
  const upd = db.prepare('UPDATE leads SET assigned_to = ?, team_id = ?, updated_at = ? WHERE id = ? AND assigned_to <=> ?');
  const done = []; const conflicts = [];
  for (const a of p.plan) {
    if (a.lead.assigned_to === a.agent.id) continue;
    const r = await upd.run(a.agent.id, a.agent.team_id, now, a.lead.id, a.lead.assigned_to ?? null);
    if (!r.changes) { conflicts.push({ leadId: a.lead.id, leadName: a.lead.name, reason: 'Someone else assigned it first' }); continue; }
    (await db.prepare(`UPDATE follow_ups SET employee_id = ?, team_id = ? WHERE lead_id = ? AND status = 'pending'`).run(a.agent.id, a.agent.team_id, a.lead.id));
    (await addInteraction(db, { leadId: a.lead.id, branchId, employeeId: scope.userId, type: 'assignment', notes: `Auto-assigned to ${a.agent.name} (ext ${a.agent.extension}) by workload: ${a.reasons.join(', ')}` }));
    done.push(assignments.find(x => x.leadId === a.lead.id));
  }
  return { ...base, dryRun: false, distributed: done.length, assignments: done, conflicts };
}

/** Import parsed rows into a branch, skipping phones that already exist there. */
export async function importLeads(scope, { branchId: requestedBranch, rows, errors = [], totalRows, source, dryRun, assignTo, distribute }) {
  const db = getDb();
  const branchId = (await resolveBranch(scope, requestedBranch));
  const existing = new Set((await db.prepare('SELECT phone FROM leads WHERE branch_id = ?').all(branchId)).map(r => r.phone));
  const fresh = rows.filter(r => !existing.has(r.phone));
  const duplicates = rows.filter(r => existing.has(r.phone)).map(r => ({ rowNumber: r.rowNumber, phone: r.phone, message: 'Already exists in this branch' }));
  const summary = { totalRows, valid: fresh.length, duplicates, errors, branchId };
  if (dryRun) return { ...summary, dryRun: true, preview: fresh.slice(0, 20) };

  if (assignTo) (await validateAssignee(db, scope, assignTo, branchId));
  return (await tx(async () => {
    const now = nowIso();
    const ins = db.prepare(`INSERT INTO leads (id, branch_id, name, phone, email, company, city, source, status, priority, notes, deal_value, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?)`);
    const ids = [];
    for (const r of fresh) {
      const id = newId();
      (await ins.run(id, branchId, r.name, r.phone, r.email, r.company, r.city, source, r.priority, r.notes, r.dealValue, scope.userId, now, now));
      (await addInteraction(db, { leadId: id, branchId, employeeId: scope.userId, type: 'import', notes: `Imported from ${source === 'excel_import' ? 'Excel' : 'CSV'} (row ${r.rowNumber})` }));
      ids.push(id);
    }
    let assignment = null;
    if (ids.length && assignTo) assignment = (await assignLeads(scope, ids, assignTo));
    else if (ids.length && distribute) assignment = (await distributeLeads(scope, { branchId, leadIds: ids, ...distribute }));
    return { ...summary, imported: ids.length, leadIds: ids, assignment };
  }));
}
