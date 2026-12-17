// ARIA → MY CONNECT CRM. When an ARIA conversation ends (Twilio phone call or browser voice session), it is
// written into the same ledger, lead, timeline and follow-ups as a human call, exactly once.
//
// Idempotency: one calls row per ARIA session, keyed (provider, provider_call_id = 'aria:<sessionId>') under the
// unique index from migration 2026-12-08-01. A repeated finalize returns the existing row and changes nothing.
//
// What ARIA may decide on its own: answered/unanswered outcome, intent-based disposition, explicit Do Not Call
// (deterministic, applied immediately), and a callback the customer confirmed with a validated time.
// It never marks a lead converted. An unclear outcome is left without a disposition, flagged for review.
import { getDb, newId, nowIso, tx } from '../db/index.js';
import { dispositionByValue, nextLeadStatus } from '../domain/dispositions.js';
import { addInteraction, recomputeNextFollowUp } from '../repositories/leadRepository.js';
import { getTelephonyConfig } from '../repositories/telephonyConfigRepository.js';
import { normalizeNumber } from '../services/twilioService.js';
import { logger } from '../utils/logger.js';
import { queueAriaReview } from '../ai/callIntelligence.js';
import { syncLeadDnd } from '../compliance/suppression.js';

const CLOSED = ['converted', 'lost', 'dnd'];
const HANDOVER_MIN = 60;

/** Legacy ARIA phone status → calls.status. */
const STATUS = { completed: 'completed', busy: 'busy', 'no-answer': 'missed', failed: 'failed', canceled: 'canceled', interrupted: 'failed' };
const UNANSWERED_DISPOSITION = { busy: 'busy', missed: 'no_answer', failed: 'switched_off' };

/** ARIA intent → disposition. Callback Requested only counts when a time was confirmed and saved. */
export function dispositionForIntent(intent, { callbackDueAt } = {}) {
  switch (intent) {
    case 'Interested': case 'Meeting Requested': return 'interested';
    case 'Not Interested': return 'not_interested';
    case 'Do Not Call': return 'dnd_requested';
    case 'Needs More Information': return 'information_shared';
    case 'Callback Requested': return callbackDueAt ? 'callback_requested' : 'information_shared';
    case 'Not Available': return callbackDueAt ? 'callback_requested' : null;
    default: return null; // Unknown: a person reviews it
  }
}

/** Branch for a lead ARIA met for the first time: ARIA_DEFAULT_BRANCH (code), else the oldest active branch. */
async function defaultBranch(db) {
  const code = String(process.env.ARIA_DEFAULT_BRANCH || '').trim();
  return (code && (await db.prepare("SELECT * FROM branches WHERE code = ? AND status = 'active'").get(code)))
    || (await db.prepare("SELECT * FROM branches WHERE status = 'active' ORDER BY created_at, code LIMIT 1").get()) || null;
}

/** The existing lead for this number (the one named, else the most recently active), or a new ai_campaign lead. */
async function resolveLead(db, { leadId, phone, name, company, branchId, inbound }) {
  if (leadId) {
    const named = (await db.prepare('SELECT * FROM leads WHERE id = ?').get(leadId));
    if (named && named.phone === phone) return { lead: named, created: false };
  }
  const existing = (await db.prepare('SELECT * FROM leads WHERE phone = ? ORDER BY updated_at DESC LIMIT 1').get(phone));
  if (existing) return { lead: existing, created: false };
  const branch = (branchId && (await db.prepare("SELECT * FROM branches WHERE id = ? AND status = 'active'").get(branchId))) || (await defaultBranch(db));
  if (!branch) return { lead: null, created: false };
  const id = newId(); const now = nowIso();
  const cleanName = name && name !== 'there' ? String(name).slice(0, 80) : `Caller ${phone}`;
  (await db.prepare(`INSERT INTO leads (id, branch_id, name, phone, company, source, status, priority, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'new', 'warm', ?, ?)`).run(id, branch.id, cleanName, phone, company ? String(company).slice(0, 120) : null, inbound ? 'inbound_call' : 'ai_campaign', now, now));
  return { lead: (await db.prepare('SELECT * FROM leads WHERE id = ?').get(id)), created: true };
}

const sentimentOf = s => ({ Positive: 'positive', Negative: 'negative', Neutral: 'neutral' })[s] || null;

/**
 * Write one finished ARIA conversation into the CRM. Safe to call more than once for the same session.
 * Returns { callId, leadId, leadCreated, disposition, duplicate } or null when there is no usable phone number.
 */
export async function recordAriaCall(input) {
  const phone = normalizeNumber(input.customerPhone || '');
  if (!phone || !input.sessionId) return null;
  const provider = ['twilio', 'exotel', 'simulator'].includes(input.provider) ? input.provider : input.channel === 'phone' ? 'twilio' : 'simulator';
  const key = `aria:${input.sessionId}`;
  const db = getDb();

  const result = (await tx(async () => {
    const prior = (await db.prepare('SELECT id, lead_id, disposition FROM calls WHERE provider = ? AND provider_call_id = ?').get(provider, key));
    if (prior) return { callId: prior.id, leadId: prior.lead_id, leadCreated: false, disposition: prior.disposition, duplicate: true };

    const transcript = Array.isArray(input.transcript) ? input.transcript : [];
    const customerSpoke = transcript.some(m => m.role === 'user' && String(m.content || '').trim());
    let status = STATUS[input.status] || 'completed';
    if (status === 'completed' && !customerSpoke && !input.answeredAt) status = 'missed';
    const answered = status === 'completed';

    const inbound = input.direction === 'inbound';
    const parent = input.parentCallId ? (await db.prepare('SELECT id, lead_id, branch_id FROM calls WHERE id = ?').get(input.parentCallId)) : null;
    const { lead, created } = (await resolveLead(db, { leadId: input.leadId || parent?.lead_id, phone, name: input.customerName, company: input.customerCompany, branchId: parent?.branch_id, inbound }));
    // A callback the customer confirmed with ARIA for a person on the team (preferred time, or "any time").
    const team = input.teamFollowUp || null;
    const teamDue = team ? (team.dueAt && !Number.isNaN(Date.parse(team.dueAt)) ? team.dueAt : nowIso()) : null;
    const disposition = answered
      ? (team ? 'callback_requested' : customerSpoke ? dispositionForIntent(input.intent, { callbackDueAt: input.callbackDueAt }) : null)
      : UNANSWERED_DISPOSITION[status] || null;
    let followUpNote = null;

    const cfg = (await getTelephonyConfig());
    const central = provider === 'twilio' ? (normalizeNumber(process.env.TWILIO_PHONE_NUMBER || '') || cfg?.outgoingNumber) : cfg?.outgoingNumber;
    const started = input.startedAt || nowIso();
    const duration = Math.max(0, Math.round(Number(input.durationSec) || 0));
    const summary = input.summary || {};
    const summaryText = [summary.summary, summary.nextAction && `Next: ${summary.nextAction}`].filter(Boolean).join(' ').slice(0, 2000) || null;
    const id = newId();

    (await db.prepare(`INSERT INTO calls (id, direction, mode, provider, provider_call_id, central_number_used, customer_phone, lead_id, branch_id, team_id,
        status, disposition_status, disposition, disposition_notes, duration_sec, ai_summary, ai_sentiment, ai_suggested_disposition,
        started_at, answered_at, ended_at, end_reason, ai_transcript, ai_campaign_id, ai_intent)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, input.direction === 'inbound' ? 'inbound' : 'outbound', input.mode === 'ai_overflow' || input.direction === 'inbound' ? 'ai_overflow' : 'ai_campaign', provider, key, central || phone, phone,
      lead?.id || null, lead?.branch_id || null, lead?.team_id || null,
      status, disposition ? 'done' : 'not_required', disposition,
      disposition ? `Set by ARIA from intent "${input.intent || 'Unknown'}"` : (answered ? 'ARIA could not determine the outcome. Review the transcript.' : null),
      duration, summaryText, sentimentOf(input.sentiment), disposition,
      started, answered ? (input.answeredAt || started) : null, input.endedAt || nowIso(),
      `aria_${status}`, JSON.stringify(transcript.slice(-80)), input.campaignId || null, input.intent || null));
    // Exotel records the AI call too; the existing worker downloads it and runs the same AI review as human calls.
    if (parent) {
      (await db.prepare('UPDATE calls SET parent_call_id = ? WHERE id = ?').run(parent.id, id));
      // The unanswered human call now belongs to the same lead (it may have been an unknown caller).
      if (lead) (await db.prepare('UPDATE calls SET lead_id = COALESCE(lead_id, ?), branch_id = COALESCE(branch_id, ?) WHERE id = ?').run(lead.id, lead.branch_id, parent.id));
    }
    if ((provider === 'exotel' || provider === 'twilio') && typeof input.recordingUrl === 'string' && /^https:\/\//.test(input.recordingUrl)) {
      (await db.prepare(`UPDATE calls SET provider_recording_url = ?, recording_status = 'pending', recording_next_at = ? WHERE id = ?`).run(input.recordingUrl, nowIso(), id));
    }

    if (lead) {
      const now = nowIso();
      const nextStatus = disposition ? nextLeadStatus(lead.status, disposition) : (lead.status === 'new' && answered ? 'contacted' : lead.status);
      (await db.prepare('UPDATE leads SET status = ?, last_call_at = ?, updated_at = ? WHERE id = ?').run(nextStatus, started, now, lead.id));
      (await syncLeadDnd(lead.id, db));
      const label = disposition ? dispositionByValue[disposition].label : answered ? 'Outcome unclear, needs review' : 'Not answered';
      (await addInteraction(db, {
        leadId: lead.id, branchId: lead.branch_id, callId: id, type: 'ai_call', disposition,
        notes: `ARIA${input.campaignName ? ` (${String(input.campaignName).slice(0, 80)})` : ''}: ${label}.${summary.summary ? ` ${String(summary.summary).slice(0, 600)}` : ''}`,
        sentiment: sentimentOf(input.sentiment),
      }));
      if (CLOSED.includes(nextStatus)) {
        (await db.prepare(`UPDATE follow_ups SET status = 'canceled', outcome = ?, completed_at = ? WHERE lead_id = ? AND status = 'pending'`)
          .run(`Lead closed by ARIA: ${label}`, now, lead.id));
      } else if (disposition === 'callback_requested' && (input.callbackDueAt || teamDue)) {
        const owner = lead.assigned_to ? (await db.prepare('SELECT * FROM users WHERE id = ? AND is_active = 1').get(lead.assigned_to)) : null;
        const question = team && team.question && team.question !== 'Customer question' ? String(team.question).slice(0, 200) : '';
        const purpose = team
          ? `Team callback the customer requested with ARIA${team.preferredTime ? ` (preferred: ${String(team.preferredTime).slice(0, 80)})` : ' (any time)'}${question ? `. Customer asked: ${question}` : ''}`.slice(0, 500)
          : `Callback the customer confirmed with ARIA${input.callbackReason ? `: ${String(input.callbackReason).slice(0, 120)}` : ''}`;
        const scheduled = input.callbackDueAt || teamDue;
        (await db.prepare(`INSERT INTO follow_ups (id, lead_id, branch_id, team_id, employee_id, call_id, scheduled_at, purpose, created_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`).run(newId(), lead.id, lead.branch_id, owner?.team_id || lead.team_id, owner?.id || null, id,
          scheduled, purpose, now));
        followUpNote = { leadId: lead.id, leadName: lead.name, branchId: lead.branch_id, ownerId: owner?.id || null, scheduled, purpose };
      } else if (disposition === 'interested' && !(await db.prepare("SELECT 1 FROM follow_ups WHERE lead_id = ? AND status = 'pending' LIMIT 1").get(lead.id))) {
        // Handover: Exotel's Connect API cannot transfer a live call, so an interested customer goes to a person
        // as a follow-up due within the hour, with ARIA's summary, for the lead's owner (or the branch queue).
        const owner = lead.assigned_to ? (await db.prepare('SELECT * FROM users WHERE id = ? AND is_active = 1').get(lead.assigned_to)) : null;
        const dueAt = new Date(Date.now() + HANDOVER_MIN * 60000).toISOString();
        (await db.prepare(`INSERT INTO follow_ups (id, lead_id, branch_id, team_id, employee_id, call_id, scheduled_at, purpose, created_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`).run(newId(), lead.id, lead.branch_id, owner?.team_id || lead.team_id, owner?.id || null, id, dueAt,
          `ARIA handover: interested.${summary.summary ? ` ${String(summary.summary).slice(0, 300)}` : ''}${summary.nextAction ? ` Next: ${String(summary.nextAction).slice(0, 120)}` : ''}`.slice(0, 500), now));
      }
      // Overflow: a caller nobody answered must not be dropped. Unless ARIA resolved it (or the lead is
      // closed), the team gets one call-back follow-up, with ARIA's summary when there is one.
      if (inbound && !CLOSED.includes(nextStatus) && !['not_interested', 'information_shared'].includes(disposition)
          && !(await db.prepare("SELECT 1 FROM follow_ups WHERE lead_id = ? AND status = 'pending' LIMIT 1").get(lead.id))) {
        const owner = lead.assigned_to ? (await db.prepare('SELECT * FROM users WHERE id = ? AND is_active = 1').get(lead.assigned_to)) : null;
        const what = answered ? (disposition ? dispositionByValue[disposition].label.toLowerCase() : 'outcome unclear') : 'caller hung up before speaking with ARIA';
        (await db.prepare(`INSERT INTO follow_ups (id, lead_id, branch_id, team_id, employee_id, call_id, scheduled_at, purpose, created_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`).run(newId(), lead.id, lead.branch_id, owner?.team_id || lead.team_id, owner?.id || null, id, now,
          `Call back: missed call answered by ARIA (${what}).${summary.summary ? ` ${String(summary.summary).slice(0, 300)}` : ''}`.slice(0, 500), now));
      }
      (await recomputeNextFollowUp(db, lead.id));
    }
    return { callId: id, leadId: lead?.id || null, leadCreated: created, disposition, duplicate: false, followUpNote };
  }));

  // The person who will make the callback hears about it in the bell: the lead's owner, else the branch admins.
  if (result.followUpNote) {
    const n = result.followUpNote;
    try {
      const { notify } = await import('../services/notificationService.js');
      const recipients = n.ownerId ? [n.ownerId]
        : (await db.prepare("SELECT id FROM users WHERE branch_id = ? AND role = 'branch_admin' AND is_active = 1").all(n.branchId)).map(r => r.id);
      for (const userId of recipients) {
        (await notify(userId, { kind: 'callback_request', title: `Callback requested: ${String(n.leadName || 'customer').slice(0, 80)}`,
          body: n.purpose.slice(0, 300), link: `/leads/${n.leadId}`, dedupeKey: `callback_request:${result.callId}:${userId}` }));
      }
    } catch (e) { logger.warn(`Callback notification failed for call ${result.callId}: ${e.message}`); }
  }

  if (!result.duplicate) {
    logger.info(`ARIA call recorded in CRM: call ${result.callId}, lead ${result.leadId || 'none'}${result.leadCreated ? ' (new)' : ''}, ${result.disposition || 'no disposition'}`);
    import('../telephony/callService.js').then(m => m.publish(result.callId)).catch(() => {});
    // Phase 6: ARIA's answered calls get the same seven-point QA as people, from its own labelled transcript.
    try { (await queueAriaReview(result.callId)); } catch (e) { logger.warn(`ARIA QA could not be queued for ${result.callId}: ${e.message}`); }
    // Customer memory: ARIA's own summary goes into the customer's brief straight away.
    if (result.leadId) import('../services/customerBriefService.js').then(m => m.queueBriefUpdate(result.leadId)).catch(() => {});
  }
  return result;
}

/** Safe wrapper for the legacy ARIA flows: CRM write failures are logged, never break the call. */
export function recordAriaCallSafely(input) {
  try { return recordAriaCall(input); }
  catch (e) { logger.error(`ARIA → CRM write failed for session ${input?.sessionId}: ${e.message}`); return null; }
}

/** Central suppression: a CRM lead marked "do not call" blocks ARIA too. */
export async function crmDoNotCall(phone) {
  const n = normalizeNumber(phone || '');
  return Boolean(n && (await getDb().prepare("SELECT 1 FROM leads WHERE phone = ? AND status = 'dnd' LIMIT 1").get(n)));
}
