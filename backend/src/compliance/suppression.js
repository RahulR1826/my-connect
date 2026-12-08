// Phase 8: one Do Not Call (suppression) list, checked on the server before every outbound call.
//
// A number is suppressed when it has an active row in suppression_list, or when any lead with that number
// (in any branch) is marked Do Not Call. Numbers join the list automatically when a lead is marked DND (a
// database trigger covers manual edits, dispositions and ARIA), when a customer tells ARIA not to call, and
// when call consent is withdrawn. Anyone can add a number; only a Super Admin can remove one, with a reason.
//
// Enforced at: manual dialling (every provider), the Exotel client (Connect and AgentStream), Twilio call
// creation, ARIA campaign enqueue and dial, scheduled callbacks and ARIA phone calls.
// Not blocked: calls the customer makes to us (inbound). Answering a customer is always allowed.
import { getDb, nowIso } from '../db/index.js';
import { audit } from '../services/auditService.js';
import { normalizeNumber } from '../services/twilioService.js';
import { httpError } from '../utils/httpError.js';

export const SOURCES = { lead_dnd: 'Lead marked Do Not Call', aria: 'Customer asked ARIA', manual: 'Added by hand', consent_withdrawn: 'Consent withdrawn', disposition: 'Call outcome' };

const norm = phone => normalizeNumber(String(phone || '')) || null;

/** The reason a number must not be called, or null. Sync, so every call path can use it. */
export function suppressionFor(phone, db = getDb()) {
  const n = norm(phone);
  if (!n) return null;
  const row = db.prepare('SELECT phone, source, reason, created_at FROM suppression_list WHERE phone = ? AND removed_at IS NULL').get(n);
  if (row) return { phone: n, source: row.source, reason: row.reason || SOURCES[row.source] || 'On the Do Not Call list', since: row.created_at };
  const lead = db.prepare("SELECT id FROM leads WHERE phone = ? AND status = 'dnd' LIMIT 1").get(n);
  if (lead) return { phone: n, source: 'lead_dnd', reason: SOURCES.lead_dnd, since: null };
  return null;
}
export const isSuppressed = phone => Boolean(suppressionFor(phone));

/**
 * Throws 409 DND_BLOCKED when the number is suppressed, and records the blocked attempt in the audit log
 * (repeated attempts raise a compliance alert). `path` names the call path, e.g. manual, campaign, callback.
 */
export function assertCallable(phone, { path, req = null, user = null, branchId, entityId = null } = {}) {
  const hit = suppressionFor(phone);
  if (!hit) return;
  const actor = req || (user ? { user: { id: user.id, role: user.role, branchId: user.branch_id || user.branchId || null } } : null);
  audit(actor, 'compliance.dnd_blocked', { entity: 'phone', entityId: entityId || maskPhone(hit.phone), branchId, detail: { path, source: hit.source, phone: maskPhone(hit.phone) } });
  throw httpError(409, 'This number is on the Do Not Call list. The call was not placed.', 'DND_BLOCKED');
}

/** Adds (or re-activates) a number. Returns true when it was newly suppressed. */
export function suppress(phone, { source = 'manual', reason = null, leadId = null, branchId = null, userId = null } = {}, db = getDb()) {
  const n = norm(phone);
  if (!n) throw httpError(400, 'Enter a valid phone number');
  if (!SOURCES[source]) throw httpError(400, 'Unknown source');
  const before = db.prepare('SELECT removed_at FROM suppression_list WHERE phone = ?').get(n);
  db.prepare(`INSERT INTO suppression_list (phone, source, reason, lead_id, branch_id, added_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(phone) DO UPDATE SET source = excluded.source, reason = excluded.reason, lead_id = excluded.lead_id, branch_id = excluded.branch_id,
      added_by = excluded.added_by, created_at = excluded.created_at, removed_at = NULL, removed_by = NULL, removal_reason = NULL
    WHERE suppression_list.removed_at IS NOT NULL`).run(n, source, reason, leadId, branchId, userId, nowIso());
  return !before || Boolean(before.removed_at);
}

/** Super Admin only (checked by the route). A lead still marked DND keeps the number blocked. */
export function unsuppress(phone, { userId, reason }, db = getDb()) {
  const n = norm(phone);
  const why = String(reason || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (why.length < 5) throw httpError(400, 'Say why the number can be called again (for example, the customer gave written consent)');
  const row = db.prepare('SELECT * FROM suppression_list WHERE phone = ? AND removed_at IS NULL').get(n);
  if (!row) throw httpError(404, 'This number is not on the Do Not Call list');
  const dndLead = db.prepare("SELECT name FROM leads WHERE phone = ? AND status = 'dnd' LIMIT 1").get(n);
  if (dndLead) throw httpError(409, `A lead with this number (${dndLead.name}) is still marked Do Not Call. Reopen that lead first.`, 'LEAD_STILL_DND');
  db.prepare('UPDATE suppression_list SET removed_at = ?, removed_by = ?, removal_reason = ? WHERE phone = ?').run(nowIso(), userId, why, n);
  return { phone: n, previousSource: row.source };
}

/** The list, newest first. Branch Admins see their own branch's entries and central ones (no branch). */
export function listSuppressed(scope, { q, includeRemoved = false, limit = 200 } = {}) {
  const where = []; const args = [];
  if (!includeRemoved) where.push('s.removed_at IS NULL');
  if (scope.role !== 'super_admin') { where.push('(s.branch_id IS NULL OR s.branch_id = ?)'); args.push(scope.branchId); }
  else if (scope.branchId) { where.push('(s.branch_id IS NULL OR s.branch_id = ?)'); args.push(scope.branchId); }
  if (q) { where.push('(s.phone LIKE ? OR l.name LIKE ?)'); args.push(`%${q}%`, `%${q}%`); }
  const rows = getDb().prepare(`SELECT s.*, l.name AS lead_name, b.name AS branch_name, ua.name AS added_by_name, ur.name AS removed_by_name
    FROM suppression_list s LEFT JOIN leads l ON l.id = s.lead_id LEFT JOIN branches b ON b.id = s.branch_id
    LEFT JOIN users ua ON ua.id = s.added_by LEFT JOIN users ur ON ur.id = s.removed_by
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY COALESCE(s.removed_at, s.created_at) DESC LIMIT ?`).all(...args, Math.min(Math.max(Number(limit) || 200, 1), 1000));
  return rows.map(r => ({
    phone: r.phone, source: r.source, sourceLabel: SOURCES[r.source] || r.source, reason: r.reason,
    leadId: r.lead_id, leadName: r.lead_name, branchName: r.branch_name, addedBy: r.added_by_name, createdAt: r.created_at,
    removedAt: r.removed_at, removedBy: r.removed_by_name, removalReason: r.removal_reason,
  }));
}

export const maskPhone = p => (p && p.length > 6 ? `${p.slice(0, p.length - 6)}••••${p.slice(-2)}` : p);
