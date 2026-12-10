// Phase 9: push notifications for the MY CONNECT mobile app (Firebase Cloud Messaging, HTTP v1 API).
//
// Off unless FCM_SERVICE_ACCOUNT_FILE (a Firebase service-account JSON file) or FCM_SERVICE_ACCOUNT_JSON is set.
// No extra package: the OAuth token is minted from the service account with Node's crypto (RS256 JWT).
//
// Privacy: a notification never carries a phone number, a customer's name or call content. The lock screen only
// says what kind of thing happened; the app opens the item through the normal signed-in, branch-scoped API, so a
// deep link cannot show anything the user could not already see.
//
// Devices are tied to the session that registered them: signing out (or the session expiring, or the account
// being deactivated) stops pushes to that phone. Tokens FCM reports as dead are deleted.
import { createHash, createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getDb, nowIso } from '../db/index.js';
import { httpError } from '../utils/httpError.js';
import { logger } from '../utils/logger.js';
import * as hub from '../telephony/hub.js';

const hashToken = t => createHash('sha256').update(t).digest('hex');
let account; let accessToken = null; let accessUntil = 0;
let transport = null; // tests replace the HTTP layer
export function _setTransport(fn) { transport = fn; accessToken = null; accessUntil = 0; }
export function _resetConfig() { account = undefined; }

function serviceAccount() {
  if (account !== undefined) return account;
  account = null;
  try {
    const raw = process.env.FCM_SERVICE_ACCOUNT_JSON || (process.env.FCM_SERVICE_ACCOUNT_FILE ? readFileSync(process.env.FCM_SERVICE_ACCOUNT_FILE, 'utf8') : '');
    if (raw) {
      const a = JSON.parse(raw);
      if (a.client_email && a.private_key && a.project_id) account = a;
      else logger.warn('Push: the FCM service account is missing client_email, private_key or project_id');
    }
  } catch (e) { logger.warn(`Push: could not read the FCM service account (${e.message})`); }
  return account;
}
export const pushConfigured = () => Boolean(serviceAccount() || transport);

const b64url = v => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
async function token() {
  if (accessToken && Date.now() < accessUntil - 60000) return accessToken;
  const a = serviceAccount();
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url({ alg: 'RS256', typ: 'JWT' })}.${b64url({ iss: a.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const sig = createSign('RSA-SHA256').update(unsigned).sign(a.private_key).toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  });
  if (!res.ok) throw new Error(`FCM sign-in failed (${res.status})`);
  const d = await res.json();
  accessToken = d.access_token; accessUntil = Date.now() + (d.expires_in || 3600) * 1000;
  return accessToken;
}

async function sendOne(deviceToken, message) {
  if (transport) return transport(deviceToken, message);
  const a = serviceAccount();
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(a.project_id)}/messages:send`, {
    method: 'POST', headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token: deviceToken, ...message } }),
  });
  if (res.ok) return { ok: true };
  let code = '';
  try { const d = await res.json(); code = d?.error?.details?.find(x => x.errorCode)?.errorCode || d?.error?.status || ''; } catch { /* ignore */ }
  return { ok: false, status: res.status, code };
}

// ── Devices ──────────────────────────────────────────────────────────────────────────────────────────────
/** Registers this phone for the signed-in session. A token moves to whoever registers it last. */
export async function registerDevice(user, sessionToken, { token: deviceToken, platform, appVersion }) {
  const t = String(deviceToken || '').trim();
  // FCM registration tokens are about 160-250 characters; 600 matches the push_devices.token column.
  if (t.length < 20 || t.length > 600 || !/^[\w:.\-]+$/.test(t)) throw httpError(400, 'Invalid device token');
  if (!['android', 'ios'].includes(platform)) throw httpError(400, 'Platform must be android or ios');
  if (!sessionToken) throw httpError(400, 'Sign in from the app to register for notifications');
  const v = appVersion ? String(appVersion).slice(0, 20) : null;
  const now = nowIso();
  (await getDb().prepare(`INSERT INTO push_devices (token, user_id, session_hash, platform, app_version, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    AS new ON DUPLICATE KEY UPDATE user_id = new.user_id, session_hash = new.session_hash, platform = new.platform,
      app_version = new.app_version, last_seen_at = new.last_seen_at`).run(t, user.id, hashToken(sessionToken), platform, v, now, now));
  return { registered: true, pushEnabled: pushConfigured() };
}
export async function unregisterDevice(user, deviceToken) {
  return (await getDb().prepare('DELETE FROM push_devices WHERE token = ? AND user_id = ?').run(String(deviceToken || ''), user.id)).changes > 0;
}
/** Called on sign-out: the phone stops getting notifications for that session. */
export async function forgetSessionDevices(sessionToken) {
  if (sessionToken) (await getDb().prepare('DELETE FROM push_devices WHERE session_hash = ?').run(hashToken(sessionToken)));
}

/** Only devices whose session is still valid and whose user is still active. */
async function liveDevices(userId) {
  return (await getDb().prepare(`SELECT d.token FROM push_devices d JOIN auth_sessions s ON s.token_hash = d.session_hash JOIN users u ON u.id = d.user_id
    WHERE d.user_id = ? AND s.user_id = d.user_id AND s.expires_at > ? AND u.is_active = 1`).all(userId, Date.now())).map(r => r.token);
}

const KINDS = {
  incoming_call: { title: 'Incoming call', body: 'A customer is calling you. Open MY CONNECT to see who it is.', channel: 'calls' },
  disposition: { title: 'Save the call outcome', body: 'Your last call ended. Save its outcome before your next call.', channel: 'calls' },
  leads_assigned: { title: 'New leads for you', body: null, channel: 'leads' },
  follow_up_due: { title: 'Follow-up due', body: 'A follow-up call is due now. Open MY CONNECT to call.', channel: 'reminders' },
};

/**
 * Sends one kind of notification to every live device of a user. `data` holds ids only (deep link).
 * Never throws: push is best-effort and must not break the action that caused it.
 */
export async function notifyUser(userId, kind, data = {}, { body } = {}) {
  const k = KINDS[kind];
  if (!k || !userId || !pushConfigured()) return { sent: 0 };
  const tokens = (await liveDevices(userId));
  let sent = 0;
  const payload = Object.fromEntries(Object.entries({ kind, ...data }).filter(([, v]) => v != null).map(([key, v]) => [key, String(v)]));
  for (const t of tokens) {
    try {
      const r = await sendOne(t, {
        notification: { title: k.title, body: body || k.body },
        data: payload,
        android: { priority: kind === 'incoming_call' ? 'HIGH' : 'NORMAL', notification: { channel_id: k.channel, tag: data.callId || data.followUpId || kind } },
        apns: { headers: { 'apns-priority': kind === 'incoming_call' ? '10' : '5' } },
      });
      if (r.ok) sent++;
      else if (['UNREGISTERED', 'INVALID_ARGUMENT', 'NOT_FOUND'].includes(r.code) || r.status === 404) {
        (await getDb().prepare('DELETE FROM push_devices WHERE token = ?').run(t));
      } else logger.warn(`Push failed (${r.status} ${r.code})`);
    } catch (e) { logger.warn(`Push failed: ${e.message}`); }
  }
  return { sent };
}
const fire = (...a) => { notifyUser(...a).catch(() => {}); };

// ── What triggers a notification ─────────────────────────────────────────────────────────────────────────
/** Call events already sent to the user's open screens also go to their phone. */
export function startPushBridge() {
  hub.setUserEventListener((userId, event, data) => {
    const call = data?.call;
    if (event === 'call:incoming' && call) fire(userId, 'incoming_call', { callId: call.id, leadId: call.leadId });
    if (event === 'call:ended' && call?.dispositionStatus === 'awaiting_disposition') fire(userId, 'disposition', { callId: call.id, leadId: call.leadId });
  });
}

/** After an assignment or distribution: one notification per person, with only the count. */
export function notifyAssigned(counts) {
  for (const [userId, n] of counts) if (n > 0) fire(userId, 'leads_assigned', {}, { body: `${n} lead${n === 1 ? ' was' : 's were'} assigned to you.` });
}

/** Follow-ups due in the next 10 minutes, each reminded once. */
export async function remindFollowUps(now = Date.now()) {
  if (!pushConfigured()) return 0;
  const db = getDb();
  const rows = (await db.prepare(`SELECT f.id, f.lead_id, f.employee_id FROM follow_ups f JOIN leads l ON l.id = f.lead_id
    WHERE f.status = 'pending' AND f.reminder_sent_at IS NULL AND f.employee_id IS NOT NULL AND l.status != 'dnd'
      AND f.scheduled_at <= ? AND f.scheduled_at >= ? LIMIT 200`).all(new Date(now + 10 * 60000).toISOString(), new Date(now - 60 * 60000).toISOString()));
  const mark = db.prepare('UPDATE follow_ups SET reminder_sent_at = ? WHERE id = ? AND reminder_sent_at IS NULL');
  let n = 0;
  for (const r of rows) {
    if (!(await mark.run(nowIso(), r.id)).changes) continue; // another sweep got it
    await notifyUser(r.employee_id, 'follow_up_due', { followUpId: r.id, leadId: r.lead_id });
    n++;
  }
  return n;
}
