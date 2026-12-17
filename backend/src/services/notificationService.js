// Notification inbox: what each person has been told, kept until they read it.
//
// It records events the app already produces (leads assigned, follow-ups coming due, missed incoming
// calls). It does not change routing, assignment or follow-up rules. Writing is best-effort: a failure
// is logged and never breaks the action that caused it. Each person only ever reads their own inbox.
import { getDb, newId, nowIso } from '../db/index.js';
import { ignoreDuplicate } from '../db/index.js';
import { toUser } from '../telephony/hub.js';
import { logger } from '../utils/logger.js';

const KEEP_DAYS = 60;
const MAX_LIST = 50;

const mapNotification = r => ({
  id: r.id, kind: r.kind, title: r.title, body: r.body || null, link: r.link || null, read: Boolean(r.read_at), createdAt: r.created_at,
});

/**
 * Adds one notification. `dedupeKey` (optional) makes repeats a no-op, so sweeps can run often and on
 * several servers. Returns the notification, or null when it was a duplicate or could not be saved.
 */
export async function notify(userId, { kind, title, body = null, link = null, dedupeKey = null }) {
  if (!userId || !kind || !title) return null;
  try {
    const row = { id: newId(), user_id: userId, kind, title: title.slice(0, 120), body: body ? body.slice(0, 300) : null, link, read_at: null, created_at: nowIso() };
    const r = await ignoreDuplicate(getDb().prepare(`INSERT INTO notifications (id, user_id, kind, title, body, link, dedupe_key, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(row.id, userId, kind, row.title, row.body, link, dedupeKey, row.created_at));
    if (!r.changes) return null;
    const n = mapNotification(row);
    toUser(userId, 'notification:new', { notification: n });
    return n;
  } catch (e) {
    logger.warn(`Notification not saved: ${e.message}`);
    return null;
  }
}

export async function listFor(userId, { limit = 30 } = {}) {
  const db = getDb();
  const rows = await db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?').all(userId, Math.min(MAX_LIST, Math.max(1, limit)));
  const { n } = await db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL').get(userId);
  return { notifications: rows.map(mapNotification), unread: Number(n) || 0 };
}

/** Marks one of the user's own notifications read. Someone else's id simply matches nothing. */
export async function markRead(userId, id) {
  const r = await getDb().prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL').run(nowIso(), id, userId);
  return r.changes > 0;
}

export async function markAllRead(userId) {
  const r = await getDb().prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(nowIso(), userId);
  return r.changes;
}

/** After an assignment or distribution: one "new leads for you" note per person. Resolves once saved; never throws. */
export async function notifyLeadsAssigned(counts) {
  await Promise.all([...counts].filter(([, n]) => n > 0).map(([userId, n]) =>
    notify(userId, { kind: 'leads_assigned', title: n === 1 ? 'A new lead for you' : `${n} new leads for you`, body: `${n} lead${n === 1 ? ' was' : 's were'} assigned to you.`, link: '/leads' }).catch(() => {})));
}

/**
 * Runs every minute. Adds, once each:
 *  - follow-ups due in the next 10 minutes (or up to an hour late), for the person who calls;
 *  - incoming calls that were missed in the last two hours, for the person they rang, or the branch
 *    admins when nobody was rung.
 * Also deletes notifications older than 60 days.
 */
export async function sweepNotifications(now = Date.now()) {
  const db = getDb();
  let added = 0;
  const followUps = await db.prepare(`SELECT f.id, f.lead_id, f.employee_id, f.purpose, l.name AS lead_name FROM follow_ups f JOIN leads l ON l.id = f.lead_id
    WHERE f.status = 'pending' AND f.employee_id IS NOT NULL AND l.status <> 'dnd' AND f.scheduled_at <= ? AND f.scheduled_at >= ?
    ORDER BY f.scheduled_at LIMIT 200`).all(new Date(now + 10 * 60000).toISOString(), new Date(now - 60 * 60000).toISOString());
  for (const f of followUps) {
    const n = await notify(f.employee_id, {
      kind: 'follow_up_due', title: `Follow-up due: ${f.lead_name}`, body: f.purpose ? String(f.purpose).slice(0, 200) : 'A follow-up call is due now.',
      link: `/leads/${f.lead_id}`, dedupeKey: `follow_up_due:${f.id}`,
    });
    if (n) added++;
  }

  const missed = await db.prepare(`SELECT c.id, c.branch_id, c.employee_id, c.customer_phone, c.lead_id, l.name AS lead_name FROM calls c LEFT JOIN leads l ON l.id = c.lead_id
    WHERE c.direction = 'inbound' AND c.status = 'missed' AND c.started_at >= ? ORDER BY c.started_at LIMIT 200`).all(new Date(now - 2 * 3600000).toISOString());
  for (const c of missed) {
    let recipients = c.employee_id ? [c.employee_id] : [];
    if (!recipients.length && c.branch_id) {
      recipients = (await db.prepare("SELECT id FROM users WHERE branch_id = ? AND role = 'branch_admin' AND is_active = 1").all(c.branch_id)).map(r => r.id);
    }
    const who = c.lead_name || c.customer_phone || 'a customer';
    for (const userId of recipients) {
      const n = await notify(userId, {
        kind: 'missed_call', title: `Missed call from ${who}`, body: 'Call them back from the lead, or from Calls.',
        link: c.lead_id ? `/leads/${c.lead_id}` : '/calls', dedupeKey: `missed_call:${c.id}:${userId}`,
      });
      if (n) added++;
    }
  }

  await db.prepare('DELETE FROM notifications WHERE created_at < ?').run(new Date(now - KEEP_DAYS * 86400000).toISOString());
  return added;
}
