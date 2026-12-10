// Phase 8: Compliance Centre API. Super Admin sees every branch; Branch Admin sees their own branch.
// Anyone signed in can check a number and add one to the Do Not Call list (adding is always safe);
// only a Super Admin can take a number off it, change the policy or remove old recordings.
import { Router } from 'express';
import { requireRole } from '../auth/index.js';
import { findVisibleLead } from '../repositories/leadRepository.js';
import { audit } from '../services/auditService.js';
import { normalizeNumber } from '../services/twilioService.js';
import { listSuppressed, maskPhone, suppress, suppressionFor, unsuppress } from '../compliance/suppression.js';
import { consentHistory, consentState, CONSENT_SOURCES, getPolicy, PURPOSES, recordConsent, updatePolicy } from '../compliance/policy.js';
import { acknowledgeAlert, auditCsv, auditRows, computeAlerts, reviewCall, reviewQueue, SENSITIVE_ACTIONS } from '../compliance/monitoring.js';
import { retentionPreview, runRetention } from '../compliance/retention.js';
import { getDb } from '../db/index.js';
import { handle, httpError } from '../utils/httpError.js';
import { isoDate, oneOf, text } from '../utils/validate.js';

const router = Router();
const ADMINS = ['super_admin', 'branch_admin'];
const phoneOf = v => {
  const n = normalizeNumber(String(v || ''));
  if (!n) throw httpError(400, 'Enter a valid phone number');
  return n;
};

// ── Overview ─────────────────────────────────────────────────────────────────
router.get('/compliance/overview', requireRole(...ADMINS), handle(async (req, res) => {
  const db = getDb();
  const own = req.scope.role === 'super_admin' && !req.scope.branchId ? { sql: '1 = 1', params: [] } : { sql: '(branch_id IS NULL OR branch_id = ?)', params: [req.scope.branchId] };
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const alerts = (await computeAlerts(req.scope));
  const policy = (await getPolicy());
  res.json({
    suppressed: (await db.prepare(`SELECT COUNT(*) n FROM suppression_list WHERE removed_at IS NULL AND ${own.sql}`).get(...own.params)).n,
    blockedAttempts30d: (await db.prepare(`SELECT COUNT(*) n FROM audit_events WHERE action = 'compliance.dnd_blocked' AND created_at >= ? AND ${own.sql}`).get(since, ...own.params)).n,
    consents30d: (await db.prepare(`SELECT COUNT(*) n FROM consents WHERE created_at >= ? AND ${own.sql}`).get(since, ...own.params)).n,
    openReviews: (await reviewQueue(req.scope, { status: 'open', limit: 500 })).length,
    alerts: { active: alerts.filter(a => !a.acknowledged).length, acknowledged: alerts.filter(a => a.acknowledged).length },
    policy,
    canEdit: req.scope.role === 'super_admin',
  });
}));

// ── Alerts ───────────────────────────────────────────────────────────────────
router.get('/compliance/alerts', requireRole(...ADMINS), handle(async (req, res) => res.json({ alerts: (await computeAlerts(req.scope)) })));
router.post('/compliance/alerts/ack', requireRole(...ADMINS), handle(async (req, res) => {
  const key = text(req.body?.key, 'Alert', { required: true, max: 120 });
  const alert = (await acknowledgeAlert(req.scope, key, req.body?.note, req.user.id));
  (await audit(req, 'compliance.alert_acknowledged', { entity: 'alert', entityId: key, detail: { type: alert.type, title: alert.title } }));
  res.json({ ok: true });
}));

// ── Do Not Call list ─────────────────────────────────────────────────────────
router.get('/compliance/suppression', requireRole(...ADMINS), handle(async (req, res) => {
  res.json({ entries: (await listSuppressed(req.scope, { q: text(req.query.q, 'Search', { max: 40 }), includeRemoved: req.query.includeRemoved === 'true' })) });
}));
router.get('/compliance/suppression/check', handle(async (req, res) => {
  const hit = (await suppressionFor(phoneOf(req.query.phone)));
  res.json({ suppressed: Boolean(hit), reason: hit?.reason || null, since: hit?.since || null });
}));
router.post('/compliance/suppression', handle(async (req, res) => {
  const b = req.body || {};
  let lead = null;
  if (b.leadId) lead = (await findVisibleLead(req.scope, String(b.leadId)));
  const n = phoneOf(b.phone || lead?.phone);
  const reason = text(b.reason, 'Reason', { max: 300 }) || 'Customer asked not to be called';
  const added = (await suppress(n, { source: 'manual', reason, leadId: lead?.id || null, branchId: lead?.branch_id || req.user.branchId || null, userId: req.user.id }));
  (await audit(req, 'compliance.dnd_added', { entity: 'phone', entityId: maskPhone(n), branchId: lead?.branch_id, detail: { reason, lead: lead?.name || null } }));
  res.status(added ? 201 : 200).json({ phone: n, added, alreadyListed: !added });
}));
router.post('/compliance/suppression/remove', requireRole('super_admin'), handle(async (req, res) => {
  const n = phoneOf(req.body?.phone);
  const r = (await unsuppress(n, { userId: req.user.id, reason: req.body?.reason }));
  (await audit(req, 'compliance.dnd_removed', { entity: 'phone', entityId: maskPhone(n), branchId: null, detail: { previousSource: r.previousSource, reason: String(req.body.reason).slice(0, 300) } }));
  res.json({ ok: true });
}));

// ── Consent ──────────────────────────────────────────────────────────────────
router.get('/compliance/consents', handle(async (req, res) => {
  const q = req.query;
  if (q.leadId) {
    const lead = (await findVisibleLead(req.scope, String(q.leadId)));
    return res.json({ state: (await consentState(lead.phone)), history: (await consentHistory({ phone: lead.phone, scope: req.scope })), purposes: PURPOSES, sources: CONSENT_SOURCES, suppression: (await suppressionFor(lead.phone)) });
  }
  if (!['super_admin', 'branch_admin'].includes(req.user.role)) throw httpError(403, 'Only administrators can see all consent records');
  const phone = q.phone ? phoneOf(q.phone) : null;
  res.json({ state: phone ? (await consentState(phone)) : null, history: (await consentHistory({ phone, scope: req.scope })), purposes: PURPOSES, sources: CONSENT_SOURCES });
}));
router.post('/compliance/consents', handle(async (req, res) => {
  const b = req.body || {};
  let lead = null;
  if (b.leadId) lead = (await findVisibleLead(req.scope, String(b.leadId)));
  else if (!['super_admin', 'branch_admin'].includes(req.user.role)) throw httpError(403, 'Record consent from the lead page');
  const r = (await recordConsent({ phone: b.phone, lead, purpose: b.purpose, status: b.status, source: b.source, evidence: b.evidence, capturedAt: b.capturedAt }, req.user));
  (await audit(req, 'compliance.consent_recorded', { entity: lead ? 'lead' : 'phone', entityId: lead?.id || maskPhone(r.phone), branchId: lead?.branch_id, detail: { purpose: r.purpose, status: r.status, source: b.source, addedToDnd: r.suppressed } }));
  res.status(201).json(r);
}));

// ── ARIA compliance review queue ─────────────────────────────────────────────
router.get('/compliance/reviews', requireRole(...ADMINS), handle(async (req, res) => {
  const status = oneOf(req.query.status, 'status', ['open', 'reviewed', 'all'], { fallback: 'open' });
  res.json({ calls: (await reviewQueue(req.scope, { status })) });
}));
router.post('/compliance/reviews/:callId', requireRole(...ADMINS), handle(async (req, res) => {
  const call = (await reviewCall(req.scope, req.params.callId, { outcome: req.body?.outcome, note: req.body?.note }, req.user.id));
  (await audit(req, 'compliance.call_reviewed', { entity: 'call', entityId: call.id, branchId: call.branch_id, detail: { outcome: req.body.outcome } }));
  res.json({ ok: true });
}));

// ── Access log and audit export ──────────────────────────────────────────────
router.get('/compliance/access-log', requireRole(...ADMINS), handle(async (req, res) => {
  const action = req.query.action ? oneOf(req.query.action, 'action', SENSITIVE_ACTIONS) : null;
  const rows = (await auditRows(req.scope, { from: isoDate(req.query.from, 'from'), to: isoDate(req.query.to, 'to'), actions: action ? [action] : SENSITIVE_ACTIONS, limit: 300 }));
  res.json({
    actions: SENSITIVE_ACTIONS,
    events: rows.map(r => ({ id: r.id, action: r.action, actorName: r.actor_name, actorRole: r.actor_role, branchName: r.branch_name, entity: r.entity, entityId: r.entity_id, detail: safeJson(r.detail), ip: r.ip, createdAt: r.created_at })),
  });
}));
router.get('/compliance/audit.csv', requireRole(...ADMINS), handle(async (req, res) => {
  const to = isoDate(req.query.to, 'to') || new Date().toISOString();
  const from = isoDate(req.query.from, 'from') || new Date(Date.parse(to) - 30 * 86400000).toISOString();
  if (Date.parse(to) - Date.parse(from) > 366 * 86400000) throw httpError(400, 'Export at most one year at a time');
  const rows = (await auditRows(req.scope, { from, to, limit: 50000 }));
  (await audit(req, 'audit.exported', { entity: 'audit', entityId: null, detail: { from, to, rows: rows.length } }));
  res.set('Cache-Control', 'private, no-store');
  res.attachment(`myconnect-audit-${from.slice(0, 10)}-to-${to.slice(0, 10)}.csv`);
  res.type('text/csv').send(`﻿${auditCsv(rows)}`);
}));

// ── Policy and retention ─────────────────────────────────────────────────────
router.get('/compliance/policy', requireRole(...ADMINS), handle(async (req, res) => res.json({ policy: (await getPolicy()), canEdit: req.user.role === 'super_admin' })));
router.put('/compliance/policy', requireRole('super_admin'), handle(async (req, res) => {
  const { policy, changed } = (await updatePolicy(req.body, req.user.id));
  if (changed.length) (await audit(req, 'compliance.policy_updated', { entity: 'compliance_policy', entityId: 'policy', branchId: null, detail: Object.fromEntries(changed.map(k => [k, policy[k]])) }));
  res.json({ policy, changed });
}));
router.get('/compliance/retention/preview', requireRole('super_admin'), handle(async (req, res) => res.json((await retentionPreview()))));
router.post('/compliance/retention/run', requireRole('super_admin'), handle(async (req, res) => {
  if (req.body?.confirm !== true) throw httpError(400, 'Confirm the removal first');
  const p = (await getPolicy());
  if (!p.retention.recordingDays && !p.retention.transcriptDays) throw httpError(409, 'Set how many days to keep recordings or transcripts first');
  res.json((await runRetention(req)));
}));

const safeJson = s => { if (!s) return null; try { return JSON.parse(s); } catch { return s; } };

export default router;
