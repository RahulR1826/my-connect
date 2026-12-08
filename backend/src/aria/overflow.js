// Phase 5: ARIA inbound overflow. ARIA answers only after human routing has failed.
//
// Order (master prompt 8.1, unchanged): dialled extension → lead owner → available branch employees
// (dial-whom, bounded attempts) → ARIA, when overflow is enabled, inside its hours, ARIA is ready and has
// capacity, and the kill switch is off → otherwise the safe fallback: one missed call and one call-back
// follow-up. No call is dropped silently: if Exotel never connects ARIA, the fallback runs after a timeout.
//
// Exotel flow on the incoming ExoPhone: Connect (dial-whom) → Passthru (/passthru)
//   200 → Hangup / "we will call you back" greeting       302 → Voicebot (AgentStream) applet → ARIA stream
import { getDb, nowIso } from '../db/index.js';
import { listRecords, putRecord } from '../config/database.js';
import { getKillSwitch } from './campaignCrm.js';
import { logger } from '../utils/logger.js';

export const DEFAULT_OVERFLOW = { enabled: false, start: '09:00', end: '21:00', timezone: 'Asia/Kolkata', maxConcurrent: 2, connectTimeoutSec: 60 };
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const bad = msg => { throw Object.assign(new Error(msg), { status: 400 }); };

let cache = null;
export async function getOverflowSettings() {
  if (cache) return cache;
  const saved = (await listRecords('aria_settings')).find(r => r.id === 'overflow') || {};
  cache = { ...DEFAULT_OVERFLOW, ...saved }; delete cache.id;
  return cache;
}
export async function saveOverflowSettings(data = {}, userId = null) {
  const next = { ...(await getOverflowSettings()) };
  if (data.enabled !== undefined) next.enabled = Boolean(data.enabled);
  for (const k of ['start', 'end']) if (data[k] !== undefined) { if (!HHMM.test(String(data[k]))) bad('Overflow hours use HH:MM (24-hour)'); next[k] = String(data[k]); }
  if (next.start >= next.end) bad('Overflow hours must end after they start');
  if (data.timezone !== undefined) { try { new Intl.DateTimeFormat('en', { timeZone: String(data.timezone) }); } catch { bad('Invalid time zone'); } next.timezone = String(data.timezone); }
  if (data.maxConcurrent !== undefined) { const n = Number(data.maxConcurrent); if (!Number.isInteger(n) || n < 1 || n > 10) bad('ARIA can take 1 to 10 overflow calls at once'); next.maxConcurrent = n; }
  next.changedBy = userId; next.changedAt = nowIso();
  await putRecord('aria_settings', 'overflow', { ...next, id: 'overflow' });
  cache = next;
  return next;
}
export function _resetOverflowCache() { cache = null; }

const localHHMM = (tz, d = new Date()) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);

/** ARIA overflow calls in progress (claimed, not yet finished). */
const active = new Map(); // humanCallId → { sid, timer, sessionId }
export const activeOverflowCount = () => active.size;

/**
 * Should a call nobody answered go to ARIA? Synchronous: called from the Passthru webhook.
 * `ready` is ARIA's Exotel readiness ({ ready, missing }), passed in to keep this module free of the transport.
 */
export function overflowDecision({ settings, killOn, ready, now = new Date() }) {
  if (!settings?.enabled) return { aria: false, reason: 'ARIA overflow is off' };
  if (killOn) return { aria: false, reason: 'The ARIA kill switch is on' };
  if (!ready?.ready) return { aria: false, reason: `ARIA is not ready: ${(ready?.missing || []).join(', ') || 'unknown'}` };
  const t = localHHMM(settings.timezone, now);
  if (t < settings.start || t >= settings.end) return { aria: false, reason: `Outside ARIA overflow hours (${settings.start} to ${settings.end})` };
  if (active.size >= settings.maxConcurrent) return { aria: false, reason: 'ARIA is already on its maximum number of overflow calls' };
  return { aria: true, reason: 'No employee answered; ARIA takes the call' };
}

/**
 * Hands a missed human call to ARIA. The human call is closed as "missed, sent to ARIA" without a follow-up;
 * if ARIA has not picked it up within connectTimeoutSec, `fallback` runs (the normal missed call + follow-up).
 */
export function claimForAria(humanCallId, sid, fallback, timeoutSec = Number(process.env.ARIA_OVERFLOW_CONNECT_TIMEOUT_SEC) || DEFAULT_OVERFLOW.connectTimeoutSec) {
  getDb().prepare(`UPDATE calls SET status = 'missed', ended_at = ?, end_reason = 'overflow_aria', provider_status = 'overflow_aria',
    disposition_status = 'not_required' WHERE id = ?`).run(nowIso(), humanCallId);
  const timer = setTimeout(() => {
    const entry = active.get(humanCallId);
    if (!entry || entry.sessionId) return;
    active.delete(humanCallId);
    logger.warn(`ARIA overflow for call ${humanCallId} never connected; falling back to a call-back follow-up`);
    getDb().prepare("UPDATE calls SET end_reason = 'overflow_failed', provider_status = 'overflow_failed' WHERE id = ?").run(humanCallId);
    try { fallback(); } catch (e) { logger.error(`Overflow fallback failed for ${humanCallId}: ${e.message}`); }
  }, timeoutSec * 1000);
  timer.unref?.();
  active.set(humanCallId, { sid, timer, sessionId: null, fallback });
}

/** The ARIA stream started for an Exotel CallSid: link it to the human call it overflowed from. */
export function attachAriaSession(callSid, sessionId) {
  const parent = callSid ? getDb().prepare("SELECT * FROM calls WHERE provider = 'exotel' AND provider_call_id = ? AND direction = 'inbound' AND mode = 'human'").get(String(callSid)) : null;
  if (!parent) return null;
  const entry = active.get(parent.id);
  if (entry) { clearTimeout(entry.timer); entry.sessionId = sessionId; }
  else active.set(parent.id, { sid: callSid, timer: null, sessionId, fallback: null });
  if (parent.end_reason !== 'overflow_aria') {
    getDb().prepare("UPDATE calls SET end_reason = 'overflow_aria', provider_status = 'overflow_aria' WHERE id = ?").run(parent.id);
  }
  return parent;
}
/** ARIA's overflow call finished: free its slot. */
export function releaseAria(parentCallId) { if (parentCallId) { const e = active.get(parentCallId); if (e?.timer) clearTimeout(e.timer); active.delete(parentCallId); } }
export function _resetOverflow() { for (const e of active.values()) if (e.timer) clearTimeout(e.timer); active.clear(); }
