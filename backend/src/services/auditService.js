// Security audit trail: who did what, in which branch, from where.
import { getDb, newId } from '../db/index.js';

export async function audit(req, action, { entity = null, entityId = null, branchId, detail = null } = {}) {
  const user = req?.user || null;
  try {
    (await getDb().prepare(`INSERT INTO audit_events (id, actor_id, actor_role, branch_id, action, entity, entity_id, detail, ip)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      newId(), user?.id || null, user?.role || null,
      branchId === undefined ? (user?.branchId || null) : branchId,
      action, entity, entityId, detail == null ? null : (typeof detail === 'string' ? detail : JSON.stringify(detail)),
      req?.ip || null,
    ));
  } catch (e) {
    // Auditing must never break the request it describes.
    console.error('[audit] failed:', e.message);
  }
}
