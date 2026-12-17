// Real carrier calls through Exotel, mapped onto the same MY CONNECT call model as the simulator.
//
// Agent endpoint: Exotel connects calls between phone numbers, so each employee's "extension" is backed by
// the mobile number on their profile. Outbound uses Connect Two Numbers (the employee's phone rings first,
// then the customer, showing the central outgoing ExoPhone). Inbound uses an Exotel flow on the central
// incoming ExoPhone whose Connect applet asks /dial-whom which employee to ring, and a Passthru applet after
// it reports the outcome to /passthru. The browser shows call state, lead context and the disposition form;
// the voice is on the employee's phone (no browser audio for carrier calls).
//
// Reliability: provider callbacks may be duplicated, delayed or out of order.
//  - every callback is de-duplicated in provider_events;
//  - state changes use UPDATE ... WHERE status IN (allowed from-states), so a finished call never regresses;
//  - a sweep reconciles open calls with Exotel's Call Details API and retries recording downloads.
import { getDb, newId, nowIso, tx, ignoreDuplicate } from '../../db/index.js';
import { callView, ensureLeadForCall } from '../../repositories/callRepository.js';
import { dropHandoff, handOffToTwilio } from '../../aria/overflow.js';
import { putRecording } from '../../storage/recordings.js';
import { addInteraction } from '../../repositories/leadRepository.js';
import { exotelCredentials, exotelWebhookToken, getTelephonyConfig, publicBaseUrl, recordProviderError, recordWebhookReceived } from '../../repositories/telephonyConfigRepository.js';
import { assertLiveCallAllowed } from '../../services/demoGuard.js';
import { normalizeNumber } from '../../services/twilioService.js';
import { httpError } from '../../utils/httpError.js';
import { logger } from '../../utils/logger.js';
import { EXOTEL_STATUS, OPEN, SUGGESTION_FOR, fromStatesFor } from '../callState.js';
import * as hub from '../hub.js';
import { claimForAria } from '../../aria/overflow.js';
import { agentOnLiveCall, missCall, prepareOutbound, publish, setStatus, userRow } from '../callService.js';
import { createExotelClient, ExotelError } from './client.js';
import { assertCallable } from '../../compliance/suppression.js';
import { backupFor, onLeave } from '../../services/leaveService.js';
import { menuCandidates, menuPerson, resolveMenuKey } from '../../services/callMenuService.js';

// ── Injection points (tests replace the HTTP layer and the analysis queue) ──
let fetchImpl = (...a) => globalThis.fetch(...a);
let onRecordingSaved = () => {};
export function _setFetch(fn) { fetchImpl = fn; }
export function setRecordingHandler(fn) { onRecordingSaved = fn; }
/** Hand a saved recording to the AI review (also used for ARIA's Twilio recordings). */
export function recordingSaved(callId) { onRecordingSaved(callId); }

/** The configured Exotel client, for ARIA's AgentStream calls. */
export function ariaExotelClient() { return client(); }

async function client() {
  const creds = (await exotelCredentials());
  if (!creds.complete) throw httpError(409, 'Exotel is selected but its account details are missing. Ask the Super Admin to finish Central telephony.', 'PROVIDER_NOT_CONFIGURED');
  const api = createExotelClient(creds, { fetchImpl });
  // Phase 8: last line of defence. No outbound call reaches Exotel for a number on the Do Not Call list,
  // whichever path asked for it (Connect rings `to`; AgentStream rings `from`, the customer).
  return {
    ...api,
    connect: async opts => { (await assertCallable(opts.to, { path: 'exotel_connect' })); return api.connect(opts); },
    connectStream: async opts => { (await assertCallable(opts.from, { path: 'exotel_aria' })); return api.connectStream(opts); },
  };
}

const ringSec = async () => (await getTelephonyConfig())?.ringTimeoutSec || 25;
const MAX_CALL_SEC = Number(process.env.EXOTEL_MAX_CALL_SEC) || 3600;
const MAX_ROUTE_ATTEMPTS = Number(process.env.EXOTEL_MAX_ROUTE_ATTEMPTS) || 3;
const RECORDING_MAX_ATTEMPTS = 6;
const isUuid = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
const callRow = async id => (await getDb().prepare('SELECT * FROM calls WHERE id = ?').get(id));
const byProviderId = async sid => (sid ? (await getDb().prepare("SELECT * FROM calls WHERE provider = 'exotel' AND provider_call_id = ?").get(sid)) : null);
const statusUrl = async () => {
  const base = publicBaseUrl(); const token = (await exotelWebhookToken({ create: true }));
  return base && token ? `${base}/api/telephony/exotel/status?t=${token}` : undefined;
};

async function providerFailure(e) {
  const msg = e instanceof ExotelError ? e.message : 'Unexpected error talking to Exotel';
  (await recordProviderError(msg));
  return msg;
}

// ── Outbound (Connect Two Numbers) ───────────────────────────────────────────
export async function dialOutbound(user, scope, { leadId, phone }, cfg) {
  const { me, lead, customerPhone } = (await prepareOutbound(user, scope, { leadId, phone }));
  const agentPhone = normalizeNumber(String(me.phone || ''));
  if (!/^\+\d{8,15}$/.test(agentPhone)) {
    throw httpError(409, 'Add your mobile number to your profile first. With Exotel, your phone rings and then connects you to the customer.', 'AGENT_PHONE_MISSING');
  }
  assertLiveCallAllowed(agentPhone, customerPhone);
  const api = (await client()); // fails fast if the account is incomplete

  const db = getDb();
  const id = newId();
  // Reserve the agent and create the call atomically, so two clicks cannot start two calls.
  (await tx(async () => {
    const ok = (await db.prepare("UPDATE users SET agent_status = 'ringing' WHERE id = ? AND agent_status NOT IN ('ringing','on_call','wrap_up')").run(me.id)).changes;
    if (!ok || (await agentOnLiveCall(me.id))) throw httpError(409, 'You are already on a call', 'AGENT_BUSY');
    (await db.prepare(`INSERT INTO calls (id, direction, mode, provider, central_number_used, customer_phone, lead_id, branch_id, team_id, employee_id, extension, status, provider_status, started_at)
      VALUES (?, 'outbound', 'human', 'exotel', ?, ?, ?, ?, ?, ?, ?, 'initiated', 'queued', ?)`).run(
      id, cfg.outgoingNumber, customerPhone, lead?.id || null, lead?.branch_id || me.branch_id || null, me.team_id || null, me.id, me.extension, nowIso()));
  }));
  (await setStatus(me.id, 'ringing'));
  (await publish(id));

  try {
    const call = await api.connect({
      from: agentPhone, to: customerPhone, callerId: cfg.outgoingNumber, customField: id,
      statusCallback: (await statusUrl()), timeOut: (await ringSec()), timeLimit: MAX_CALL_SEC,
    });
    (await db.prepare(`UPDATE calls SET provider_call_id = COALESCE(provider_call_id, ?), status = CASE WHEN status = 'initiated' THEN 'ringing' ELSE status END,
      provider_status = COALESCE(provider_status, ?) WHERE id = ?`).run(call.Sid, String(call.Status || 'queued').toLowerCase(), id));
  } catch (e) {
    const msg = (await providerFailure(e));
    // end_reason is a short code; Exotel's own message goes to provider_error so the agent sees why at once.
    (await db.prepare(`UPDATE calls SET status = 'failed', provider_status = 'api_error', end_reason = 'provider_refused', provider_error = ?, ended_at = ?,
      disposition_status = 'not_required' WHERE id = ? AND status IN ('initiated','ringing')`).run(String(msg).slice(0, 300), nowIso(), id));
    if ((await userRow(me.id))?.agent_status === 'ringing') (await setStatus(me.id, 'available'));
    const failed = (await publish(id));
    hub.toUser(me.id, 'call:ended', { call: failed, reason: 'provider_refused', message: msg });
    throw httpError(e instanceof ExotelError && e.code === 'PROVIDER_RATE_LIMITED' ? 429 : 502, `Exotel could not place the call: ${msg}`, e.code || 'PROVIDER_ERROR');
  }
  const view = (await publish(id));
  hub.toUser(me.id, 'call:provider', { call: view, stage: 'ringing_agent' });
  return view;
}

/** Ends a live Exotel call from the web app (hangs up every active leg). */
export async function hangup(user, callId) {
  const c = (await callRow(callId));
  if (!c || c.provider !== 'exotel' || c.employee_id !== user.id || !OPEN.includes(c.status)) throw httpError(409, 'This call is not live', 'NOT_LIVE');
  if (!c.provider_call_id) throw httpError(409, 'Exotel has not started this call yet. Try again in a moment.', 'NOT_LIVE');
  try { await (await client()).hangup(c.provider_call_id); } catch (e) {
    throw httpError(502, `Exotel could not end the call: ${(await providerFailure(e))}. End it on your phone.`, e.code || 'PROVIDER_ERROR');
  }
  return { ok: true };
}

// ── Webhook: status callback (StatusCallbackContentType=application/json) ───
async function firstSeen({ key, sid, callId, type, status }) {
  return (await ignoreDuplicate(getDb().prepare(`INSERT INTO provider_events (dedup_key, provider, provider_call_id, call_id, event_type, status, received_at)
    VALUES (?, 'exotel', ?, ?, ?, ?, ?)`).run(key, sid || null, callId || null, type, status || null, nowIso()))).changes > 0;
}
const setOutcome = async (key, outcome) => (await getDb().prepare('UPDATE provider_events SET outcome = ? WHERE dedup_key = ?').run(outcome, key));

export async function handleStatusCallback(p) {
  const sid = String(p.CallSid || '').slice(0, 80);
  const eventType = String(p.EventType || 'terminal').toLowerCase();
  const status = String(p.Status || '').toLowerCase().slice(0, 64);
  if (!sid) throw httpError(400, 'CallSid is required');
  const call = (isUuid(p.CustomField) ? (await callRow(p.CustomField)) : null) || (await byProviderId(sid));
  const key = `exotel:${sid}:status:${eventType}:${status}`;
  (await recordWebhookReceived());
  if (!(await firstSeen({ key, sid, callId: call?.id, type: `status.${eventType}`, status }))) return { duplicate: true };
  if (!call || call.provider !== 'exotel') { (await setOutcome(key, 'unmatched')); return { unmatched: true }; }
  if (!call.provider_call_id) (await getDb().prepare('UPDATE calls SET provider_call_id = ? WHERE id = ? AND provider_call_id IS NULL').run(sid, call.id));

  if (eventType === 'answered') {
    const r = (await getDb().prepare(`UPDATE calls SET provider_status = 'in-progress' WHERE id = ? AND status IN ('initiated','ringing')`).run(call.id));
    if (r.changes) {
      (await setStatus(call.employee_id, 'on_call'));
      const view = (await publish(call.id));
      hub.toUser(call.employee_id, 'call:connected', { call: view, provider: 'exotel' });
    }
    (await setOutcome(key, r.changes ? 'applied' : 'ignored_late'));
    return { applied: Boolean(r.changes) };
  }
  const applied = (await applyTerminal((await callRow(call.id)), {
    status, conversationSec: Number(p.ConversationDuration ?? p.Duration ?? 0) || 0, legs: Array.isArray(p.Legs) ? p.Legs : [], recordingUrl: p.RecordingUrl,
  }));
  (await setOutcome(key, applied ? 'applied' : 'ignored_late'));
  return { applied };
}

/**
 * Terminal outcome of an outbound Connect call. Leg 1 is the employee's phone, leg 2 the customer.
 * If the employee never answered, the customer was never dialled: no disposition is owed.
 */
export async function applyTerminal(call, { status, conversationSec = 0, legs = [], recordingUrl }) {
  const db = getDb();
  const leg = i => String(legs[i]?.Status || legs[i]?.Leg?.Status || '').toLowerCase();
  let final = EXOTEL_STATUS[status] || (status ? 'failed' : null);
  if (!final) return false;
  let reason = status;
  const agentLeg = leg(0);
  if (status === 'completed' && conversationSec <= 0 && leg(1) !== 'completed') final = 'missed';
  if (agentLeg && agentLeg !== 'completed' && conversationSec <= 0) { final = 'canceled'; reason = 'agent_unanswered'; }
  const connected = final === 'completed';
  const dispositionOwed = call.direction === 'outbound' ? final !== 'canceled' : connected;
  const now = Date.now();
  const answeredAt = connected ? new Date(now - conversationSec * 1000).toISOString() : null;
  const r = (await db.prepare(`UPDATE calls SET status = ?, provider_status = ?, end_reason = ?, ended_at = ?, duration_sec = ?,
      answered_at = COALESCE(answered_at, ?), ring_sec = CASE WHEN ring_sec = 0 THEN GREATEST(0, FLOOR(TIMESTAMPDIFF(MICROSECOND, STR_TO_DATE(LEFT(started_at, 23), '%Y-%m-%dT%H:%i:%s.%f'), STR_TO_DATE(LEFT(?, 23), '%Y-%m-%dT%H:%i:%s.%f')) / 1000000) - ?) ELSE ring_sec END,
      disposition_status = ?, ai_suggested_disposition = ?,
      recording_status = CASE WHEN ? THEN 'pending' ELSE recording_status END, recording_next_at = CASE WHEN ? THEN ? ELSE recording_next_at END,
      provider_recording_url = COALESCE(?, provider_recording_url)
    WHERE id = ? AND status IN (${fromStatesFor(final).map(() => '?').join(',')})`).run(
    final, status, reason, new Date(now).toISOString(), connected ? conversationSec : 0,
    answeredAt, new Date(now).toISOString(), connected ? conversationSec : 0,
    dispositionOwed ? 'awaiting_disposition' : 'not_required', connected ? null : SUGGESTION_FOR[final] || null,
    connected ? 1 : 0, connected ? 1 : 0, nowIso(), validRecordingUrl(recordingUrl), call.id, ...fromStatesFor(final)));
  if (!r.changes) {
    // Already final (duplicate/late): a recording URL that arrives late is still worth keeping.
    if (validRecordingUrl(recordingUrl)) (await db.prepare("UPDATE calls SET provider_recording_url = COALESCE(provider_recording_url, ?) WHERE id = ?").run(validRecordingUrl(recordingUrl), call.id));
    return false;
  }
  if (call.lead_id) (await db.prepare('UPDATE leads SET last_call_at = ? WHERE id = ?').run(call.started_at, call.lead_id));
  if (call.employee_id) (await setStatus(call.employee_id, dispositionOwed ? 'wrap_up' : (hub.isConnected(call.employee_id) ? 'available' : 'offline')));
  const view = (await publish(call.id));
  if (call.employee_id) hub.toUser(call.employee_id, 'call:ended', { call: view, reason: reason === 'agent_unanswered' ? 'agent_unanswered' : final === 'completed' ? 'completed' : final === 'busy' ? 'rejected' : 'no_answer' });
  if (connected) setImmediate(() => processRecordings().catch(e => logger.warn(`Recording sweep failed: ${e.message}`)));
  return true;
}

function validRecordingUrl(u) {
  if (!u || typeof u !== 'string') return null;
  try { return new URL(u).protocol === 'https:' ? u.slice(0, 1000) : null; } catch { return null; }
}

// ── Webhook: inbound routing (Connect applet, "dial whom" URL) ───────────────
/** Employees who can take a carrier call: active, Available, have a phone, not already on a call. */
async function routableForPhone(u) {
  return Boolean(u && u.is_active && u.agent_status === 'available' && !onLeave(u) && /^\+\d{8,15}$/.test(normalizeNumber(String(u.phone || ''))) && !(await agentOnLiveCall(u.id)));
}

async function pool(branchId) {
  const rows = (await getDb().prepare(`SELECT u.*, (SELECT MAX(c.started_at) FROM calls c WHERE c.employee_id = u.id) AS last_call
    FROM users u WHERE u.is_active = 1 AND u.agent_status = 'available' AND u.role IN ('employee','team_leader') ${branchId ? 'AND u.branch_id = ?' : ''}
    ORDER BY COALESCE(last_call, '') ASC`).all(...(branchId ? [branchId] : [])));
  const ids = [];
  for (const u of rows) if ((await routableForPhone(u))) ids.push(u.id);
  return ids;
}

/**
 * Exotel asks which number to ring for an inbound call. First request: create the call (idempotent on CallSid).
 * Each later request (after an unanswered attempt) frees the previous employee and offers the next one.
 * Returns { number } or { number: null } when nobody can take it (the flow then falls through to /passthru).
 */
/** route_attempts marker for the hand-off to ARIA's Twilio number. */
const ARIA_ATTEMPT = 'aria';

export async function dialWhom(p, opts = {}) {
  const db = getDb();
  const sid = String(p.CallSid || '').slice(0, 80);
  if (!sid) throw httpError(400, 'CallSid is required');
  (await recordWebhookReceived());
  const cfg = (await getTelephonyConfig());
  const from = normalizeNumber(String(p.CallFrom || p.From || ''));
  const digits = String(p.digits || p.Digits || '').replace(/\D/g, '').slice(0, 6);

  let call = (await byProviderId(sid));
  if (!call) {
    // One digit pressed at the call menu ("Press 1 for Sakas") is a menu key; anything longer is an extension, as before.
    const menuOption = digits.length === 1 ? (await resolveMenuKey(digits)) : null;
    const ext = menuOption ? '' : digits;
    const target = ext ? (await db.prepare('SELECT * FROM users WHERE extension = ? AND is_active = 1').get(ext)) : null;
    const menuUser = (await menuPerson(menuOption));
    const latestLead = () => db.prepare('SELECT * FROM leads WHERE phone = ? ORDER BY updated_at DESC LIMIT 1').get(from);
    const lead = target
      ? (await db.prepare('SELECT * FROM leads WHERE branch_id = ? AND phone = ?').get(target.branch_id, from))
      : menuUser
        ? ((await db.prepare('SELECT * FROM leads WHERE branch_id = ? AND phone = ?').get(menuUser.branch_id, from)) || (await latestLead()))
        : (await latestLead());
    const id = newId();
    try {
      (await db.prepare(`INSERT INTO calls (id, direction, mode, provider, provider_call_id, provider_status, central_number_used, customer_phone, lead_id, branch_id, dialed_extension, menu_key, menu_label, status, route_attempts, started_at)
        VALUES (?, 'inbound', 'human', 'exotel', ?, 'ringing', ?, ?, ?, ?, ?, ?, ?, 'ringing', '[]', ?)`).run(
        id, sid, cfg.incomingNumber, /^\+\d{8,15}$/.test(from) ? from : (from || 'unknown'), lead?.id || null, target?.branch_id || menuUser?.branch_id || lead?.branch_id || null, ext || null,
        menuOption?.key || null, menuOption?.label || null, nowIso()));
    } catch (e) { if (!String(e.message).includes('UNIQUE')) throw e; }
    call = (await byProviderId(sid));
  }
  if (!OPEN.includes(call.status)) return { number: null, callId: call.id };

  const tried = JSON.parse(call.route_attempts || '[]');
  // The previous attempt went unanswered: free that employee.
  const prev = tried[tried.length - 1];
  if (prev && (await userRow(prev))?.agent_status === 'ringing') { (await setStatus(prev, 'available')); hub.toUser(prev, 'call:canceled', { callId: call.id, reason: 'timeout' }); }
  // Human routing exhausted: ARIA's Twilio number, once, when overflow through Twilio is on and allows it now.
  const toAria = async () => {
    if (tried.includes(ARIA_ATTEMPT) || typeof opts.ariaNumber !== 'function') return null;
    const number = opts.ariaNumber();
    if (!number) return null;
    tried.push(ARIA_ATTEMPT);
    (await db.prepare('UPDATE calls SET route_attempts = ? WHERE id = ?').run(JSON.stringify(tried), call.id));
    handOffToTwilio({ ...call, route_attempts: JSON.stringify(tried) });
    logger.info(`Inbound call ${call.id}: nobody could answer; handing it to ARIA's Twilio number`);
    (await publish(call.id));
    return { number, callId: call.id, aria: true };
  };
  if (tried.length >= MAX_ROUTE_ATTEMPTS) return (await toAria()) || { number: null, callId: call.id };

  const lead = call.lead_id ? (await db.prepare('SELECT * FROM leads WHERE id = ?').get(call.lead_id)) : null;
  const target = call.dialed_extension ? (await db.prepare('SELECT * FROM users WHERE extension = ? AND is_active = 1').get(call.dialed_extension)) : null;
  const queue = [];
  if (target) queue.push(target.id);
  // The person (or department) the caller asked for at the call menu comes next; then the usual order.
  const menuOption = call.menu_key ? (await resolveMenuKey(call.menu_key)) : null;
  for (const id of (await menuCandidates(menuOption))) if (!queue.includes(id)) queue.push(id);
  if (lead?.assigned_to) {
    // The customer's own person first. If they are on leave, their backup (team leader) covers, with the brief.
    const owner = (await userRow(lead.assigned_to));
    if (onLeave(owner)) { const backup = (await backupFor(owner)); if (backup) queue.push(backup.id); }
    else queue.push(lead.assigned_to);
  }
  for (const id of (await pool(call.branch_id))) queue.push(id);

  for (const id of queue) {
    if (tried.includes(id) || !(await routableForPhone((await userRow(id))))) continue;
    // Atomic reservation: only one inbound call can claim an Available employee.
    if (!(await db.prepare("UPDATE users SET agent_status = 'ringing' WHERE id = ? AND agent_status = 'available'").run(id)).changes) continue;
    const u = (await userRow(id));
    tried.push(id);
    (await db.prepare(`UPDATE calls SET employee_id = ?, extension = ?, team_id = ?, branch_id = COALESCE(branch_id, ?), route_attempts = ? WHERE id = ?`)
      .run(u.id, u.extension, u.team_id, u.branch_id, JSON.stringify(tried), call.id));
    hub.presence(u);
    const view = (await publish(call.id));
    hub.toUser(u.id, 'call:incoming', { call: view, viaPhone: true });
    return { number: normalizeNumber(String(u.phone)), callId: call.id, employeeId: u.id };
  }
  (await db.prepare('UPDATE calls SET route_attempts = ? WHERE id = ?').run(JSON.stringify(tried), call.id));
  return (await toAria()) || { number: null, callId: call.id };
}

// ── Webhook: Passthru after the Connect applet (outcome of an inbound call) ──
/**
 * opts.overflow(): optional, decides whether a call nobody answered goes to ARIA ({ aria, reason }).
 * Returns outcome 'overflow' when it did; the webhook then answers 302 so the Exotel flow takes the ARIA branch.
 */
export async function passthru(p, opts = {}) {
  const db = getDb();
  const sid = String(p.CallSid || '').slice(0, 80);
  if (!sid) throw httpError(400, 'CallSid is required');
  (await recordWebhookReceived());
  const dialStatus = String(p.DialCallStatus || p.Status || '').toLowerCase().slice(0, 64);
  const key = `exotel:${sid}:passthru:${dialStatus || 'none'}`;
  let call = (await byProviderId(sid));
  if (!(await firstSeen({ key, sid, callId: call?.id, type: 'passthru', status: dialStatus }))) return { duplicate: true };
  if (!call) { (await dialWhom({ ...p, CallSid: sid })); call = (await byProviderId(sid)); }
  if (!OPEN.includes(call.status)) { (await setOutcome(key, 'ignored_late')); return { applied: false }; }

  const whom = normalizeNumber(String(p.DialWhomNumber || ''));
  const routed = JSON.parse(call.route_attempts || '[]');
  if (routed.includes(ARIA_ATTEMPT)) {
    if (dialStatus === 'completed') {
      // ARIA's Twilio number answered. Its own call (linked by parent_call_id) carries the outcome.
      (await db.prepare(`UPDATE calls SET status = 'missed', ended_at = ?, end_reason = 'overflow_aria', provider_status = 'overflow_aria',
        disposition_status = 'not_required' WHERE id = ? AND status IN ('initiated','ringing','answered')`).run(nowIso(), call.id));
      (await publish(call.id));
      (await setOutcome(key, 'overflow_aria'));
      return { applied: true, outcome: 'overflow_twilio' };
    }
    dropHandoff(call.id); // ARIA's leg was not answered either: the normal missed call and follow-up below
  }
  const agent = (whom && (await db.prepare('SELECT * FROM users WHERE phone = ? AND is_active = 1').get(whom))) || (await userRow(call.employee_id));
  const tried = JSON.parse(call.route_attempts || '[]');
  if (dialStatus === 'completed' && agent) {
    const dur = Math.max(0, Number(p.DialCallDuration || p.ConversationDuration || 0) || 0);
    const r = (await db.prepare(`UPDATE calls SET status = 'completed', provider_status = 'completed', end_reason = 'completed', employee_id = ?, extension = ?, team_id = ?,
        branch_id = COALESCE(branch_id, ?), answered_at = COALESCE(answered_at, ?), ended_at = ?, duration_sec = ?, disposition_status = 'awaiting_disposition',
        recording_status = 'pending', recording_next_at = ?, provider_recording_url = COALESCE(?, provider_recording_url)
      WHERE id = ? AND status IN ('initiated','ringing','answered')`).run(
      agent.id, agent.extension, agent.team_id, agent.branch_id, new Date(Date.now() - dur * 1000).toISOString(), nowIso(), dur, nowIso(), validRecordingUrl(p.RecordingUrl), call.id));
    if (!r.changes) { (await setOutcome(key, 'ignored_late')); return { applied: false }; }
    // A known caller without a lead becomes one, owned by whoever answered (Rule 9).
    (await tx(async () => { const fresh = (await callRow(call.id)); if (!fresh.lead_id) (await ensureLeadForCall(db, fresh, { owner: agent })); }));
    for (const id of tried) if (id !== agent.id && (await userRow(id))?.agent_status === 'ringing') (await setStatus(id, 'available'));
    (await setStatus(agent.id, 'wrap_up'));
    const view = (await publish(call.id));
    hub.toUser(agent.id, 'call:ended', { call: view, reason: 'completed' });
    setImmediate(() => processRecordings().catch(e => logger.warn(`Recording sweep failed: ${e.message}`)));
    (await setOutcome(key, 'applied'));
    return { applied: true, outcome: 'completed' };
  }
  // Nobody answered (or the caller hung up): one missed call and one call-back follow-up (the status guard
  // inside missCall's UPDATE plus this event's de-duplication make it exactly once).
  const lastRinging = tried.length ? tried[tried.length - 1] : null;
  const intendedAgentId = call.dialed_extension ? (await db.prepare('SELECT id FROM users WHERE extension = ?').get(call.dialed_extension))?.id : null;
  const fallback = async () => {
    (await missCall({
      id: call.id, intendedAgentId, tried, startedAt: new Date(call.started_at).getTime(),
      agentId: lastRinging && (await userRow(lastRinging))?.agent_status === 'ringing' ? lastRinging : null, customerSocketId: null,
    }, { reason: dialStatus === 'canceled' ? 'abandoned' : 'unanswered' }));
  };
  // Human routing is exhausted. A caller who hung up is not sent anywhere; otherwise ARIA may take the call.
  const decision = dialStatus !== 'canceled' && typeof opts.overflow === 'function' ? opts.overflow() : null;
  if (decision?.aria) {
    if (lastRinging && (await userRow(lastRinging))?.agent_status === 'ringing') { (await setStatus(lastRinging, 'available')); hub.toUser(lastRinging, 'call:canceled', { callId: call.id, reason: 'timeout' }); }
    (await claimForAria(call.id, sid, async () => { (await db.prepare("UPDATE calls SET status = 'ringing' WHERE id = ?").run(call.id)); (await fallback()); }));
    (await publish(call.id));
    (await setOutcome(key, 'overflow_aria'));
    return { applied: true, outcome: 'overflow', reason: decision.reason };
  }
  (await fallback());
  (await db.prepare("UPDATE calls SET provider_status = ?, end_reason = ? WHERE id = ?").run((dialStatus || 'no-answer').slice(0, 64), (dialStatus || 'no-answer').slice(0, 64), call.id));
  (await setOutcome(key, 'missed'));
  return { applied: true, outcome: 'missed', reason: decision?.reason };
}

// ── Recordings (provider-side; downloaded and served only through the authorised route) ──
const AUDIO_EXT = { 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav' };
let sweeping = false;

export async function processRecordings({ limit = 5 } = {}) {
  if (sweeping) return 0;
  sweeping = true;
  let done = 0;
  try {
    const db = getDb();
    const due = (await db.prepare(`SELECT * FROM calls WHERE provider = 'exotel' AND recording_status = 'pending' AND (recording_next_at IS NULL OR recording_next_at <= ?)
      ORDER BY recording_next_at LIMIT ?`).all(nowIso(), limit));
    for (const c of due) {
      const attempt = c.recording_attempts + 1;
      try {
        let url = c.provider_recording_url;
        if (!url && c.provider_call_id) url = validRecordingUrl((await (await client()).callDetails(c.provider_call_id)).RecordingUrl);
        if (!url) throw new ExotelError('Exotel has not published the recording yet', { code: 'RECORDING_NOT_READY' });
        const { buffer, contentType } = await (await client()).downloadRecording(url);
        const mime = AUDIO_EXT[contentType] ? (contentType === 'audio/x-wav' ? 'audio/wav' : contentType === 'audio/mp3' ? 'audio/mpeg' : contentType) : 'audio/mpeg';
        const key = `${c.id}.${AUDIO_EXT[mime] || 'mp3'}`;
        (await putRecording(key, buffer, mime));
        (await tx(async () => {
          (await ignoreDuplicate(db.prepare(`INSERT INTO call_recordings (id, call_id, branch_id, employee_id, storage_key, mime_type, size_bytes, duration_sec, qa_status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`).run(newId(), c.id, c.branch_id, c.employee_id, key, mime, buffer.length, c.duration_sec, nowIso())));
          // An ARIA call may already have a transcript-only review: attach the audio to it and keep its QA.
          (await db.prepare(`UPDATE call_recordings SET source = 'audio', storage_key = ?, mime_type = ?, size_bytes = ? WHERE call_id = ? AND source = 'transcript'`)
            .run(key, mime, buffer.length, c.id));
          (await db.prepare("UPDATE calls SET recording_status = 'available', recording_attempts = ?, recording_error = NULL, provider_recording_url = ? WHERE id = ?").run(attempt, url, c.id));
        }));
        done++;
        if ((await db.prepare('SELECT qa_status FROM call_recordings WHERE call_id = ?').get(c.id))?.qa_status === 'pending') onRecordingSaved(c.id);
      } catch (e) {
        const failed = attempt >= RECORDING_MAX_ATTEMPTS;
        (await db.prepare(`UPDATE calls SET recording_attempts = ?, recording_error = ?, recording_status = ?, recording_next_at = ? WHERE id = ?`)
          .run(attempt, String(e.message).slice(0, 200), failed ? 'failed' : 'pending', new Date(Date.now() + attempt * 60000).toISOString(), c.id));
        if (failed) { (await recordProviderError(`Recording for call ${c.id} could not be retrieved: ${e.message}`)); logger.warn(`Recording for call ${c.id} marked failed after ${attempt} attempts`); }
      }
    }
  } finally { sweeping = false; }
  return done;
}

// ── Reconciliation: open calls whose callbacks never arrived ─────────────────
export async function reconcileOpenCalls({ olderThanSec = 120 } = {}) {
  const db = getDb();
  const cutoff = new Date(Date.now() - olderThanSec * 1000).toISOString();
  const open = (await db.prepare(`SELECT * FROM calls WHERE provider = 'exotel' AND status IN ('initiated','ringing','answered') AND started_at <= ? LIMIT 20`).all(cutoff));
  let fixed = 0;
  for (const c of open) {
    if (!c.provider_call_id) {
      // Exotel never confirmed the call: it was not placed.
      const r = (await db.prepare(`UPDATE calls SET status = 'failed', end_reason = 'not_placed', ended_at = ?, disposition_status = 'not_required' WHERE id = ? AND status = 'initiated'`).run(nowIso(), c.id));
      if (r.changes && c.employee_id && (await userRow(c.employee_id))?.agent_status === 'ringing') (await setStatus(c.employee_id, 'available'));
      if (r.changes) { (await publish(c.id)); fixed++; }
      continue;
    }
    try {
      const d = await (await client()).callDetails(c.provider_call_id);
      const status = String(d.Status || '').toLowerCase();
      if (!EXOTEL_STATUS[status]) continue; // still in progress
      if (c.direction === 'inbound') {
        if ((await passthru({ CallSid: c.provider_call_id, DialCallStatus: status, DialCallDuration: d.Details?.ConversationDuration ?? d.Duration, RecordingUrl: d.RecordingUrl })).applied) fixed++;
      } else {
        const legs = (d.Details?.Legs || []).map(l => ({ Status: l?.Leg?.Status || l?.Status }));
        if ((await applyTerminal(c, { status, conversationSec: Number(d.Details?.ConversationDuration ?? d.Duration ?? 0) || 0, legs, recordingUrl: d.RecordingUrl }))) fixed++;
      }
    } catch (e) {
      (await providerFailure(e));
      if (e.code === 'PROVIDER_RATE_LIMITED') break;
    }
  }
  return fixed;
}

export async function testConnection() {
  try {
    await (await client()).ping();
    return { ok: true, message: 'Exotel accepted the account details.' };
  } catch (e) {
    return { ok: false, message: e.status ? e.message : (await providerFailure(e)), code: e.code || 'PROVIDER_ERROR' };
  }
}

/** Background sweeps: reconciliation and recording retrieval. Started by the server, not in tests. */
export async function startExotelWorker() {
  const run = async () => {
    if ((await getTelephonyConfig())?.provider !== 'exotel' && !(await getDb().prepare("SELECT 1 FROM calls WHERE provider = 'exotel' AND (status IN ('initiated','ringing','answered') OR recording_status = 'pending') LIMIT 1").get())) return;
    reconcileOpenCalls().catch(e => logger.warn(`Exotel reconciliation failed: ${e.message}`));
    processRecordings().catch(e => logger.warn(`Exotel recording sweep failed: ${e.message}`));
  };
  (await run());
  return setInterval(() => { run().catch(e => logger.warn(`Exotel worker tick failed: ${e.message}`)); }, 60000).unref();
}
