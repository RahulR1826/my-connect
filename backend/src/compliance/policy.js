// Phase 8: compliance policy (Super Admin) and consent records.
//
// The policy is stored as one JSON row. Defaults change nothing about how calls behave today: no recording
// notice, recordings kept until removed by hand, campaigns not limited to consented numbers.
// MY CONNECT stores what the business decides; whether a setting meets TRAI / DLT or DPDP rules must be
// confirmed by the business and its advisers. Nothing here is legal advice.
import { getDb, newId, nowIso, tx } from '../db/index.js';
import { normalizeNumber } from '../services/twilioService.js';
import { httpError } from '../utils/httpError.js';
import { suppress } from './suppression.js';

export const DEFAULT_POLICY = Object.freeze({
  recordingNotice: { enabled: false, text: 'This call may be recorded for quality and training.' },
  retention: { recordingDays: null, transcriptDays: null, autoPurge: false },
  consent: { requireForCampaigns: false },
  alerts: { dndAttemptsPerDay: 3, failedLoginsPerHour: 5, recordingPlaysPerHour: 30, providerFailuresPerHour: 5, volumeSpikeFactor: 3 },
});

const clone = o => JSON.parse(JSON.stringify(o));

export async function getPolicy(db = getDb()) {
  const row = (await db.prepare("SELECT data, updated_at FROM compliance_settings WHERE id = 'policy'").get());
  const saved = row ? JSON.parse(row.data) : {};
  const p = clone(DEFAULT_POLICY);
  for (const k of Object.keys(p)) Object.assign(p[k], saved[k] || {});
  return { ...p, updatedAt: row?.updated_at || null };
}

const intOrNull = (v, label, lo, hi) => {
  if (v === null || v === '' || v === undefined) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw httpError(400, `${label} must be a whole number from ${lo} to ${hi}, or empty`);
  return n;
};
const intIn = (v, label, lo, hi) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw httpError(400, `${label} must be a whole number from ${lo} to ${hi}`);
  return n;
};

/** Validates a partial update and saves the whole policy. Returns { policy, changed: [section names] }. */
export async function updatePolicy(input, userId) {
  const cur = (await getPolicy());
  const next = clone({ recordingNotice: cur.recordingNotice, retention: cur.retention, consent: cur.consent, alerts: cur.alerts });
  const b = input || {};
  for (const k of Object.keys(b)) if (!(k in next)) throw httpError(400, `Unknown setting: ${k}`);
  if (b.recordingNotice) {
    if (b.recordingNotice.enabled !== undefined) next.recordingNotice.enabled = Boolean(b.recordingNotice.enabled);
    if (b.recordingNotice.text !== undefined) {
      const t = String(b.recordingNotice.text || '').replace(/\s+/g, ' ').trim();
      if (t.length < 10 || t.length > 200) throw httpError(400, 'The recording notice must be 10 to 200 characters');
      next.recordingNotice.text = t;
    }
  }
  if (b.retention) {
    if (b.retention.recordingDays !== undefined) next.retention.recordingDays = intOrNull(b.retention.recordingDays, 'Days to keep recordings', 7, 3650);
    if (b.retention.transcriptDays !== undefined) next.retention.transcriptDays = intOrNull(b.retention.transcriptDays, 'Days to keep transcripts', 7, 3650);
    if (b.retention.autoPurge !== undefined) next.retention.autoPurge = Boolean(b.retention.autoPurge);
    if (next.retention.autoPurge && !next.retention.recordingDays && !next.retention.transcriptDays) throw httpError(400, 'Set how many days to keep recordings or transcripts before turning on automatic removal');
  }
  if (b.consent && b.consent.requireForCampaigns !== undefined) next.consent.requireForCampaigns = Boolean(b.consent.requireForCampaigns);
  if (b.alerts) {
    const a = b.alerts; const lim = { dndAttemptsPerDay: [1, 100], failedLoginsPerHour: [2, 500], recordingPlaysPerHour: [5, 1000], providerFailuresPerHour: [2, 500], volumeSpikeFactor: [2, 20] };
    for (const [k, [lo, hi]] of Object.entries(lim)) if (a[k] !== undefined) next.alerts[k] = intIn(a[k], k, lo, hi);
  }
  const changed = Object.keys(next).filter(k => JSON.stringify(next[k]) !== JSON.stringify(cur[k]));
  (await getDb().prepare(`INSERT INTO compliance_settings (id, data, updated_by, updated_at) VALUES ('policy', ?, ?, ?)
    AS new ON DUPLICATE KEY UPDATE data = new.data, updated_by = new.updated_by, updated_at = new.updated_at`).run(JSON.stringify(next), userId, nowIso()));
  return { policy: (await getPolicy()), changed };
}

/** The spoken recording notice for ARIA's greeting, or '' when switched off. */
export async function recordingNoticeText() {
  try { const p = (await getPolicy()); return p.recordingNotice.enabled ? p.recordingNotice.text : ''; } catch { return ''; }
}

// ── Consent ──────────────────────────────────────────────────────────────────────────────────────────────
export const PURPOSES = { calls: 'Sales and service calls', recording: 'Call recording', marketing: 'Marketing messages' };
export const CONSENT_SOURCES = { verbal_on_call: 'Said yes on a call', web_form: 'Web form', written: 'Signed form or email', imported: 'Imported list', other: 'Other' };

/** Records consent given or withdrawn. Withdrawing consent to calls puts the number on the Do Not Call list. */
export async function recordConsent({ phone, lead = null, purpose, status, source, evidence, capturedAt }, user) {
  const n = normalizeNumber(String(phone || lead?.phone || ''));
  if (!n) throw httpError(400, 'Enter a valid phone number');
  if (!PURPOSES[purpose]) throw httpError(400, 'Choose what the consent is for');
  if (!['granted', 'withdrawn'].includes(status)) throw httpError(400, 'Choose given or withdrawn');
  if (!CONSENT_SOURCES[source]) throw httpError(400, 'Choose how the consent was captured');
  const at = capturedAt ? new Date(capturedAt) : new Date();
  if (Number.isNaN(at.getTime()) || at.getTime() > Date.now() + 5 * 60000) throw httpError(400, 'The capture time cannot be in the future');
  const ev = evidence ? String(evidence).replace(/\s+/g, ' ').trim().slice(0, 300) : null;
  const db = getDb();
  const id = newId();
  let suppressed = false;
  await tx(async () => {
    (await db.prepare(`INSERT INTO consents (id, phone, lead_id, branch_id, purpose, status, source, evidence, captured_at, recorded_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, n, lead?.id || null, lead?.branch_id || user.branchId || null, purpose, status, source, ev, at.toISOString(), user.id, nowIso()));
    if (purpose === 'calls' && status === 'withdrawn') {
      suppressed = (await suppress(n, { source: 'consent_withdrawn', reason: 'Customer withdrew consent to calls', leadId: lead?.id || null, branchId: lead?.branch_id || null, userId: user.id }, db));
    }
  });
  return { id, phone: n, purpose, status, suppressed };
}

/** Latest status per purpose for a number: { calls: 'granted' | 'withdrawn' | null, ... }. */
export async function consentState(phone, db = getDb()) {
  const n = normalizeNumber(String(phone || ''));
  const out = Object.fromEntries(Object.keys(PURPOSES).map(k => [k, null]));
  if (!n) return out;
  for (const r of (await db.prepare(`SELECT purpose, status FROM consents c1 WHERE phone = ? AND captured_at = (
      SELECT MAX(captured_at) FROM consents c2 WHERE c2.phone = c1.phone AND c2.purpose = c1.purpose)`).all(n))) out[r.purpose] = r.status;
  return out;
}
export const hasCallConsent = async phone => (await consentState(phone)).calls === 'granted';

export async function consentHistory({ phone, leadId, scope, limit = 100 }) {
  const where = []; const args = [];
  if (phone) { where.push('c.phone = ?'); args.push(normalizeNumber(String(phone)) || phone); }
  if (leadId) { where.push('c.lead_id = ?'); args.push(leadId); }
  if (scope && scope.role !== 'super_admin') { where.push('(c.branch_id IS NULL OR c.branch_id = ?)'); args.push(scope.branchId); }
  else if (scope?.branchId) { where.push('(c.branch_id IS NULL OR c.branch_id = ?)'); args.push(scope.branchId); }
  return (await getDb().prepare(`SELECT c.*, l.name AS lead_name, u.name AS recorded_by_name FROM consents c LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN users u ON u.id = c.recorded_by
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.captured_at DESC LIMIT ?`).all(...args, Math.min(Math.max(Number(limit) || 100, 1), 500)))
    .map(r => ({ id: r.id, phone: r.phone, leadId: r.lead_id, leadName: r.lead_name, purpose: r.purpose, purposeLabel: PURPOSES[r.purpose], status: r.status,
      source: r.source, sourceLabel: CONSENT_SOURCES[r.source], evidence: r.evidence, capturedAt: r.captured_at, recordedBy: r.recorded_by_name }));
}
