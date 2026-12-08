// Live call control for the built-in simulator provider.
//
// Call rows live in SQLite; what only matters while a call is live (ring timers,
// which browser tab holds the audio) lives in memory here. Every call goes out on
// the central outgoing number and comes in on the central incoming number (Rules 2–3).
//
// Inbound routing:
//   1. Caller keyed an extension and that person is available → ring them.
//   2. Otherwise a known caller's lead owner, if available (sticky agent).
//   3. Otherwise round-robin (longest idle first) over available agents of the
//      extension's / lead's branch, or of the whole organisation for unknown callers.
//   Nobody answers → the call is logged missed and a call-back follow-up is created.
import { getDb, newId, nowIso, tx } from '../db/index.js';
import { getTelephonyConfig } from '../repositories/telephonyConfigRepository.js';
import { findVisibleLead, addInteraction } from '../repositories/leadRepository.js';
import { callView, ensureLeadForCall, hasPendingDisposition, systemFollowUp } from '../repositories/callRepository.js';
import { scopeWhere } from '../auth/scope.js';
import { httpError } from '../utils/httpError.js';
import { normalizeNumber } from '../services/twilioService.js';
import { assertCallable } from '../compliance/suppression.js';
import { logger } from '../utils/logger.js';
import * as hub from './hub.js';
import * as exotel from './exotel/service.js';

const live = new Map();        // callId -> live call state
const handsets = new Map();    // customer socketId -> { phone, anyNumber, callId }
const lastOffered = new Map(); // userId -> ms; round-robin rotates to whoever was offered a call longest ago

const PROVIDER_LABEL = { twilio: 'Twilio', exotel: 'Exotel', plivo: 'Plivo' };
const ringMs = () => Number(process.env.RING_TIMEOUT_MS) || (getTelephonyConfig()?.ringTimeoutSec || 25) * 1000;
export const userRow = id => (id ? getDb().prepare('SELECT * FROM users WHERE id = ?').get(id) : null);
/** On a call: a live simulator call in memory, or an open carrier call (Exotel) in the database. */
export const agentOnLiveCall = userId => [...live.values()].some(c => c.agentId === userId)
  || Boolean(getDb().prepare("SELECT 1 FROM calls WHERE employee_id = ? AND provider <> 'simulator' AND status IN ('initiated','ringing','answered') LIMIT 1").get(userId));

export function setStatus(userId, status) {
  if (!userId) return;
  getDb().prepare('UPDATE users SET agent_status = ? WHERE id = ?').run(status, userId);
  hub.presence(userRow(userId));
}

/** An agent can be offered a call: active, marked available, softphone open, not already on a call. */
function routable(u) {
  return Boolean(u && u.is_active && u.agent_status === 'available' && hub.isConnected(u.id) && !agentOnLiveCall(u.id));
}

function requireSimulator() {
  const cfg = getTelephonyConfig();
  if (cfg.provider !== 'simulator') {
    throw httpError(409, `The organisation's calls now go through ${PROVIDER_LABEL[cfg.provider] || cfg.provider}. The customer phone simulator only works while the Super Admin has the built-in simulator selected.`, 'PROVIDER_UNAVAILABLE');
  }
  return cfg;
}

export function publish(callId) {
  const view = callView(callId);
  hub.callActivity(view);
  return view;
}

// ── Outbound: click-to-call ──────────────────────────────────────────────────
/** Checks shared by every provider: disposition gate (Rule 8), one call at a time, scope and DND. */
export function prepareOutbound(user, scope, { leadId, phone }) {
  const db = getDb();
  if (hasPendingDisposition(user.id)) throw httpError(409, 'Submit the disposition for your last call before placing another', 'DISPOSITION_PENDING');
  const me = userRow(user.id);
  if (agentOnLiveCall(user.id) || ['ringing', 'on_call'].includes(me.agent_status)) throw httpError(409, 'You are already on a call', 'AGENT_BUSY');
  let lead = null;
  let customerPhone;
  if (leadId) {
    lead = findVisibleLead(scope, leadId);
    customerPhone = lead.phone;
  } else {
    customerPhone = normalizeNumber(String(phone || ''));
    if (!/^\+\d{8,15}$/.test(customerPhone)) throw httpError(400, 'Enter a valid phone number');
    const w = scopeWhere(scope, { branch: 'l.branch_id', team: 'l.team_id', owner: 'l.assigned_to' });
    lead = db.prepare(`SELECT l.* FROM leads l WHERE l.phone = ? AND ${w.sql} ORDER BY l.updated_at DESC LIMIT 1`).get(customerPhone, ...w.params) || null;
  }
  if (lead?.status === 'dnd') throw httpError(409, `${lead.name} asked not to be called again`, 'LEAD_DND');
  // Phase 8: the central Do Not Call list covers every branch, ARIA requests and withdrawn consent.
  assertCallable(customerPhone, { path: 'manual', user, branchId: lead?.branch_id || me.branch_id || null, entityId: lead?.id || null });
  return { me, lead, customerPhone };
}

/** Click-to-call through whichever provider the Super Admin selected. Exotel is asynchronous (HTTP). */
export function dial(user, scope, { leadId, phone, socketId }) {
  const cfg = getTelephonyConfig();
  if (cfg.provider === 'exotel') return exotel.dialOutbound(user, scope, { leadId, phone }, cfg);
  if (!hub.ownsSocket(user.id, socketId)) throw httpError(409, 'Your softphone is not connected. Reload the page and try again.', 'SOFTPHONE_OFFLINE');
  const { me, lead, customerPhone } = prepareOutbound(user, scope, { leadId, phone });
  requireSimulator();
  return dialSimulator(me, lead, customerPhone, socketId, cfg);
}

function dialSimulator(me, lead, customerPhone, socketId, cfg) {
  const db = getDb();
  const id = newId();
  const now = nowIso();
  db.prepare(`INSERT INTO calls (id, direction, mode, provider, central_number_used, customer_phone, lead_id, branch_id, team_id, employee_id, extension, status, started_at)
    VALUES (?, 'outbound', 'human', 'simulator', ?, ?, ?, ?, ?, ?, ?, 'ringing', ?)`).run(
    id, cfg.outgoingNumber, customerPhone, lead?.id || null, lead?.branch_id || me.branch_id || null, me.team_id || null, me.id, me.extension, now);

  const offered = [...handsets].filter(([, h]) => !h.callId && (h.phone === customerPhone || h.anyNumber)).map(([sid]) => sid);
  const state = { id, direction: 'outbound', phase: 'ringing', agentId: me.id, agentSocketId: socketId, customerSocketId: null, offered, leadId: lead?.id || null, branchId: lead?.branch_id || me.branch_id || null, customerPhone, startedAt: Date.now() };
  live.set(id, state);
  setStatus(me.id, 'ringing');
  for (const sid of offered) {
    hub.toCustomer(sid, 'call:incoming', { callId: id, from: cfg.outgoingNumber, to: customerPhone, kind: 'outbound' });
  }
  state.timer = setTimeout(() => endCall(id, { reason: 'no_answer' }), ringMs());
  return publish(id);
}

// ── Inbound: a customer dials the central incoming number ────────────────────
function availablePool(branchId) {
  const rows = getDb().prepare(`SELECT * FROM users WHERE is_active = 1 AND agent_status = 'available'
    AND role IN ('employee', 'team_leader') ${branchId ? 'AND branch_id = ?' : ''}`).all(...(branchId ? [branchId] : []));
  return rows.filter(routable).sort((a, b) => (lastOffered.get(a.id) || 0) - (lastOffered.get(b.id) || 0)).map(u => u.id);
}

export function customerDial(socketId, { extension } = {}) {
  const db = getDb();
  const handset = handsets.get(socketId);
  if (!handset?.phone) throw httpError(400, 'Set this phone\'s number first');
  if (handset.callId) throw httpError(409, 'This phone is already on a call');
  const cfg = requireSimulator();

  const ext = String(extension || '').replace(/\D/g, '').slice(0, 6);
  const target = ext ? db.prepare('SELECT * FROM users WHERE extension = ? AND is_active = 1').get(ext) : null;
  const lead = target
    ? db.prepare('SELECT * FROM leads WHERE branch_id = ? AND phone = ?').get(target.branch_id, handset.phone)
    : db.prepare('SELECT * FROM leads WHERE phone = ? ORDER BY updated_at DESC LIMIT 1').get(handset.phone);

  const notices = [];
  const queue = [];
  if (ext && !target) notices.push(`Extension ${ext} does not exist.`);
  if (target) {
    if (routable(target)) queue.push(target.id);
    else notices.push(`Extension ${ext} is not available right now.`);
  } else if (lead?.assigned_to && routable(userRow(lead.assigned_to))) {
    queue.push(lead.assigned_to);
  }
  const branchId = target?.branch_id || lead?.branch_id || null;
  for (const id of availablePool(branchId)) if (!queue.includes(id)) queue.push(id);

  const id = newId();
  db.prepare(`INSERT INTO calls (id, direction, mode, provider, central_number_used, customer_phone, lead_id, branch_id, dialed_extension, status, started_at)
    VALUES (?, 'inbound', 'human', 'simulator', ?, ?, ?, ?, ?, 'ringing', ?)`).run(id, cfg.incomingNumber, handset.phone, lead?.id || null, branchId, ext || null, nowIso());
  handset.callId = id;
  const state = {
    id, direction: 'inbound', phase: 'ringing', queue, tried: [], agentId: null, customerSocketId: socketId,
    leadId: lead?.id || null, branchId, customerPhone: handset.phone, startedAt: Date.now(),
    intendedAgentId: target?.id || lead?.assigned_to || null,
  };
  live.set(id, state);
  if (notices.length) hub.toCustomer(socketId, 'call:status', { callId: id, message: `${notices.join(' ')} Connecting you to the next available person…` });
  offerNext(state);
  return { callId: id };
}

function offerNext(c) {
  let next = null;
  while (c.queue.length) {
    const id = c.queue.shift();
    if (!c.tried.includes(id) && routable(userRow(id))) { next = id; break; }
  }
  if (!next) return missCall(c, { reason: 'unanswered' });
  const u = userRow(next);
  c.tried.push(next);
  c.agentId = next;
  c.branchId = c.branchId || u.branch_id;
  lastOffered.set(next, Date.now());
  getDb().prepare('UPDATE calls SET employee_id = ?, extension = ?, team_id = ?, branch_id = COALESCE(branch_id, ?) WHERE id = ?')
    .run(u.id, u.extension, u.team_id, u.branch_id, c.id);
  setStatus(u.id, 'ringing');
  hub.toUser(u.id, 'call:incoming', { call: callView(c.id), transferredBy: c.transferredBy || null });
  hub.toCustomer(c.customerSocketId, 'call:status', { callId: c.id, message: `Ringing extension ${u.extension}…` });
  publish(c.id);
  c.timer = setTimeout(() => agentDeclined(c.id, u.id, 'timeout'), ringMs());
}

function agentDeclined(callId, userId, reason) {
  const c = live.get(callId);
  if (!c || c.phase !== 'ringing' || c.agentId !== userId) return;
  clearTimeout(c.timer);
  c.agentId = null;
  if (userRow(userId)?.agent_status === 'ringing') setStatus(userId, 'available');
  hub.toUser(userId, 'call:canceled', { callId, reason });
  offerNext(c);
}

/** Nobody took an inbound (or transferred) call: log it missed and create a call-back follow-up. */
export function missCall(c, { reason }) {
  clearTimeout(c.timer);
  live.delete(c.id);
  const db = getDb();
  let followUpId = null;
  tx(() => {
    const ownerId = c.intendedAgentId || c.tried[0] || null;
    const owner = userRow(ownerId);
    db.prepare(`UPDATE calls SET status = 'missed', ended_at = ?, ring_sec = ?, disposition_status = 'not_required',
      employee_id = COALESCE(?, employee_id), extension = COALESCE(?, extension), team_id = COALESCE(?, team_id), branch_id = COALESCE(branch_id, ?) WHERE id = ?`)
      .run(nowIso(), Math.round((Date.now() - c.startedAt) / 1000), owner?.id || null, owner?.extension || null, owner?.team_id || null, owner?.branch_id || null, c.id);
    const call = db.prepare('SELECT * FROM calls WHERE id = ?').get(c.id);
    const lead = owner ? ensureLeadForCall(db, call, { owner }) : (call.lead_id ? db.prepare('SELECT * FROM leads WHERE id = ?').get(call.lead_id) : null);
    if (!lead) return;
    const assignee = owner && owner.branch_id === lead.branch_id ? owner : userRow(lead.assigned_to);
    addInteraction(db, {
      leadId: lead.id, branchId: lead.branch_id, employeeId: assignee?.id || null, callId: c.id, type: 'inbound_call',
      notes: reason === 'abandoned' ? 'Caller hung up before anyone answered' : 'Missed call: nobody was available to answer',
    });
    db.prepare('UPDATE leads SET last_call_at = ?, updated_at = ? WHERE id = ?').run(call.started_at, nowIso(), lead.id);
    followUpId = systemFollowUp(db, { lead, employee: assignee, callId: c.id, purpose: 'Call back: missed incoming call' });
  });
  if (c.agentId) {
    if (userRow(c.agentId)?.agent_status === 'ringing') setStatus(c.agentId, 'available');
    hub.toUser(c.agentId, 'call:canceled', { callId: c.id, reason: 'caller_hung_up' });
  }
  const h = handsets.get(c.customerSocketId);
  if (h && h.callId === c.id) h.callId = null;
  hub.toCustomer(c.customerSocketId, 'call:ended', {
    callId: c.id, reason: 'missed',
    message: reason === 'abandoned' ? 'Call ended.' : 'Sorry, nobody could take your call. We will call you back.',
  });
  if (followUpId) {
    const call = callView(c.id);
    if (call.employeeId) hub.toUser(call.employeeId, 'followup:created', { leadId: call.leadId, leadName: call.leadName, reason: 'missed_call' });
  }
  publish(c.id);
}

// ── Answer, hang up, transfer ────────────────────────────────────────────────
function connect(c) {
  clearTimeout(c.timer);
  c.phase = 'connected';
  c.answeredAt = Date.now();
  const handset = handsets.get(c.customerSocketId);
  if (handset) handset.callId = c.id;
  getDb().prepare(`UPDATE calls SET status = 'answered', answered_at = ?, ring_sec = ? WHERE id = ?`)
    .run(nowIso(), Math.round((c.answeredAt - c.startedAt) / 1000), c.id);
  setStatus(c.agentId, 'on_call');
  const view = publish(c.id);
  hub.toUser(c.agentId, 'call:connected', { call: view, socketId: c.agentSocketId });
  hub.toCustomer(c.customerSocketId, 'call:connected', { callId: c.id, agentName: view.employeeName, extension: view.extension });
}

export function agentAccept(user, socketId, callId) {
  const c = live.get(callId);
  if (!c || c.phase !== 'ringing' || c.agentId !== user.id || c.direction === 'outbound' && !c.transferred) return { ok: false, message: 'This call is no longer ringing' };
  if (!hub.ownsSocket(user.id, socketId)) return { ok: false, message: 'Softphone not connected' };
  c.agentSocketId = socketId;
  connect(c);
  return { ok: true };
}

export function agentReject(user, callId) {
  const c = live.get(callId);
  if (!c || c.agentId !== user.id) return;
  if (c.phase === 'ringing' && (c.direction === 'inbound' || c.transferred)) agentDeclined(callId, user.id, 'rejected');
}

export function agentHangup(user, callId) {
  const c = live.get(callId);
  if (!c || c.agentId !== user.id) return { ok: false };
  if (c.phase === 'ringing' && (c.direction === 'inbound' || c.transferred)) agentDeclined(callId, user.id, 'rejected');
  else endCall(callId, { reason: c.phase === 'ringing' ? 'canceled' : 'agent_hangup' });
  return { ok: true };
}

export function customerAnswer(socketId, callId) {
  const c = live.get(callId);
  const h = handsets.get(socketId);
  if (!c || !h || h.callId || c.phase !== 'ringing' || c.direction !== 'outbound' || c.transferred || !c.offered.includes(socketId)) return { ok: false, message: 'This call is no longer ringing' };
  c.customerSocketId = socketId;
  for (const sid of c.offered) if (sid !== socketId) hub.toCustomer(sid, 'call:canceled', { callId });
  connect(c);
  return { ok: true };
}

export function customerHangup(socketId, callId) {
  const c = live.get(callId);
  if (!c) return;
  if (c.customerSocketId === socketId) return endCall(callId, { reason: c.phase === 'connected' ? 'customer_hangup' : 'abandoned' });
  if (c.phase === 'ringing' && c.direction === 'outbound' && c.offered?.includes(socketId)) endCall(callId, { reason: 'rejected' });
}

/**
 * End a call. Ringing inbound/transferred calls become missed calls; everything else
 * ends with the employee in wrap-up and the disposition pending (Rule 8).
 */
export function endCall(callId, { reason }) {
  const c = live.get(callId);
  if (!c) return;
  if (c.phase === 'ringing' && (c.direction === 'inbound' || c.transferred)) return missCall(c, { reason: 'abandoned' });
  clearTimeout(c.timer);
  live.delete(callId);

  let status; let suggestion = null;
  if (c.phase === 'connected') status = reason === 'transferred' ? 'transferred' : 'completed';
  else {
    status = reason === 'rejected' ? 'busy' : reason === 'canceled' ? 'canceled' : 'missed';
    suggestion = reason === 'rejected' ? 'busy' : 'no_answer';
    for (const sid of c.offered || []) hub.toCustomer(sid, 'call:canceled', { callId });
  }
  const now = Date.now();
  const db = getDb();
  db.prepare(`UPDATE calls SET status = ?, ended_at = ?, duration_sec = ?, ring_sec = CASE WHEN answered_at IS NULL THEN ? ELSE ring_sec END,
    disposition_status = 'awaiting_disposition', ai_suggested_disposition = ? WHERE id = ?`)
    .run(status, nowIso(), c.answeredAt ? Math.round((now - c.answeredAt) / 1000) : 0, Math.round((now - c.startedAt) / 1000), suggestion, callId);
  if (c.leadId) db.prepare('UPDATE leads SET last_call_at = ? WHERE id = ?').run(new Date(c.startedAt).toISOString(), c.leadId);

  setStatus(c.agentId, 'wrap_up');
  const view = publish(callId);
  hub.toUser(c.agentId, 'call:ended', { call: view, reason });
  if (reason !== 'transferred' && c.customerSocketId) {
    const h = handsets.get(c.customerSocketId);
    if (h && h.callId === callId) h.callId = null;
    hub.toCustomer(c.customerSocketId, 'call:ended', { callId, reason, message: reason === 'agent_hangup' || reason === 'agent_disconnected' ? 'The agent ended the call.' : 'Call ended.' });
  }
  return view;
}

/** Cold transfer to another extension in the same branch. The customer stays on the line. */
export function transfer(user, callId, extension) {
  const db = getDb();
  const c = live.get(callId);
  if (!c || c.agentId !== user.id || c.phase !== 'connected') throw httpError(409, 'You can only transfer a call you are on', 'NOT_ON_CALL');
  const ext = String(extension || '').replace(/\D/g, '');
  const target = ext ? db.prepare('SELECT * FROM users WHERE extension = ? AND is_active = 1').get(ext) : null;
  if (!target) throw httpError(404, `Extension ${ext || '(blank)'} does not exist`, 'NO_SUCH_EXTENSION');
  if (target.id === user.id) throw httpError(400, 'You are already on this call');
  if (c.branchId && target.branch_id !== c.branchId) throw httpError(403, 'Calls can only be transferred to someone in the same branch', 'CROSS_BRANCH_TRANSFER');
  if (!routable(target)) throw httpError(409, `Extension ${ext} (${target.name}) is not available`, 'TARGET_UNAVAILABLE');

  const me = userRow(user.id);
  const customerSocketId = c.customerSocketId;
  if (c.leadId) {
    const lead = db.prepare('SELECT branch_id FROM leads WHERE id = ?').get(c.leadId);
    addInteraction(db, { leadId: c.leadId, branchId: lead.branch_id, employeeId: me.id, callId, type: 'transfer', notes: `Transferred from ${me.name} (ext ${me.extension}) to ${target.name} (ext ${target.extension})` });
  }
  endCall(callId, { reason: 'transferred' });

  const id = newId();
  const old = db.prepare('SELECT * FROM calls WHERE id = ?').get(callId);
  db.prepare(`INSERT INTO calls (id, direction, mode, provider, central_number_used, customer_phone, lead_id, branch_id, team_id, employee_id, extension, dialed_extension, status, transferred_from_call_id, started_at)
    VALUES (?, ?, 'human', 'simulator', ?, ?, ?, ?, ?, ?, ?, ?, 'ringing', ?, ?)`).run(
    id, old.direction, old.central_number_used, old.customer_phone, old.lead_id, old.branch_id || target.branch_id, target.team_id, target.id, target.extension, ext, callId, nowIso());
  const state = {
    id, direction: old.direction, transferred: true, transferredBy: me.name, phase: 'ringing', queue: [], tried: [target.id], agentId: target.id,
    customerSocketId, leadId: old.lead_id, branchId: old.branch_id || target.branch_id, customerPhone: old.customer_phone, startedAt: Date.now(), intendedAgentId: target.id,
  };
  live.set(id, state);
  const h = handsets.get(customerSocketId);
  if (h) h.callId = id;
  lastOffered.set(target.id, Date.now());
  setStatus(target.id, 'ringing');
  hub.toUser(target.id, 'call:incoming', { call: callView(id), transferredBy: me.name });
  hub.toCustomer(customerSocketId, 'call:transferring', { oldCallId: callId, callId: id, message: `Transferring you to extension ${target.extension}…` });
  publish(id);
  state.timer = setTimeout(() => agentDeclined(id, target.id, 'timeout'), ringMs());
  return { callId: id, target: { name: target.name, extension: target.extension } };
}

// ── WebRTC signalling relay (offer/answer/ICE between agent tab and customer phone) ──
export function relayFromAgent(user, socketId, { callId, data }) {
  const c = live.get(callId);
  if (c && c.phase === 'connected' && c.agentId === user.id && c.agentSocketId === socketId) hub.toCustomer(c.customerSocketId, 'rtc:signal', { callId, data });
}
export function relayFromCustomer(socketId, { callId, data }) {
  const c = live.get(callId);
  if (c && c.phase === 'connected' && c.customerSocketId === socketId) hub.toSocket(c.agentSocketId, 'rtc:signal', { callId, data });
}

// ── Customer handsets (the "Customer phone" simulator page) ──────────────────
export function registerHandset(socketId, { phone, anyNumber }) {
  const normalized = normalizeNumber(String(phone || ''));
  if (!/^\+\d{8,15}$/.test(normalized)) throw httpError(400, 'Enter a valid phone number for this handset');
  const existing = handsets.get(socketId);
  if (existing?.callId) throw httpError(409, 'Hang up before changing the number');
  handsets.set(socketId, { phone: normalized, anyNumber: Boolean(anyNumber), callId: null });
  return { phone: normalized, anyNumber: Boolean(anyNumber) };
}

export function handsetGone(socketId) {
  const h = handsets.get(socketId);
  handsets.delete(socketId);
  if (h?.callId) customerHangup(socketId, h.callId);
  for (const c of live.values()) if (c.offered?.includes(socketId)) c.offered = c.offered.filter(s => s !== socketId);
}

/** The agent's tab closed or reloaded. A call whose audio was in that tab ends now. */
export function agentSocketGone(userId, socketId, { stillConnected }) {
  for (const c of [...live.values()]) {
    if (c.agentId !== userId) continue;
    if (c.phase === 'connected' && c.agentSocketId === socketId) endCall(c.id, { reason: 'agent_disconnected' });
    else if (c.phase === 'ringing' && c.direction === 'outbound' && !c.transferred && c.agentSocketId === socketId) endCall(c.id, { reason: 'canceled' });
    else if (c.phase === 'ringing' && !stillConnected) agentDeclined(c.id, userId, 'offline');
  }
}

/** Agent closed every tab for a while: available/break agents go offline so dashboards stay honest. */
export function agentWentOffline(userId) {
  const u = userRow(userId);
  if (u && ['available', 'break'].includes(u.agent_status)) setStatus(userId, 'offline');
}

/** After a disposition, an agent with nothing left to file goes back to available. */
export function afterDisposition(userId, remaining) {
  const u = userRow(userId);
  if (u?.agent_status === 'wrap_up' && remaining === 0) setStatus(userId, hub.isConnected(userId) ? 'available' : 'offline');
}

/** What the signed-in user's softphone should show right now. */
export function softphoneState(userId) {
  const c = [...live.values()].find(x => x.agentId === userId);
  if (c) return { call: callView(c.id), phase: c.phase, mine: true };
  const carrier = getDb().prepare("SELECT id, status, provider_status FROM calls WHERE employee_id = ? AND provider <> 'simulator' AND status IN ('initiated','ringing','answered') ORDER BY started_at DESC LIMIT 1").get(userId);
  if (!carrier) return null;
  const inProgress = carrier.status === 'answered' || carrier.provider_status === 'in-progress';
  return { call: callView(carrier.id), phase: inProgress ? 'connected' : 'ringing', mine: true, viaPhone: true };
}

/** Live calls a supervisor may see (wallboard). */
export function liveCalls(scope) {
  const carrier = getDb().prepare("SELECT id FROM calls WHERE provider <> 'simulator' AND status IN ('initiated','ringing','answered')").all().map(r => r.id);
  return [...[...live.values()].map(c => c.id), ...carrier].map(id => callView(id)).filter(v => v && (
    scope.role === 'super_admin' ? (!scope.branchId || v.branchId === scope.branchId)
      : scope.role === 'branch_admin' ? v.branchId === scope.branchId
        : scope.role === 'team_leader' ? v.branchId === scope.branchId && (v.teamId === scope.teamId || v.employeeId === scope.userId)
          : v.employeeId === scope.userId));
}

/** Server restarted mid-call: close what was live, keep Rule 8 for calls that were answered. */
export function recoverInterruptedCalls() {
  const db = getDb();
  const now = nowIso();
  const r = db.prepare(`UPDATE calls SET
      status = CASE WHEN answered_at IS NOT NULL THEN 'completed' WHEN direction = 'outbound' THEN 'missed' ELSE 'missed' END,
      ended_at = COALESCE(ended_at, ?),
      disposition_status = CASE WHEN employee_id IS NOT NULL AND (answered_at IS NOT NULL OR (direction = 'outbound' AND transferred_from_call_id IS NULL)) THEN 'awaiting_disposition' ELSE 'not_required' END
    WHERE status IN ('initiated', 'ringing', 'answered') AND provider = 'simulator'`).run(now);
  db.prepare(`UPDATE users SET agent_status = CASE WHEN EXISTS (SELECT 1 FROM calls c WHERE c.employee_id = users.id AND c.disposition_status = 'awaiting_disposition') THEN 'wrap_up' ELSE 'offline' END
    WHERE agent_status IN ('ringing', 'on_call', 'available', 'wrap_up', 'break')
      AND NOT EXISTS (SELECT 1 FROM calls c WHERE c.employee_id = users.id AND c.provider <> 'simulator' AND c.status IN ('initiated','ringing','answered'))`).run();
  if (r.changes) logger.warn(`Closed ${r.changes} call(s) interrupted by a restart`);
}

/** Test hook. */
export function _reset() {
  for (const c of live.values()) clearTimeout(c.timer);
  live.clear(); handsets.clear(); lastOffered.clear();
}
