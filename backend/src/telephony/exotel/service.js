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
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { getDb, newId, nowIso, tx } from '../../db/index.js';
import { callView, recordingsDir, ensureLeadForCall } from '../../repositories/callRepository.js';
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

// ── Injection points (tests replace the HTTP layer and the analysis queue) ──
let fetchImpl = (...a) => globalThis.fetch(...a);
let onRecordingSaved = () => {};
export function _setFetch(fn) { fetchImpl = fn; }
export function setRecordingHandler(fn) { onRecordingSaved = fn; }

/** The configured Exotel client, for ARIA's AgentStream calls. */
export function ariaExotelClient() { return client(); }

function client() {
  const creds = exotelCredentials();
  if (!creds.complete) throw httpError(409, 'Exotel is selected but its account details are missing. Ask the Super Admin to finish Central telephony.', 'PROVIDER_NOT_CONFIGURED');
  const api = createExotelClient(creds, { fetchImpl });
  // Phase 8: last line of defence. No outbound call reaches Exotel for a number on the Do Not Call list,
  // whichever path asked for it (Connect rings `to`; AgentStream rings `from`, the customer).
  return {
    ...api,
    connect: opts => { assertCallable(opts.to, { path: 'exotel_connect' }); return api.connect(opts); },
    connectStream: opts => { assertCallable(opts.from, { path: 'exotel_aria' }); return api.connectStream(opts); },
  };
}

const ringSec = () => getTelephonyConfig()?.ringTimeoutSec || 25;
const MAX_CALL_SEC = Number(process.env.EXOTEL_MAX_CALL_SEC) || 3600;
const MAX_ROUTE_ATTEMPTS = Number(process.env.EXOTEL_MAX_ROUTE_ATTEMPTS) || 3;
const RECORDING_MAX_ATTEMPTS = 6;
const isUuid = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
const callRow = id => getDb().prepare('SELECT * FROM calls WHERE id = ?').get(id);
const byProviderId = sid => (sid ? getDb().prepare("SELECT * FROM calls WHERE provider = 'exotel' AND provider_call_id = ?").get(sid) : null);
const statusUrl = () => {
  const base = publicBaseUrl(); const token = exotelWebhookToken({ create: true });
  return base && token ? `${base}/api/telephony/exotel/status?t=${token}` : undefined;
};

function providerFailure(e) {
  const msg = e instanceof ExotelError ? e.message : 'Unexpected error talking to Exotel';
  recordProviderError(msg);
  return msg;
}

// ── Outbound (Connect Two Numbers) ───────────────────────────────────────────
export async function dialOutbound(user, scope, { leadId, phone }, cfg) {
  const { me, lead, customerPhone } = prepareOutbound(user, scope, { leadId, phone });
  const agentPhone = normalizeNumber(String(me.phone || ''));
  if (!/^\+\d{8,15}$/.test(agentPhone)) {
    throw httpError(409, 'Add your mobile number to your profile first. With Exotel, your phone rings and then connects you to the customer.', 'AGENT_PHONE_MISSING');
  }
  assertLiveCallAllowed(agentPhone, customerPhone);
  const api = client(); // fails fast if the account is incomplete

  const db = getDb();
  const id = newId();
  // Reserve the agent and create the call atomically, so two clicks cannot start two calls.
  tx(() => {
    const ok = db.prepare("UPDATE users SET agent_status = 'ringing' WHERE id = ? AND agent_status NOT IN ('ringing','on_call','wrap_up')").run(me.id).changes;
    if (!ok || agentOnLiveCall(me.id)) throw httpError(409, 'You are already on a call', 'AGENT_BUSY');
    db.prepare(`INSERT INTO calls (id, direction, mode, provider, central_number_used, customer_phone, lead_id, branch_id, team_id, employee_id, extension, status, provider_status, started_at)
      VALUES (?, 'outbound', 'human', 'exotel', ?, ?, ?, ?, ?, ?, ?, 'initiated', 'queued', ?)`).run(
      id, cfg.outgoingNumber, customerPhone, lead?.id || null, lead?.branch_id || me.branch_id || null, me.team_id || null, me.id, me.extension, nowIso());
  });
  setStatus(me.id, 'ringing');
  publish(id);

  try {
    const call = await api.connect({
      from: agentPhone, to: customerPhone, callerId: cfg.outgoingNumber, customField: id,
      statusCallback: statusUrl(), timeOut: ringSec(), timeLimit: MAX_CALL_SEC,
    });
    db.prepare(`UPDATE calls SET provider_call_id = COALESCE(provider_call_id, ?), status = CASE WHEN status = 'initiated' THEN 'ringing' ELSE status END,
      provider_status = COALESCE(provider_status, ?) WHERE id = ?`).run(call.Sid, String(call.Status || 'queued').toLowerCase(), id);
  } catch (e) {
    const msg = providerFailure(e);
    db.prepare(`UPDATE calls SET status = 'failed', provider_status = 'api_error', end_reason = ?, ended_at = ?, disposition_status = 'not_required'
      WHERE id = ? AND status IN ('initiated','ringing')`).run(msg, nowIso(), id);
    if (userRow(me.id)?.agent_status === 'ringing') setStatus(me.id, 'available');
    publish(id);
    throw httpError(e instanceof ExotelError && e.code === 'PROVIDER_RATE_LIMITED' ? 429 : 502, `Exotel could not place the call: ${msg}`, e.code || 'PROVIDER_ERROR');
  }
  const view = publish(id);
  hub.toUser(me.id, 'call:provider', { call: view, stage: 'ringing_agent' });
  return view;
}

/** Ends a live Exotel call from the web app (hangs up every active leg). */
export async function hangup(user, callId) {
  const c = callRow(callId);
  if (!c || c.provider !== 'exotel' || c.employee_id !== user.id || !OPEN.includes(c.status)) throw httpError(409, 'This call is not live', 'NOT_LIVE');
  if (!c.provider_call_id) throw httpError(409, 'Exotel has not started this call yet. Try again in a moment.', 'NOT_LIVE');
  try { await client().hangup(c.provider_call_id); } catch (e) {
    throw httpError(502, `Exotel could not end the call: ${providerFailure(e)}. End it on your phone.`, e.code || 'PROVIDER_ERROR');
  }
  return { ok: true };
}

// ── Webhook: status callback (StatusCallbackContentType=application/json) ───
function firstSeen({ key, sid, callId, type, status }) {
  return getDb().prepare(`INSERT OR IGNORE INTO provider_events (dedup_key, provider, provider_call_id, call_id, event_type, status, received_at)
    VALUES (?, 'exotel', ?, ?, ?, ?, ?)`).run(key, sid || null, callId || null, type, status || null, nowIso()).changes > 0;
}
const setOutcome = (key, outcome) => getDb().prepare('UPDATE provider_events SET outcome = ? WHERE dedup_key = ?').run(outcome, key);

export function handleStatusCallback(p) {
  const sid = String(p.CallSid || '').slice(0, 80);
  const eventType = String(p.EventType || 'terminal').toLowerCase();
  const status = String(p.Status || '').toLowerCase();
  if (!sid) throw httpError(400, 'CallSid is required');
  const call = (isUuid(p.CustomField) ? callRow(p.CustomField) : null) || byProviderId(sid);
  const key = `exotel:${sid}:status:${eventType}:${status}`;
  recordWebhookReceived();
  if (!firstSeen({ key, sid, callId: call?.id, type: `status.${eventType}`, status })) return { duplicate: true };
  if (!call || call.provider !== 'exotel') { setOutcome(key, 'unmatched'); return { unmatched: true }; }
  if (!call.provider_call_id) getDb().prepare('UPDATE calls SET provider_call_id = ? WHERE id = ? AND provider_call_id IS NULL').run(sid, call.id);

  if (eventType === 'answered') {
    const r = getDb().prepare(`UPDATE calls SET provider_status = 'in-progress' WHERE id = ? AND status IN ('initiated','ringing')`).run(call.id);
    if (r.changes) {
      setStatus(call.employee_id, 'on_call');
      const view = publish(call.id);
      hub.toUser(call.employee_id, 'call:connected', { call: view, provider: 'exotel' });
    }
    setOutcome(key, r.changes ? 'applied' : 'ignored_late');
    return { applied: Boolean(r.changes) };
  }
  const applied = applyTerminal(callRow(call.id), {
    status, conversationSec: Number(p.ConversationDuration ?? p.Duration ?? 0) || 0, legs: Array.isArray(p.Legs) ? p.Legs : [], recordingUrl: p.RecordingUrl,
  });
  setOutcome(key, applied ? 'applied' : 'ignored_late');
  return { applied };
}

/**
 * Terminal outcome of an outbound Connect call. Leg 1 is the employee's phone, leg 2 the customer.
 * If the employee never answered, the customer was never dialled: no disposition is owed.
 */
export function applyTerminal(call, { status, conversationSec = 0, legs = [], recordingUrl }) {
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
  const r = db.prepare(`UPDATE calls SET status = ?, provider_status = ?, end_reason = ?, ended_at = ?, duration_sec = ?,
      answered_at = COALESCE(answered_at, ?), ring_sec = CASE WHEN ring_sec = 0 THEN MAX(0, CAST((julianday(?) - julianday(started_at)) * 86400 AS INTEGER) - ?) ELSE ring_sec END,
      disposition_status = ?, ai_suggested_disposition = ?,
      recording_status = CASE WHEN ? THEN 'pending' ELSE recording_status END, recording_next_at = CASE WHEN ? THEN ? ELSE recording_next_at END,
      provider_recording_url = COALESCE(?, provider_recording_url)
    WHERE id = ? AND status IN (${fromStatesFor(final).map(() => '?').join(',')})`).run(
    final, status, reason, new Date(now).toISOString(), connected ? conversationSec : 0,
    answeredAt, new Date(now).toISOString(), connected ? conversationSec : 0,
    dispositionOwed ? 'awaiting_disposition' : 'not_required', connected ? null : SUGGESTION_FOR[final] || null,
    connected ? 1 : 0, connected ? 1 : 0, nowIso(), validRecordingUrl(recordingUrl), call.id, ...fromStatesFor(final));
  if (!r.changes) {
    // Already final (duplicate/late): a recording URL that arrives late is still worth keeping.
    if (validRecordingUrl(recordingUrl)) db.prepare("UPDATE calls SET provider_recording_url = COALESCE(provider_recording_url, ?) WHERE id = ?").run(validRecordingUrl(recordingUrl), call.id);
    return false;
  }
  if (call.lead_id) db.prepare('UPDATE leads SET last_call_at = ? WHERE id = ?').run(call.started_at, call.lead_id);
  if (call.employee_id) setStatus(call.employee_id, dispositionOwed ? 'wrap_up' : (hub.isConnected(call.employee_id) ? 'available' : 'offline'));
  const view = publish(call.id);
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
function routableForPhone(u) {
  return Boolean(u && u.is_active && u.agent_status === 'available' && /^\+\d{8,15}$/.test(normalizeNumber(String(u.phone || ''))) && !agentOnLiveCall(u.id));
}

function pool(branchId) {
  const rows = getDb().prepare(`SELECT u.*, (SELECT MAX(c.started_at) FROM calls c WHERE c.employee_id = u.id) AS last_call
    FROM users u WHERE u.is_active = 1 AND u.agent_status = 'available' AND u.role IN ('employee','team_leader') ${branchId ? 'AND u.branch_id = ?' : ''}
    ORDER BY COALESCE(last_call, '') ASC`).all(...(branchId ? [branchId] : []));
  return rows.filter(routableForPhone).map(u => u.id);
}

/**
 * Exotel asks which number to ring for an inbound call. First request: create the call (idempotent on CallSid).
 * Each later request (after an unanswered attempt) frees the previous employee and offers the next one.
 * Returns { number } or { number: null } when nobody can take it (the flow then falls through to /passthru).
 */
export function dialWhom(p) {
  const db = getDb();
  const sid = String(p.CallSid || '').slice(0, 80);
  if (!sid) throw httpError(400, 'CallSid is required');
  recordWebhookReceived();
  const cfg = getTelephonyConfig();
  const from = normalizeNumber(String(p.CallFrom || p.From || ''));
  const digits = String(p.digits || p.Digits || '').replace(/\D/g, '').slice(0, 6);

  let call = byProviderId(sid);
  if (!call) {
    const target = digits ? db.prepare('SELECT * FROM users WHERE extension = ? AND is_active = 1').get(digits) : null;
    const lead = target
      ? db.prepare('SELECT * FROM leads WHERE branch_id = ? AND phone = ?').get(target.branch_id, from)
      : db.prepare('SELECT * FROM leads WHERE phone = ? ORDER BY updated_at DESC LIMIT 1').get(from);
    const id = newId();
    try {
      db.prepare(`INSERT INTO calls (id, direction, mode, provider, provider_call_id, provider_status, central_number_used, customer_phone, lead_id, branch_id, dialed_extension, status, route_attempts, started_at)
        VALUES (?, 'inbound', 'human', 'exotel', ?, 'ringing', ?, ?, ?, ?, ?, 'ringing', '[]', ?)`).run(
        id, sid, cfg.incomingNumber, /^\+\d{8,15}$/.test(from) ? from : (from || 'unknown'), lead?.id || null, target?.branch_id || lead?.branch_id || null, digits || null, nowIso());
    } catch (e) { if (!String(e.message).includes('UNIQUE')) throw e; }
    call = byProviderId(sid);
  }
  if (!OPEN.includes(call.status)) return { number: null, callId: call.id };

  const tried = JSON.parse(call.route_attempts || '[]');
  // The previous attempt went unanswered: free that employee.
  const prev = tried[tried.length - 1];
  if (prev && userRow(prev)?.agent_status === 'ringing') { setStatus(prev, 'available'); hub.toUser(prev, 'call:canceled', { callId: call.id, reason: 'timeout' }); }
  if (tried.length >= MAX_ROUTE_ATTEMPTS) return { number: null, callId: call.id };

  const lead = call.lead_id ? db.prepare('SELECT * FROM leads WHERE id = ?').get(call.lead_id) : null;
  const target = call.dialed_extension ? db.prepare('SELECT * FROM users WHERE extension = ? AND is_active = 1').get(call.dialed_extension) : null;
  const queue = [];
  if (target) queue.push(target.id);
  if (lead?.assigned_to) queue.push(lead.assigned_to);
  for (const id of pool(call.branch_id)) queue.push(id);

  for (const id of queue) {
    if (tried.includes(id) || !routableForPhone(userRow(id))) continue;
    // Atomic reservation: only one inbound call can claim an Available employee.
    if (!db.prepare("UPDATE users SET agent_status = 'ringing' WHERE id = ? AND agent_status = 'available'").run(id).changes) continue;
    const u = userRow(id);
    tried.push(id);
    db.prepare(`UPDATE calls SET employee_id = ?, extension = ?, team_id = ?, branch_id = COALESCE(branch_id, ?), route_attempts = ? WHERE id = ?`)
      .run(u.id, u.extension, u.team_id, u.branch_id, JSON.stringify(tried), call.id);
    hub.presence(u);
    const view = publish(call.id);
    hub.toUser(u.id, 'call:incoming', { call: view, viaPhone: true });
    return { number: normalizeNumber(String(u.phone)), callId: call.id, employeeId: u.id };
  }
  db.prepare('UPDATE calls SET route_attempts = ? WHERE id = ?').run(JSON.stringify(tried), call.id);
  return { number: null, callId: call.id };
}

// ── Webhook: Passthru after the Connect applet (outcome of an inbound call) ──
/**
 * opts.overflow(): optional, decides whether a call nobody answered goes to ARIA ({ aria, reason }).
 * Returns outcome 'overflow' when it did; the webhook then answers 302 so the Exotel flow takes the ARIA branch.
 */
export function passthru(p, opts = {}) {
  const db = getDb();
  const sid = String(p.CallSid || '').slice(0, 80);
  if (!sid) throw httpError(400, 'CallSid is required');
  recordWebhookReceived();
  const dialStatus = String(p.DialCallStatus || p.Status || '').toLowerCase();
  const key = `exotel:${sid}:passthru:${dialStatus || 'none'}`;
  let call = byProviderId(sid);
  if (!firstSeen({ key, sid, callId: call?.id, type: 'passthru', status: dialStatus })) return { duplicate: true };
  if (!call) { dialWhom({ ...p, CallSid: sid }); call = byProviderId(sid); }
  if (!OPEN.includes(call.status)) { setOutcome(key, 'ignored_late'); return { applied: false }; }

  const whom = normalizeNumber(String(p.DialWhomNumber || ''));
  const agent = (whom && db.prepare('SELECT * FROM users WHERE phone = ? AND is_active = 1').get(whom)) || userRow(call.employee_id);
  const tried = JSON.parse(call.route_attempts || '[]');
  if (dialStatus === 'completed' && agent) {
    const dur = Math.max(0, Number(p.DialCallDuration || p.ConversationDuration || 0) || 0);
    const r = db.prepare(`UPDATE calls SET status = 'completed', provider_status = 'completed', end_reason = 'completed', employee_id = ?, extension = ?, team_id = ?,
        branch_id = COALESCE(branch_id, ?), answered_at = COALESCE(answered_at, ?), ended_at = ?, duration_sec = ?, disposition_status = 'awaiting_disposition',
        recording_status = 'pending', recording_next_at = ?, provider_recording_url = COALESCE(?, provider_recording_url)
      WHERE id = ? AND status IN ('initiated','ringing','answered')`).run(
      agent.id, agent.extension, agent.team_id, agent.branch_id, new Date(Date.now() - dur * 1000).toISOString(), nowIso(), dur, nowIso(), validRecordingUrl(p.RecordingUrl), call.id);
    if (!r.changes) { setOutcome(key, 'ignored_late'); return { applied: false }; }
    // A known caller without a lead becomes one, owned by whoever answered (Rule 9).
    tx(() => { const fresh = callRow(call.id); if (!fresh.lead_id) ensureLeadForCall(db, fresh, { owner: agent }); });
    for (const id of tried) if (id !== agent.id && userRow(id)?.agent_status === 'ringing') setStatus(id, 'available');
    setStatus(agent.id, 'wrap_up');
    const view = publish(call.id);
    hub.toUser(agent.id, 'call:ended', { call: view, reason: 'completed' });
    setImmediate(() => processRecordings().catch(e => logger.warn(`Recording sweep failed: ${e.message}`)));
    setOutcome(key, 'applied');
    return { applied: true, outcome: 'completed' };
  }
  // Nobody answered (or the caller hung up): one missed call and one call-back follow-up (the status guard
  // inside missCall's UPDATE plus this event's de-duplication make it exactly once).
  const lastRinging = tried.length ? tried[tried.length - 1] : null;
  const intendedAgentId = call.dialed_extension ? db.prepare('SELECT id FROM users WHERE extension = ?').get(call.dialed_extension)?.id : null;
  const fallback = () => {
    missCall({
      id: call.id, intendedAgentId, tried, startedAt: new Date(call.started_at).getTime(),
      agentId: lastRinging && userRow(lastRinging)?.agent_status === 'ringing' ? lastRinging : null, customerSocketId: null,
    }, { reason: dialStatus === 'canceled' ? 'abandoned' : 'unanswered' });
  };
  // Human routing is exhausted. A caller who hung up is not sent anywhere; otherwise ARIA may take the call.
  const decision = dialStatus !== 'canceled' && typeof opts.overflow === 'function' ? opts.overflow() : null;
  if (decision?.aria) {
    if (lastRinging && userRow(lastRinging)?.agent_status === 'ringing') { setStatus(lastRinging, 'available'); hub.toUser(lastRinging, 'call:canceled', { callId: call.id, reason: 'timeout' }); }
    claimForAria(call.id, sid, () => { db.prepare("UPDATE calls SET status = 'ringing' WHERE id = ?").run(call.id); fallback(); });
    publish(call.id);
    setOutcome(key, 'overflow_aria');
    return { applied: true, outcome: 'overflow', reason: decision.reason };
  }
  fallback();
  db.prepare("UPDATE calls SET provider_status = ?, end_reason = ? WHERE id = ?").run(dialStatus || 'no-answer', dialStatus || 'no-answer', call.id);
  setOutcome(key, 'missed');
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
    const due = db.prepare(`SELECT * FROM calls WHERE provider = 'exotel' AND recording_status = 'pending' AND (recording_next_at IS NULL OR recording_next_at <= ?)
      ORDER BY recording_next_at LIMIT ?`).all(nowIso(), limit);
    for (const c of due) {
      const attempt = c.recording_attempts + 1;
      try {
        let url = c.provider_recording_url;
        if (!url && c.provider_call_id) url = validRecordingUrl((await client().callDetails(c.provider_call_id)).RecordingUrl);
        if (!url) throw new ExotelError('Exotel has not published the recording yet', { code: 'RECORDING_NOT_READY' });
        const { buffer, contentType } = await client().downloadRecording(url);
        const mime = AUDIO_EXT[contentType] ? (contentType === 'audio/x-wav' ? 'audio/wav' : contentType === 'audio/mp3' ? 'audio/mpeg' : contentType) : 'audio/mpeg';
        const key = `${c.id}.${AUDIO_EXT[mime] || 'mp3'}`;
        mkdirSync(recordingsDir(), { recursive: true });
        writeFileSync(path.join(recordingsDir(), key), buffer);
        tx(() => {
          db.prepare(`INSERT OR IGNORE INTO call_recordings (id, call_id, branch_id, employee_id, storage_key, mime_type, size_bytes, duration_sec, qa_status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`).run(newId(), c.id, c.branch_id, c.employee_id, key, mime, buffer.length, c.duration_sec, nowIso());
          // An ARIA call may already have a transcript-only review: attach the audio to it and keep its QA.
          db.prepare(`UPDATE call_recordings SET source = 'audio', storage_key = ?, mime_type = ?, size_bytes = ? WHERE call_id = ? AND source = 'transcript'`)
            .run(key, mime, buffer.length, c.id);
          db.prepare("UPDATE calls SET recording_status = 'available', recording_attempts = ?, recording_error = NULL, provider_recording_url = ? WHERE id = ?").run(attempt, url, c.id);
        });
        done++;
        if (db.prepare('SELECT qa_status FROM call_recordings WHERE call_id = ?').get(c.id)?.qa_status === 'pending') onRecordingSaved(c.id);
      } catch (e) {
        const failed = attempt >= RECORDING_MAX_ATTEMPTS;
        db.prepare(`UPDATE calls SET recording_attempts = ?, recording_error = ?, recording_status = ?, recording_next_at = ? WHERE id = ?`)
          .run(attempt, String(e.message).slice(0, 200), failed ? 'failed' : 'pending', new Date(Date.now() + attempt * 60000).toISOString(), c.id);
        if (failed) { recordProviderError(`Recording for call ${c.id} could not be retrieved: ${e.message}`); logger.warn(`Recording for call ${c.id} marked failed after ${attempt} attempts`); }
      }
    }
  } finally { sweeping = false; }
  return done;
}

// ── Reconciliation: open calls whose callbacks never arrived ─────────────────
export async function reconcileOpenCalls({ olderThanSec = 120 } = {}) {
  const db = getDb();
  const cutoff = new Date(Date.now() - olderThanSec * 1000).toISOString();
  const open = db.prepare(`SELECT * FROM calls WHERE provider = 'exotel' AND status IN ('initiated','ringing','answered') AND started_at <= ? LIMIT 20`).all(cutoff);
  let fixed = 0;
  for (const c of open) {
    if (!c.provider_call_id) {
      // Exotel never confirmed the call: it was not placed.
      const r = db.prepare(`UPDATE calls SET status = 'failed', end_reason = 'not_placed', ended_at = ?, disposition_status = 'not_required' WHERE id = ? AND status = 'initiated'`).run(nowIso(), c.id);
      if (r.changes && c.employee_id && userRow(c.employee_id)?.agent_status === 'ringing') setStatus(c.employee_id, 'available');
      if (r.changes) { publish(c.id); fixed++; }
      continue;
    }
    try {
      const d = await client().callDetails(c.provider_call_id);
      const status = String(d.Status || '').toLowerCase();
      if (!EXOTEL_STATUS[status]) continue; // still in progress
      if (c.direction === 'inbound') {
        if (passthru({ CallSid: c.provider_call_id, DialCallStatus: status, DialCallDuration: d.Details?.ConversationDuration ?? d.Duration, RecordingUrl: d.RecordingUrl }).applied) fixed++;
      } else {
        const legs = (d.Details?.Legs || []).map(l => ({ Status: l?.Leg?.Status || l?.Status }));
        if (applyTerminal(c, { status, conversationSec: Number(d.Details?.ConversationDuration ?? d.Duration ?? 0) || 0, legs, recordingUrl: d.RecordingUrl })) fixed++;
      }
    } catch (e) {
      providerFailure(e);
      if (e.code === 'PROVIDER_RATE_LIMITED') break;
    }
  }
  return fixed;
}

export async function testConnection() {
  try {
    await client().ping();
    return { ok: true, message: 'Exotel accepted the account details.' };
  } catch (e) {
    return { ok: false, message: e.status ? e.message : providerFailure(e), code: e.code || 'PROVIDER_ERROR' };
  }
}

/** Background sweeps: reconciliation and recording retrieval. Started by the server, not in tests. */
export function startExotelWorker() {
  const run = () => {
    if (getTelephonyConfig()?.provider !== 'exotel' && !getDb().prepare("SELECT 1 FROM calls WHERE provider = 'exotel' AND (status IN ('initiated','ringing','answered') OR recording_status = 'pending') LIMIT 1").get()) return;
    reconcileOpenCalls().catch(e => logger.warn(`Exotel reconciliation failed: ${e.message}`));
    processRecordings().catch(e => logger.warn(`Exotel recording sweep failed: ${e.message}`));
  };
  run();
  return setInterval(run, 60000).unref();
}
