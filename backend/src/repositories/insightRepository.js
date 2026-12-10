// Dashboard widgets for the CRM (funnel, goal, cold leads, sources, the week's follow-ups)
// and the ERP side (workload, calls per hour, customer mood). Every query is scoped.
import { getDb, nowIso } from '../db/index.js';
import { scopeWhere } from '../auth/scope.js';
import { localTime } from './reportRepository.js';

const CALL_COLS = { branch: 'c.branch_id', team: 'c.team_id', owner: 'c.employee_id' };
const LEAD_COLS = { branch: 'l.branch_id', team: 'l.team_id', owner: 'l.assigned_to' };
const FU_COLS = { branch: 'f.branch_id', team: 'f.team_id', owner: 'f.employee_id' };
const OPEN = "('new','contacted','interested','follow_up')";
const DAY = 86400000;
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);

/** Local calendar helpers. `tz` is minutes east of UTC. */
function localParts(tz, at = Date.now()) {
  const d = new Date(at + tz * 60000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), day: d.getUTCDate(), dow: (d.getUTCDay() + 6) % 7 };
}
const utcOf = (tz, y, m, d) => new Date(Date.UTC(y, m, d) - tz * 60000).toISOString();

// ── 1. Lead funnel ──────────────────────────────────────────────────────────
export const FUNNEL_WINDOWS = ['30d', '90d', 'year'];
export const LOST_REASONS = ['not_interested', 'wrong_number', 'dnd_requested'];

export function funnelWindow(win, tz) {
  const to = new Date().toISOString();
  if (win === 'year') { const { y } = localParts(tz); return { from: utcOf(tz, y, 0, 1), to }; }
  return { from: new Date(Date.now() - (win === '90d' ? 90 : 30) * DAY).toISOString(), to };
}

/**
 * Leads created in the window, counted at each stage they reached. A later stage implies
 * the earlier ones, so every stage is a subset of the one before it.
 */
export async function leadFunnel(scope, { from, to }) {
  const w = scopeWhere(scope, LEAD_COLS);
  const r = (await getDb().prepare(`WITH cohort AS (
      SELECT l.id, l.status, l.last_call_at,
        EXISTS (SELECT 1 FROM follow_ups f WHERE f.lead_id = l.id) AS had_fu,
        EXISTS (SELECT 1 FROM calls c WHERE c.lead_id = l.id AND c.disposition IN ('interested','callback_requested','converted')) AS showed_interest
      FROM leads l WHERE ${w.sql} AND l.created_at >= ? AND l.created_at < ?),
    flags AS (SELECT status = 'converted' AS conv,
        (status IN ('follow_up','converted') OR had_fu) AS fu,
        (status IN ('interested','follow_up','converted') OR had_fu OR showed_interest) AS intr,
        (status <> 'new' OR last_call_at IS NOT NULL OR had_fu OR showed_interest) AS con,
        status IN ('lost','dnd') AS closed_lost
      FROM cohort)
    SELECT COUNT(*) AS n, SUM(con) AS con, SUM(intr) AS intr, SUM(fu) AS fu, SUM(conv) AS conv, SUM(closed_lost) AS lost FROM flags`)
    .get(...w.params, from, to));
  const counts = [r.n || 0, r.con || 0, r.intr || 0, r.fu || 0, r.conv || 0];
  const keys = ['new', 'contacted', 'interested', 'follow_up', 'converted'];
  const stages = keys.map((key, i) => ({ key, count: counts[i], fromPrevious: i ? pct(counts[i], counts[i - 1]) : null }));

  const cw = scopeWhere(scope, CALL_COLS);
  const lost = (await getDb().prepare(`SELECT c.disposition AS reason, COUNT(*) AS n FROM calls c
    WHERE ${cw.sql} AND c.started_at >= ? AND c.started_at < ? AND c.disposition IN (${LOST_REASONS.map(() => '?').join(',')})
    GROUP BY c.disposition ORDER BY n DESC`).all(...cw.params, from, to, ...LOST_REASONS));
  const lostTotal = lost.reduce((s, x) => s + x.n, 0);
  return {
    from, to, stages, overallRate: pct(counts[4], counts[0]), closedLost: r.lost || 0,
    lostReasons: LOST_REASONS.map(reason => { const n = lost.find(x => x.reason === reason)?.n || 0; return { reason, count: n, share: pct(n, lostTotal) }; }),
  };
}

// ── 2. Monthly goal ─────────────────────────────────────────────────────────
async function conversionsBetween(scope, from, to) {
  const w = scopeWhere(scope, CALL_COLS);
  return (await getDb().prepare(`SELECT COUNT(*) AS n FROM calls c WHERE ${w.sql} AND c.disposition = 'converted' AND c.started_at >= ? AND c.started_at < ?`)
    .get(...w.params, from, to)).n;
}

/** The goal for this scope: a set branch target, or one derived from the last three months. */
async function goalTarget(scope, tz) {
  const db = getDb();
  const branchIds = scope.branchId ? [scope.branchId] : (await db.prepare("SELECT id FROM branches WHERE status = 'active'").all()).map(b => b.id);
  const set = [];
  for (const id of branchIds) set.push((await db.prepare('SELECT monthly_conversions FROM branch_targets WHERE branch_id = ?').get(id))?.monthly_conversions);
  const { y, m } = localParts(tz);
  const derive = async branchId => {
    const s = { role: 'branch_admin', branchId };
    const last3 = (await conversionsBetween(s, utcOf(tz, y, m - 3, 1), utcOf(tz, y, m, 1)));
    return Math.max(5, Math.ceil((last3 / 3) * 1.1));
  };
  let branchTarget = 0; let source = 'set';
  for (const [i, id] of branchIds.entries()) {
    if (set[i]) branchTarget += set[i];
    else { branchTarget += await derive(id); source = set.some(Boolean) ? 'mixed' : 'derived'; }
  }
  // A team leader or employee carries their share of the branch goal, by headcount.
  if (scope.role === 'team_leader' || scope.role === 'employee') {
    const agents = (await db.prepare("SELECT COUNT(*) AS n FROM users WHERE branch_id = ? AND is_active = 1 AND role IN ('employee','team_leader')").get(scope.branchId)).n || 1;
    const mine = scope.role === 'employee' ? 1 : (await db.prepare("SELECT COUNT(*) AS n FROM users WHERE team_id = ? AND is_active = 1 AND role IN ('employee','team_leader')").get(scope.teamId)).n || 1;
    return { target: Math.max(1, Math.round((branchTarget * mine) / agents)), source, share: scope.role === 'employee' ? 'person' : 'team' };
  }
  return { target: branchTarget, source, share: scope.branchId ? 'branch' : 'organisation' };
}

export async function monthlyGoal(scope, tz) {
  const { y, m, day } = localParts(tz);
  const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const from = utcOf(tz, y, m, 1);
  const to = utcOf(tz, y, m + 1, 1);
  const achieved = (await conversionsBetween(scope, from, to));
  const { target, source, share } = (await goalTarget(scope, tz));
  const weeks = [];
  for (let start = 1; start <= daysInMonth; start += 7) {
    const end = Math.min(daysInMonth, start + 6);
    weeks.push({ label: `${start}–${end}`, from: start, to: end, conversions: (await conversionsBetween(scope, utcOf(tz, y, m, start), utcOf(tz, y, m, end + 1))), future: start > day });
  }
  return {
    month: `${y}-${String(m + 1).padStart(2, '0')}`, target, targetSource: source, share, achieved,
    daysElapsed: day, daysInMonth, forecast: Math.round((achieved / day) * daysInMonth),
    progress: pct(achieved, target), weeks,
  };
}

export async function setBranchTarget(branchId, monthlyConversions, userId) {
  (await getDb().prepare(`INSERT INTO branch_targets (branch_id, monthly_conversions, updated_by, updated_at) VALUES (?, ?, ?, ?)
    AS new ON DUPLICATE KEY UPDATE monthly_conversions = new.monthly_conversions, updated_by = new.updated_by, updated_at = new.updated_at`)
    .run(branchId, monthlyConversions, userId, nowIso()));
}

// ── 3. Going cold ───────────────────────────────────────────────────────────
/** Hot or warm open leads not called for `days` days and with no follow-up booked ahead. */
export async function coldLeads(scope, { days = 5, limit = 8 } = {}) {
  const w = scopeWhere(scope, LEAD_COLS);
  const now = nowIso();
  const cutoff = new Date(Date.now() - days * DAY).toISOString();
  const where = `${w.sql} AND l.status IN ${OPEN} AND l.priority IN ('hot','warm') AND COALESCE(l.last_call_at, l.created_at) < ?
    AND NOT EXISTS (SELECT 1 FROM follow_ups f WHERE f.lead_id = l.id AND f.status = 'pending' AND f.scheduled_at >= ?)`;
  const db = getDb();
  const total = (await db.prepare(`SELECT COUNT(*) AS n FROM leads l WHERE ${where}`).get(...w.params, cutoff, now)).n;
  const items = (await db.prepare(`SELECT l.id, l.name, l.company, l.phone, l.status, l.priority, l.deal_value, l.last_call_at, l.created_at, u.name AS owner_name, u.extension
    FROM leads l LEFT JOIN users u ON u.id = l.assigned_to WHERE ${where}
    ORDER BY CASE l.priority WHEN 'hot' THEN 0 ELSE 1 END, COALESCE(l.last_call_at, l.created_at) LIMIT ?`).all(...w.params, cutoff, now, limit))
    .map(r => ({
      id: r.id, name: r.name, company: r.company, phone: r.phone, status: r.status, priority: r.priority, dealValue: r.deal_value,
      lastCallAt: r.last_call_at, neverCalled: !r.last_call_at,
      daysSince: Math.floor((Date.now() - new Date(r.last_call_at || r.created_at).getTime()) / DAY),
      ownerName: r.owner_name, extension: r.extension,
    }));
  return { days, total, items };
}

// ── 4. Lead sources ─────────────────────────────────────────────────────────
export async function leadSources(scope) {
  const w = scopeWhere(scope, LEAD_COLS);
  const rows = (await getDb().prepare(`SELECT l.source, COUNT(*) AS n, SUM(l.status = 'converted') AS conv FROM leads l WHERE ${w.sql} GROUP BY l.source`).all(...w.params));
  const total = rows.reduce((s, r) => s + r.n, 0);
  const order = ['excel_import', 'csv_import', 'inbound_call', 'manual', 'ai_campaign'];
  return {
    total,
    sources: order.map(source => { const r = rows.find(x => x.source === source); return { source, count: r?.n || 0, share: pct(r?.n || 0, total), converted: r?.conv || 0, conversionRate: pct(r?.conv || 0, r?.n || 0) }; })
      .filter(s => s.count > 0 || s.source !== 'ai_campaign'),
  };
}

// ── 5. This week's follow-ups (Mon–Sun) ─────────────────────────────────────
export async function weekFollowUps(scope, tz, { limit = 60 } = {}) {
  const { y, m, day, dow } = localParts(tz);
  const from = utcOf(tz, y, m, day - dow);
  const to = utcOf(tz, y, m, day - dow + 7);
  const w = scopeWhere(scope, FU_COLS);
  const now = nowIso();
  const items = (await getDb().prepare(`SELECT f.id, f.scheduled_at, f.status, f.purpose, f.completed_at, DATE_FORMAT(${localTime('f.scheduled_at', tz)}, '%Y-%m-%d') AS local_day,
      l.id AS lead_id, l.name AS lead_name, l.status AS lead_status, l.priority, u.name AS employee_name, u.extension
    FROM follow_ups f JOIN leads l ON l.id = f.lead_id LEFT JOIN users u ON u.id = f.employee_id
    WHERE ${w.sql} AND f.status <> 'canceled' AND f.scheduled_at >= ? AND f.scheduled_at < ? ORDER BY f.scheduled_at LIMIT ?`)
    .all(...w.params, from, to, limit))
    .map(r => ({
      id: r.id, scheduledAt: r.scheduled_at, day: r.local_day, purpose: r.purpose,
      state: r.status === 'completed' ? 'done' : r.status === 'missed' || (r.status === 'pending' && r.scheduled_at < now) ? 'overdue' : 'pending',
      leadId: r.lead_id, leadName: r.lead_name, leadStatus: r.lead_status, priority: r.priority, employeeName: r.employee_name, extension: r.extension,
    }));
  const days = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(y, m, day - dow + i)).toISOString().slice(0, 10));
  return { from, to, days, items };
}

// ── 7. Team workload ────────────────────────────────────────────────────────
/** Open leads and today's calls per agent, plus the unassigned queue. Branch admin and team leader. */
export async function teamWorkload(scope, tz) {
  const db = getDb();
  const { y, m, day } = localParts(tz);
  const todayFrom = utcOf(tz, y, m, day);
  const w = scopeWhere(scope, { branch: 'u.branch_id', team: 'u.team_id', owner: 'u.id' });
  const agents = (await db.prepare(`SELECT u.id, u.name, u.extension, u.role, u.agent_status, t.name AS team_name,
      (SELECT COUNT(*) FROM leads l WHERE l.assigned_to = u.id AND l.status IN ${OPEN}) AS open_leads,
      (SELECT COUNT(*) FROM leads l WHERE l.assigned_to = u.id AND l.status IN ${OPEN} AND l.priority = 'hot') AS hot_leads,
      (SELECT COUNT(*) FROM calls c WHERE c.employee_id = u.id AND c.started_at >= ?) AS calls_today
    FROM users u LEFT JOIN teams t ON t.id = u.team_id
    WHERE ${w.sql} AND u.is_active = 1 AND u.role IN ('employee','team_leader') ORDER BY open_leads DESC, u.name`)
    .all(todayFrom, ...w.params))
    .map(r => ({ id: r.id, name: r.name, extension: r.extension, role: r.role, agentStatus: r.agent_status, teamName: r.team_name, openLeads: r.open_leads, hotLeads: r.hot_leads, callsToday: r.calls_today }));
  const lw = scopeWhere(scope, LEAD_COLS);
  const where = `${lw.sql} AND l.assigned_to IS NULL AND l.status IN ${OPEN}`;
  const unassignedTotal = (await db.prepare(`SELECT COUNT(*) AS n FROM leads l WHERE ${where}`).get(...lw.params)).n;
  const unassigned = (await db.prepare(`SELECT l.id, l.name, l.company, l.priority, l.source, l.created_at FROM leads l WHERE ${where}
    ORDER BY CASE l.priority WHEN 'hot' THEN 0 WHEN 'warm' THEN 1 ELSE 2 END, l.created_at LIMIT 8`).all(...lw.params))
    .map(r => ({ id: r.id, name: r.name, company: r.company, priority: r.priority, source: r.source, createdAt: r.created_at }));
  return { agents, unassigned, unassignedTotal, branchId: scope.branchId };
}

// ── 8. Calls per hour ───────────────────────────────────────────────────────
export const OFFICE_HOURS = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18];

export async function callHeatmap(scope, { from, to, tz }) {
  const db = getDb();
  const w = scopeWhere(scope, CALL_COLS);
  const cells = (await db.prepare(`SELECT c.employee_id AS id, HOUR(${localTime('c.started_at', tz)}) AS hour, COUNT(*) AS n
    FROM calls c WHERE ${w.sql} AND c.employee_id IS NOT NULL AND c.started_at >= ? AND c.started_at < ? GROUP BY c.employee_id, hour`)
    .all(...w.params, from, to));
  const uw = scopeWhere(scope, { branch: 'u.branch_id', team: 'u.team_id', owner: 'u.id' });
  const people = (await db.prepare(`SELECT u.id, u.name, u.extension FROM users u WHERE ${uw.sql} AND u.is_active = 1 AND u.role IN ('employee','team_leader') ORDER BY u.name`).all(...uw.params));
  let outside = 0; let max = 0;
  const rows = people.map(p => {
    const counts = OFFICE_HOURS.map(h => cells.find(c => c.id === p.id && c.hour === h)?.n || 0);
    max = Math.max(max, ...counts);
    return { id: p.id, name: p.name, extension: p.extension, counts, total: counts.reduce((s, n) => s + n, 0) };
  });
  for (const c of cells) if (!OFFICE_HOURS.includes(c.hour) && people.some(p => p.id === c.id)) outside += c.n;
  return { hours: OFFICE_HOURS, rows, max, outsideHours: outside };
}

// ── 9. Customer mood ────────────────────────────────────────────────────────
/** Mood shares by branch (organisation view), by team (branch view), by person (team view) or own. */
export async function customerMood(scope, { from, to }) {
  const w = scopeWhere(scope, CALL_COLS);
  const by = scope.role === 'super_admin' && !scope.branchId ? 'branch' : scope.role === 'branch_admin' || scope.role === 'super_admin' ? 'team' : scope.role === 'team_leader' ? 'person' : 'self';
  const key = { branch: 'c.branch_id', team: 'c.team_id', person: 'c.employee_id', self: 'c.employee_id' }[by];
  const label = { branch: 'b.name', team: "COALESCE(t.name, 'No team')", person: 'u.name', self: 'u.name' }[by];
  const rows = (await getDb().prepare(`SELECT ${key} AS id, ${label} AS name,
      SUM(c.ai_sentiment = 'positive') AS pos, SUM(c.ai_sentiment = 'neutral') AS neu, SUM(c.ai_sentiment = 'negative') AS neg,
      AVG(CASE WHEN r.qa_status = 'done' THEN r.qa_score END) AS qa
    FROM calls c LEFT JOIN call_recordings r ON r.call_id = c.id
      LEFT JOIN branches b ON b.id = c.branch_id LEFT JOIN teams t ON t.id = c.team_id LEFT JOIN users u ON u.id = c.employee_id
    WHERE ${w.sql} AND c.started_at >= ? AND c.started_at < ? AND c.ai_sentiment IS NOT NULL
    GROUP BY ${key} ORDER BY name`).all(...w.params, from, to));
  return {
    by,
    rows: rows.map(r => {
      const n = (r.pos || 0) + (r.neu || 0) + (r.neg || 0);
      return { id: r.id, name: r.name, calls: n, positive: r.pos || 0, neutral: r.neu || 0, negative: r.neg || 0,
        positiveShare: pct(r.pos || 0, n), neutralShare: pct(r.neu || 0, n), negativeShare: pct(r.neg || 0, n), qaAvg: r.qa == null ? null : Math.round(r.qa) };
    }),
  };
}
