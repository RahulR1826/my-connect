// Calls, dispositions and recordings.
//
// Rule 8: a human call that ends is 'awaiting_disposition' until its employee submits one.
// Rule 9: the disposition writes the call outcome, lead status, timeline and follow-up into the CRM.
// Rules 5–7: every answered call gets a recording; only administrators can play it.
import { getDb, newId, nowIso, tx } from '../db/index.js';
import { putRecording, recordingSize } from '../storage/recordings.js';
import { isAdmin, scopeWhere } from '../auth/scope.js';
import { httpError, notFound } from '../utils/httpError.js';
import { DISPOSITION_VALUES, dispositionByValue, nextLeadStatus } from '../domain/dispositions.js';
import { addInteraction, recomputeNextFollowUp } from './leadRepository.js';
import { recordCopilotDecision } from '../ai/callIntelligence.js';
import { syncLeadDnd } from '../compliance/suppression.js';

export const CALL_COLS = { branch: 'c.branch_id', team: 'c.team_id', owner: 'c.employee_id' };
const CLOSED = ['converted', 'lost', 'dnd'];

const SELECT = `SELECT c.*, l.name AS lead_name, l.company AS lead_company, l.status AS lead_status, l.priority AS lead_priority,
    u.name AS employee_name, b.name AS branch_name, b.code AS branch_code,
    r.id AS recording_id, r.source AS recording_source, r.duration_sec AS recording_duration, r.size_bytes AS recording_size, r.qa_status, r.qa_score, r.qa_review_status, r.purged_at AS recording_purged_at
  FROM calls c
  LEFT JOIN leads l ON l.id = c.lead_id
  LEFT JOIN users u ON u.id = c.employee_id
  LEFT JOIN branches b ON b.id = c.branch_id
  LEFT JOIN call_recordings r ON r.call_id = c.id`;

/** Public shape of a call. Recording details only for administrators (Rule 6). */
export function mapCall(r, { admin = false } = {}) {
  if (!r) return null;
  const out = {
    id: r.id, direction: r.direction, mode: r.mode, provider: r.provider, status: r.status,
    dispositionStatus: r.disposition_status, disposition: r.disposition, dispositionNotes: r.disposition_notes,
    suggestedDisposition: r.ai_suggested_disposition || null,
    customerPhone: r.customer_phone, centralNumber: r.central_number_used,
    leadId: r.lead_id, leadName: r.lead_name || null, leadCompany: r.lead_company || null, leadStatus: r.lead_status || null, leadPriority: r.lead_priority || null,
    branchId: r.branch_id, branchName: r.branch_name || null, branchCode: r.branch_code || null, teamId: r.team_id,
    employeeId: r.employee_id, employeeName: r.employee_name || null, extension: r.extension, dialedExtension: r.dialed_extension,
    menuKey: r.menu_key || null, menuLabel: r.menu_label || null,
    durationSec: r.duration_sec, ringSec: r.ring_sec, transferredFromCallId: r.transferred_from_call_id,
    aiSummary: r.ai_summary || null, aiSentiment: r.ai_sentiment || null,
    qa: r.qa_status ? { status: r.qa_status, score: r.qa_score ?? null, reviewStatus: r.qa_review_status || 'unreviewed' } : null,
    startedAt: r.started_at, answeredAt: r.answered_at, endedAt: r.ended_at,
    endReason: r.end_reason || null, providerError: r.provider_error || null,
  };
  if (admin) out.recordingStatus = r.recording_status || 'none';
  if (admin) out.recording = r.recording_id && r.recording_source !== 'transcript' && !r.recording_purged_at ? { id: r.recording_id, durationSec: r.recording_duration, sizeBytes: r.recording_size, qaStatus: r.qa_status, qaScore: r.qa_score } : null;
  return out;
}

/** Internal read (no scope): used by the live call engine for events sent to the people on the call. */
export async function callView(id, db = getDb()) {
  return mapCall((await db.prepare(`${SELECT} WHERE c.id = ?`).get(id)));
}

export async function listCalls(scope, f = {}, { pageSize = 25, offset = 0 } = {}) {
  const w = scopeWhere(scope, CALL_COLS);
  const where = [w.sql]; const params = [...w.params];
  if (f.direction) { where.push('c.direction = ?'); params.push(f.direction); }
  if (f.status) { where.push('c.status = ?'); params.push(f.status); }
  if (f.employeeId) { where.push('c.employee_id = ?'); params.push(f.employeeId); }
  if (f.leadId) { where.push('c.lead_id = ?'); params.push(f.leadId); }
  if (f.disposition) { where.push('c.disposition = ?'); params.push(f.disposition); }
  if (f.from) { where.push('c.started_at >= ?'); params.push(f.from); }
  if (f.to) { where.push('c.started_at < ?'); params.push(f.to); }
  if (f.recorded) where.push("r.id IS NOT NULL AND r.source = 'audio'");
  if (f.q) {
    where.push('(l.name LIKE ? OR c.customer_phone LIKE ? OR u.name LIKE ? OR c.extension = ?)');
    const like = `%${f.q.replace(/[%_]/g, '')}%`;
    params.push(like, like, like, f.q);
  }
  const db = getDb();
  const sql = where.join(' AND ');
  const total = (await db.prepare(`SELECT COUNT(*) AS n FROM calls c LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN users u ON u.id = c.employee_id LEFT JOIN call_recordings r ON r.call_id = c.id WHERE ${sql}`).get(...params)).n;
  const rows = (await db.prepare(`${SELECT} WHERE ${sql} ORDER BY c.started_at DESC LIMIT ? OFFSET ?`).all(...params, pageSize, offset));
  return { items: rows.map(r => mapCall(r, { admin: isAdmin(scope) })), total };
}

export async function getCall(scope, id) {
  const w = scopeWhere(scope, CALL_COLS);
  const row = (await getDb().prepare(`${SELECT} WHERE c.id = ? AND ${w.sql}`).get(id, ...w.params));
  if (!row) throw notFound('Call');
  return mapCall(row, { admin: isAdmin(scope) });
}

export async function pendingDispositions(userId) {
  return (await getDb().prepare(`${SELECT} WHERE c.employee_id = ? AND c.disposition_status = 'awaiting_disposition' ORDER BY c.ended_at`)
    .all(userId)).map(r => mapCall(r));
}

export const hasPendingDisposition = async (userId, db = getDb()) =>
  Boolean((await db.prepare(`SELECT 1 FROM calls WHERE employee_id = ? AND disposition_status = 'awaiting_disposition' LIMIT 1`).get(userId)));

/** Find or create the CRM lead for a call that has none (an unknown caller or a manually dialled number). */
/**
 * The branch a call with no branch of its own belongs to: ARIA_DEFAULT_BRANCH (a branch code), else the first
 * active branch. Used when the person dialled has no branch (a Super Admin) and the caller is not a lead yet.
 */
export async function fallbackBranch(db) {
  const code = String(process.env.ARIA_DEFAULT_BRANCH || '').trim();
  return (code && (await db.prepare("SELECT * FROM branches WHERE code = ? AND status = 'active'").get(code)))
    || (await db.prepare("SELECT * FROM branches WHERE status = 'active' ORDER BY created_at, code LIMIT 1").get()) || null;
}

/** Who takes a branch's call-backs when the lead has no owner: the least-loaded employee or team leader, else the branch admin. */
export async function branchAssignee(db, branchId) {
  if (!branchId) return null;
  return (await db.prepare(`SELECT u.*, (SELECT COUNT(*) FROM follow_ups f WHERE f.employee_id = u.id AND f.status = 'pending') AS open_followups
      FROM users u WHERE u.branch_id = ? AND u.is_active = 1 AND u.role IN ('employee','team_leader')
      ORDER BY open_followups ASC, (u.agent_status = 'offline') ASC, u.extension LIMIT 1`).get(branchId))
    || (await db.prepare("SELECT * FROM users WHERE branch_id = ? AND is_active = 1 AND role = 'branch_admin' ORDER BY extension LIMIT 1").get(branchId)) || null;
}

const callablePhone = p => /^\+?\d{8,15}$/.test(String(p || ''));

export async function ensureLeadForCall(db, call, { owner, name } = {}) {
  if (call.lead_id) return (await db.prepare('SELECT * FROM leads WHERE id = ?').get(call.lead_id));
  if (!callablePhone(call.customer_phone)) return null; // a withheld number cannot be called back
  const branchId = call.branch_id || owner?.branch_id || (await fallbackBranch(db))?.id;
  if (!branchId) return null;
  let lead = (await db.prepare('SELECT * FROM leads WHERE branch_id = ? AND phone = ?').get(branchId, call.customer_phone));
  if (!lead) {
    const id = newId(); const now = nowIso();
    const assignee = owner && owner.branch_id === branchId && ['employee', 'team_leader'].includes(owner.role) ? owner : null;
    (await db.prepare(`INSERT INTO leads (id, branch_id, team_id, assigned_to, name, phone, source, status, priority, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'new', 'warm', ?, ?, ?)`).run(
      id, branchId, assignee?.team_id || null, assignee?.id || null,
      name || `Caller ${call.customer_phone}`, call.customer_phone,
      call.direction === 'inbound' ? 'inbound_call' : 'manual', owner?.id || null, now, now));
    lead = (await db.prepare('SELECT * FROM leads WHERE id = ?').get(id));
  }
  (await db.prepare('UPDATE calls SET lead_id = ?, branch_id = COALESCE(branch_id, ?) WHERE id = ?').run(lead.id, lead.branch_id, call.id));
  return lead;
}

/** A follow-up created by the system (missed calls), not by a signed-in user. */
export async function systemFollowUp(db, { lead, employee, callId, purpose, scheduledAt = nowIso() }) {
  if (!lead || !employee || CLOSED.includes(lead.status) || employee.branch_id !== lead.branch_id) return null;
  const id = newId();
  (await db.prepare(`INSERT INTO follow_ups (id, lead_id, branch_id, team_id, employee_id, call_id, scheduled_at, purpose, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`).run(id, lead.id, lead.branch_id, employee.team_id, employee.id, callId, scheduledAt, purpose, nowIso()));
  (await recomputeNextFollowUp(db, lead.id));
  return id;
}

/**
 * Rule 8 + 9: the employee records what happened; the CRM is updated in one transaction.
 * Returns { call, lead, followUpId, remaining } where remaining = dispositions still pending.
 */
export async function submitDisposition(user, id, input) {
  const result = await saveDisposition(user, id, input);
  // Customer memory: the outcome and the employee's notes go into the customer's brief.
  if (result.leadId) import('../services/customerBriefService.js').then(m => m.queueBriefUpdate(result.leadId)).catch(() => {});
  return result;
}

async function saveDisposition(user, id, input) {
  const db = getDb();
  return (await tx(async () => {
    const call = (await db.prepare('SELECT * FROM calls WHERE id = ?').get(id));
    if (!call || call.employee_id !== user.id) throw notFound('Call');
    if (call.disposition_status !== 'awaiting_disposition') throw httpError(409, 'This call already has a disposition', 'ALREADY_DISPOSED');

    const value = input.disposition;
    if (!DISPOSITION_VALUES.includes(value)) throw httpError(400, 'Choose what happened on the call');
    const def = dispositionByValue[value];
    const answered = Boolean(call.answered_at);
    if (def.connected && !answered) throw httpError(400, `"${def.label}" needs a call that was answered. Choose no answer, busy or switched off.`);
    if (!def.connected && answered) throw httpError(400, `The customer answered this call, so "${def.label}" does not apply.`);
    if (def.requiresFollowUp && !input.followUpAt) throw httpError(400, 'Pick when to call the customer back');
    if (input.followUpAt && new Date(input.followUpAt).getTime() < Date.now() - 60000) throw httpError(400, 'The follow-up time must be in the future');

    const owner = (await db.prepare('SELECT * FROM users WHERE id = ?').get(user.id));
    const lead = (await ensureLeadForCall(db, call, { owner, name: input.leadName }));
    const now = nowIso();
    (await db.prepare(`UPDATE calls SET disposition = ?, disposition_notes = ?, disposition_status = 'done' WHERE id = ?`).run(value, input.notes || null, id));
    // Phase 6: the employee's own choice is what was saved above; this only logs how it compares with the AI suggestion.
    const copilot = (await recordCopilotDecision(db, id, user.id, { action: input.copilotAction, disposition: value, followUpAt: input.followUpAt, notes: input.notes }));

    let followUpId = null;
    let nextStatus = null;
    if (lead) {
      nextStatus = nextLeadStatus(lead.status, value);
      if (input.followUpAt && CLOSED.includes(nextStatus)) throw httpError(400, `A follow-up can't be scheduled for a lead marked ${nextStatus === 'dnd' ? 'do not call' : nextStatus}`);
      (await db.prepare('UPDATE leads SET status = ?, last_call_at = ?, updated_at = ? WHERE id = ?').run(nextStatus, call.started_at, now, lead.id));
      (await syncLeadDnd(lead.id, db));
      (await addInteraction(db, {
        leadId: lead.id, branchId: lead.branch_id, employeeId: user.id, callId: id,
        type: call.direction === 'inbound' ? 'inbound_call' : 'outbound_call', disposition: value,
        notes: input.notes || null,
      }));
      // A connected call fulfils the employee's callbacks that were due for this lead.
      if (answered) {
        (await db.prepare(`UPDATE follow_ups SET status = 'completed', outcome = ?, completed_at = ? WHERE lead_id = ? AND employee_id = ? AND status = 'pending' AND scheduled_at <= ?`)
          .run(`Called: ${def.label}`, now, lead.id, user.id, new Date(Date.now() + 2 * 3600000).toISOString()));
      }
      if (CLOSED.includes(nextStatus)) {
        (await db.prepare(`UPDATE follow_ups SET status = 'canceled', outcome = ?, completed_at = ? WHERE lead_id = ? AND status = 'pending'`).run(`Lead closed: ${def.label}`, now, lead.id));
      }
      if (input.followUpAt) {
        followUpId = newId();
        (await db.prepare(`INSERT INTO follow_ups (id, lead_id, branch_id, team_id, employee_id, call_id, scheduled_at, purpose, created_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(followUpId, lead.id, lead.branch_id, owner.branch_id === lead.branch_id ? owner.team_id : lead.team_id,
          owner.branch_id === lead.branch_id ? owner.id : lead.assigned_to, id, input.followUpAt, input.followUpPurpose || def.label, user.id, now));
      }
      (await recomputeNextFollowUp(db, lead.id));
    }
    const remaining = (await db.prepare(`SELECT COUNT(*) AS n FROM calls WHERE employee_id = ? AND disposition_status = 'awaiting_disposition'`).get(user.id)).n;
    return { call: (await callView(id, db)), leadId: lead?.id || null, leadStatus: nextStatus, followUpId, remaining, copilot };
  }));
}

// ── Recordings ───────────────────────────────────────────────────────────────
const RECORDING_TYPES = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' };
export const MAX_RECORDING_BYTES = 40 * 1024 * 1024;

/** Check the file's first bytes, not just the browser-supplied MIME type. */
export function audioSignatureMatches(mime, buf) {
  if (!buf || buf.length < 12) return false;
  const ascii = (from, to) => buf.subarray(from, to).toString('latin1');
  switch (mime) {
    case 'audio/webm': return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    case 'audio/ogg': return ascii(0, 4) === 'OggS';
    case 'audio/mp4': return ascii(4, 8) === 'ftyp';
    case 'audio/wav': return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE';
    case 'audio/mpeg': return ascii(0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
    default: return false;
  }
}

export { recordingsDir } from '../storage/recordings.js';

/** Rule 5: the employee's softphone uploads the recording of every answered call automatically. */
export async function saveRecording(user, callId, file) {
  const db = getDb();
  const call = (await db.prepare('SELECT * FROM calls WHERE id = ?').get(callId));
  if (!call || call.employee_id !== user.id) throw notFound('Call');
  if (!call.answered_at) throw httpError(409, 'Only answered calls are recorded');
  if ((await db.prepare('SELECT 1 FROM call_recordings WHERE call_id = ?').get(callId))) throw httpError(409, 'This call already has a recording');
  if (!file?.buffer?.length) throw httpError(400, 'The recording is empty');
  const mime = String(file.mimetype || '').split(';')[0].trim().toLowerCase();
  const ext = RECORDING_TYPES[mime];
  if (!ext) throw httpError(400, 'Recordings must be WebM, Ogg, MP4, MP3 or WAV audio');
  if (!audioSignatureMatches(mime, file.buffer)) throw httpError(400, 'The file content is not the audio type it claims to be', 'BAD_AUDIO');

  const key = `${callId}.${ext}`;
  (await putRecording(key, file.buffer, mime));
  const id = newId();
  (await db.prepare(`INSERT INTO call_recordings (id, call_id, branch_id, employee_id, storage_key, mime_type, size_bytes, duration_sec, qa_status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`).run(id, callId, call.branch_id, call.employee_id, key, mime, file.buffer.length, call.duration_sec, nowIso()));
  return { id, callId, sizeBytes: file.buffer.length, mimeType: mime };
}

/** Rule 7: callers must already have checked the role; this enforces the branch (404 outside it). */
export async function recordingForPlayback(scope, callId) {
  const w = scopeWhere(scope, CALL_COLS);
  const row = (await getDb().prepare(`SELECT r.*, c.branch_id AS call_branch, l.name AS lead_name, u.name AS employee_name
    FROM call_recordings r JOIN calls c ON c.id = r.call_id LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN users u ON u.id = c.employee_id
    WHERE r.call_id = ? AND r.source = 'audio' AND ${w.sql}`).get(callId, ...w.params));
  if (!row) throw notFound('Recording');
  if (row.purged_at) throw httpError(410, 'This recording was removed under the recording retention policy', 'RECORDING_PURGED');
  if ((await recordingSize(row.storage_key)) === null) throw notFound('Recording file');
  return row;
}
