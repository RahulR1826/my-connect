// Phase 4: ARIA outbound campaigns that work from MY CONNECT CRM leads.
//
// Audience: leads chosen by branch / status / source (or by id), never closed ones (converted, lost, dnd),
// never a number on the central Do Not Call list, never twice in one campaign, never while the same lead is
// queued in another running campaign. Each contact keeps its leadId, so ARIA's outcome lands on that exact lead.
//
// Dialing rules checked before every call: global kill switch, calling hours in the campaign's time zone
// (default 09:00 to 21:00, the TRAI telemarketing window), DND re-check, lead still open.
// Retries: only busy and no-answer, up to maxAttempts, spaced by retryDelayMin. Never for answered calls.
import { getDb } from '../db/index.js';
import { listRecords, putRecord, getCampaigns, getCampaign, updateCampaign } from '../config/database.js';
import { normalizeNumber } from '../services/twilioService.js';
import { getPolicy as getCompliancePolicy, hasCallConsent } from '../compliance/policy.js';

export const CLOSED_LEAD = ['converted', 'lost', 'dnd'];
const OPEN_LEAD = ['new', 'contacted', 'interested', 'follow_up'];
const SOURCES = ['excel_import', 'csv_import', 'inbound_call', 'manual', 'ai_campaign'];
const RETRYABLE = ['busy', 'no-answer'];
const ACTIVE_CONTACT = ['dialing', 'queued', 'ringing', 'in-progress'];
const TZ = { 'IST (UTC+5:30)': 'Asia/Kolkata', 'EST (UTC-5)': 'America/New_York', 'PST (UTC-8)': 'America/Los_Angeles', 'GMT (UTC+0)': 'Europe/London' };
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

// ── Campaign policy ────────────────────────────────────────────────────────────────────────────────────────
// Organisation default calling window: 09:00 to 21:00 unless ARIA_CALLING_START / ARIA_CALLING_END set another valid one.
const envHHMM = (v, fallback) => (HHMM.test(String(v || '')) ? String(v) : fallback);
const defaultStart = envHHMM(process.env.ARIA_CALLING_START, '09:00');
const defaultEnd = envHHMM(process.env.ARIA_CALLING_END, '21:00');
export const DEFAULT_POLICY = defaultStart < defaultEnd
  ? { callingStart: defaultStart, callingEnd: defaultEnd, maxAttempts: 2, retryDelayMin: 60 }
  : { callingStart: '09:00', callingEnd: '21:00', maxAttempts: 2, retryDelayMin: 60 };

/** Validates and normalises the policy fields of a campaign create/update body. Throws 400 on bad input. */
export function cleanPolicy(data = {}) {
  const out = {};
  const bad = msg => { throw Object.assign(new Error(msg), { status: 400 }); };
  for (const k of ['callingStart', 'callingEnd']) if (data[k] !== undefined && data[k] !== '') {
    if (!HHMM.test(String(data[k]))) bad('Calling hours use HH:MM (24-hour)');
    out[k] = String(data[k]);
  }
  if (data.maxAttempts !== undefined && data.maxAttempts !== '') {
    const n = Number(data.maxAttempts); if (!Number.isInteger(n) || n < 1 || n > 5) bad('Attempts per contact must be 1 to 5'); out.maxAttempts = n;
  }
  if (data.retryDelayMin !== undefined && data.retryDelayMin !== '') {
    const n = Number(data.retryDelayMin); if (!Number.isInteger(n) || n < 15 || n > 1440) bad('Retry gap must be 15 to 1440 minutes'); out.retryDelayMin = n;
  }
  return out;
}
export async function getPolicy(campaignId) {
  const saved = (await listRecords('campaign_policies')).find(p => p.id === campaignId) || {};
  return { ...DEFAULT_POLICY, ...saved, id: undefined };
}
export async function savePolicy(campaignId, data) {
  const clean = cleanPolicy(data);
  if (!Object.keys(clean).length) return getPolicy(campaignId);
  const merged = { ...(await getPolicy(campaignId)), ...clean };
  if (merged.callingStart >= merged.callingEnd) throw Object.assign(new Error('Calling hours must end after they start'), { status: 400 });
  await putRecord('campaign_policies', campaignId, { ...merged, id: campaignId });
  return merged;
}

/** Local HH:MM for a campaign's time zone. */
export function localTime(date, timezone) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ[timezone] || timezone || 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
}
export function withinCallingHours(policy, timezone, now = new Date()) {
  const t = localTime(now, timezone);
  return t >= policy.callingStart && t < policy.callingEnd;
}

// ── Kill switch ────────────────────────────────────────────────────────────────────────────────────────────
let killCache = null;
export async function getKillSwitch() {
  if (killCache) return killCache;
  killCache = (await listRecords('aria_settings')).find(r => r.id === 'kill_switch') || { id: 'kill_switch', on: false };
  return killCache;
}
export async function setKillSwitch(on, userId = null) {
  killCache = { id: 'kill_switch', on: Boolean(on), changedBy: userId, changedAt: new Date().toISOString() };
  await putRecord('aria_settings', 'kill_switch', killCache);
  let paused = 0;
  if (on) for (const c of await getCampaigns()) if (c.status === 'active') { await updateCampaign(c.id, { status: 'paused' }); paused++; }
  return { ...killCache, paused };
}
export function _resetKillCache() { killCache = null; }

// ── Audience from CRM leads ────────────────────────────────────────────────────────────────────────────────
function audienceQuery({ branchId, statuses, sources, leadIds, limit }) {
  const where = ['1 = 1'], args = [];
  if (Array.isArray(leadIds) && leadIds.length) { where.push(`l.id IN (${leadIds.map(() => '?').join(',')})`); args.push(...leadIds.slice(0, 1000).map(String)); }
  if (branchId) { where.push('l.branch_id = ?'); args.push(String(branchId)); }
  const st = (Array.isArray(statuses) && statuses.length ? statuses : OPEN_LEAD).filter(s => OPEN_LEAD.includes(s) || CLOSED_LEAD.includes(s));
  where.push(`l.status IN (${st.map(() => '?').join(',')})`); args.push(...st);
  const src = (Array.isArray(sources) ? sources : []).filter(s => SOURCES.includes(s));
  if (src.length) { where.push(`l.source IN (${src.map(() => '?').join(',')})`); args.push(...src); }
  const cap = Math.min(Math.max(Number(limit) || 200, 1), 1000);
  return { sql: `SELECT l.id, l.name, l.phone, l.company, l.status, l.branch_id, b.name AS branch_name FROM leads l
    LEFT JOIN branches b ON b.id = l.branch_id WHERE ${where.join(' AND ')} ORDER BY l.updated_at DESC LIMIT ${cap}`, args };
}

async function suppressedPhones() {
  const set = new Set((await listRecords('dnd')).map(r => r.phone));
  for (const r of (await getDb().prepare('SELECT phone FROM suppression_list WHERE removed_at IS NULL').all())) set.add(r.phone);
  for (const r of (await getDb().prepare("SELECT phone FROM leads WHERE status = 'dnd'").all())) set.add(r.phone);
  return set;
}

/**
 * Adds CRM leads to a campaign. With dryRun, only counts. Returns
 * { matched, added, skipped: { closed, dnd, invalid, duplicate, otherCampaign, noConsent }, sample }.
 */
export async function addLeadsToCampaign(campaignId, filter = {}, { dryRun = false } = {}) {
  const campaign = await getCampaign(campaignId);
  if (!campaign) throw Object.assign(new Error('Campaign not found'), { status: 404 });
  if (campaign.status === 'active' && !dryRun) throw Object.assign(new Error('Pause the campaign before adding leads'), { status: 409 });
  const { sql, args } = audienceQuery(filter);
  const leads = (await getDb().prepare(sql).all(...args));
  const dnd = await suppressedPhones();
  const contacts = await listRecords('contacts');
  const running = new Set((await getCampaigns()).filter(c => c.id !== campaignId && ['active', 'paused'].includes(c.status)).map(c => c.id));
  const here = new Set(contacts.filter(c => c.campaignId === campaignId).flatMap(c => [c.phone, c.leadId].filter(Boolean)));
  const elsewhere = new Set(contacts.filter(c => running.has(c.campaignId) && (c.status === 'pending' || ACTIVE_CONTACT.includes(c.status))).flatMap(c => [c.phone, c.leadId].filter(Boolean)));

  const skipped = { closed: 0, dnd: 0, invalid: 0, duplicate: 0, otherCampaign: 0, noConsent: 0 };
  const needConsent = (await getCompliancePolicy()).consent.requireForCampaigns;
  const picked = [];
  for (const l of leads) {
    const phone = normalizeNumber(l.phone || '');
    if (CLOSED_LEAD.includes(l.status)) { skipped[l.status === 'dnd' ? 'dnd' : 'closed']++; continue; }
    if (!phone) { skipped.invalid++; continue; }
    if (dnd.has(phone)) { skipped.dnd++; continue; }
    if (needConsent && !(await hasCallConsent(phone))) { skipped.noConsent++; continue; }
    if (here.has(phone) || here.has(l.id)) { skipped.duplicate++; continue; }
    if (elsewhere.has(phone) || elsewhere.has(l.id)) { skipped.otherCampaign++; continue; }
    here.add(phone); here.add(l.id);
    picked.push({ name: l.name, phone, company: l.company || '', role: '', leadId: l.id, branchId: l.branch_id, branchName: l.branch_name || '', leadStatus: l.status, source: 'crm' });
  }
  let added = 0;
  if (!dryRun && picked.length) {
    const { importContacts } = await import('../services/contactService.js');
    added = await importContacts(campaignId, picked);
  }
  return { matched: leads.length, added: dryRun ? 0 : added, eligible: picked.length, skipped, sample: picked.slice(0, 5).map(p => ({ name: p.name, phone: p.phone, branch: p.branchName })) };
}

// ── Dial-time eligibility and retries ──────────────────────────────────────────────────────────────────────
/** Why a contact must not be dialled right now, or null. 'wait' reasons keep it pending; others skip it. */
export async function leadBlock(contact) {
  // Phase 8: when the policy asks for it, campaigns call only numbers with recorded consent to calls.
  if ((await getCompliancePolicy()).consent.requireForCampaigns && !(await hasCallConsent(contact.phone))) return 'No recorded consent to calls';
  if (!contact.leadId) return null;
  const lead = (await getDb().prepare('SELECT status FROM leads WHERE id = ?').get(contact.leadId));
  if (!lead) return 'Lead was deleted from the CRM';
  if (lead.status === 'dnd') return 'Do Not Call';
  if (CLOSED_LEAD.includes(lead.status)) return `Lead is already ${lead.status}`;
  return null;
}
export const due = (contact, now = Date.now()) => !contact.nextAttemptAt || Date.parse(contact.nextAttemptAt) <= now;

/** After an unanswered campaign call: put the contact back in the queue if the policy allows another try. */
export async function retryDecision(contact, status, policy) {
  if (!RETRYABLE.includes(status)) return null;
  if ((contact.attempts || 0) >= policy.maxAttempts) return null;
  return { status: 'pending', nextAttemptAt: new Date(Date.now() + policy.retryDelayMin * 60000).toISOString(), lastOutcome: status };
}

// ── Outcomes (from the CRM ledger, so they match Reports) ──────────────────────────────────────────────────
export async function campaignOutcomes(campaignId) {
  const db = getDb();
  const rows = (await db.prepare(`SELECT status, disposition, COUNT(*) AS n, COALESCE(SUM(duration_sec), 0) AS secs FROM calls
    WHERE ai_campaign_id = ? GROUP BY status, disposition`).all(campaignId));
  const out = { calls: 0, answered: 0, talkSec: 0, byDisposition: {}, byStatus: {}, handovers: 0, review: 0 };
  for (const r of rows) {
    out.calls += r.n; out.talkSec += r.secs;
    out.byStatus[r.status] = (out.byStatus[r.status] || 0) + r.n;
    if (r.status === 'completed') out.answered += r.n;
    if (r.disposition) out.byDisposition[r.disposition] = (out.byDisposition[r.disposition] || 0) + r.n;
    else if (r.status === 'completed') out.review += r.n;
  }
  out.handovers = (await db.prepare(`SELECT COUNT(*) AS n FROM follow_ups f JOIN calls c ON c.id = f.call_id WHERE c.ai_campaign_id = ?`).get(campaignId)).n;
  out.connectRate = out.calls ? Math.round((out.answered / out.calls) * 100) : 0;
  out.avgTalkSec = out.answered ? Math.round(out.talkSec / out.answered) : 0;
  return out;
}

/** Called when a campaign call ends: re-queues the contact for busy / no-answer if attempts remain. */
export async function scheduleRetry(contactId, campaignId, status) {
  if (!contactId || !campaignId) return null;
  const contact = (await listRecords('contacts')).find(c => c.id === contactId);
  if (!contact) return null;
  const next = await retryDecision(contact, status, await getPolicy(campaignId));
  if (next) await putRecord('contacts', contactId, { ...contact, ...next });
  return next;
}
