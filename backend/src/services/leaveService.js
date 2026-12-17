// "On leave": while someone is away their customers stay theirs, but calls go to a backup with the customer brief.
//  - Nobody on leave is offered a call (routing checks onLeave()).
//  - A customer whose owner is on leave goes first to the owner's team leader (the backup), then the usual queue.
//  - When the leave ends (the person ends it, or the date passes) they get one bell notification listing the
//    customers who called while they were away.
import { getDb, nowIso } from '../db/index.js';
import { httpError } from '../utils/httpError.js';
import { logger } from '../utils/logger.js';
import { onLeave } from './customerBriefService.js';

export { onLeave };

const MAX_DAYS = 60;
const todayIst = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

/** The person who covers an owner's customers: their team leader, if the owner is an employee with one who is not away. */
export async function backupFor(owner, db = getDb()) {
  if (!owner || owner.role !== 'employee' || !owner.team_id) return null;
  const rows = await db.prepare(`SELECT * FROM users WHERE team_id = ? AND branch_id = ? AND role = 'team_leader' AND is_active = 1 AND id <> ?
    ORDER BY CAST(extension AS SIGNED)`).all(owner.team_id, owner.branch_id, owner.id);
  return rows.find(u => !onLeave(u)) || null;
}

/**
 * Start (or change) leave until the end of `untilDate` (YYYY-MM-DD, India time). Sets the person offline.
 * Refused during a call, so nobody is cut off.
 */
export async function startLeave(userId, untilDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(untilDate || ''))) throw httpError(400, 'Choose the last day of your leave');
  const today = todayIst();
  if (untilDate < today) throw httpError(400, 'The last day of leave cannot be in the past');
  const days = (Date.parse(untilDate) - Date.parse(today)) / 86400000;
  if (days > MAX_DAYS) throw httpError(400, `Leave can be set at most ${MAX_DAYS} days ahead`);
  const db = getDb();
  const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!u) throw httpError(404, 'User not found');
  if (['ringing', 'on_call', 'wrap_up'].includes(u.agent_status)) throw httpError(409, 'Finish your current call, and save its outcome, before going on leave');
  const until = new Date(`${untilDate}T23:59:59.999+05:30`).toISOString();
  await db.prepare("UPDATE users SET leave_from = COALESCE(leave_from, ?), leave_until = ?, agent_status = 'offline' WHERE id = ?").run(nowIso(), until, userId);
  return { leaveUntil: until, backup: (await backupFor(u, db))?.name || null };
}

/** End leave now. Tells the person which of their customers called while they were away. */
export async function endLeave(userId) {
  const db = getDb();
  const u = await db.prepare('SELECT id, leave_from FROM users WHERE id = ?').get(userId);
  if (!u?.leave_from) { await db.prepare('UPDATE users SET leave_until = NULL WHERE id = ?').run(userId); return { called: 0 }; }
  await db.prepare('UPDATE users SET leave_from = NULL, leave_until = NULL WHERE id = ?').run(userId);
  const rows = await db.prepare(`SELECT l.id, l.name, COUNT(*) AS n FROM calls c JOIN leads l ON l.id = c.lead_id
    WHERE l.assigned_to = ? AND c.started_at >= ? AND (c.employee_id IS NULL OR c.employee_id <> ?)
    GROUP BY l.id, l.name ORDER BY MAX(c.started_at) DESC`).all(userId, u.leave_from, userId);
  if (rows.length) {
    try {
      const { notify } = await import('./notificationService.js');
      const names = rows.slice(0, 3).map(r => r.name).join(', ') + (rows.length > 3 ? ` and ${rows.length - 3} more` : '');
      await notify(userId, {
        kind: 'welcome_back',
        title: rows.length === 1 ? 'While you were away, 1 of your customers called' : `While you were away, ${rows.length} of your customers called`,
        body: `${names}. Open each customer to read their brief before you call back.`,
        link: rows.length === 1 ? `/leads/${rows[0].id}` : '/leads',
        dedupeKey: `welcome_back:${userId}:${u.leave_from}`,
      });
    } catch (e) { logger.warn(`Welcome-back notification failed for ${userId}: ${e.message}`); }
  }
  return { called: rows.length };
}

/** Ends leave for everyone whose last day has passed. Runs every minute from server.js. */
export async function sweepLeave(now = Date.now()) {
  const rows = await getDb().prepare('SELECT id, leave_until FROM users WHERE leave_until IS NOT NULL').all();
  let ended = 0;
  for (const r of rows) if (Date.parse(r.leave_until) <= now) { await endLeave(r.id); ended++; }
  return ended;
}
