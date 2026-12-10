import { Router } from 'express';
import { getDb } from '../db/index.js';
import {
  createSession, destroySession, destroyUserSessions, publicUser, requireAuth,
  setSessionCookie, tokenFromRequest,
} from '../auth/index.js';
import { hashPassword, validatePassword, verifyPassword } from '../auth/passwords.js';
import { audit } from '../services/auditService.js';
import { forgetSessionDevices, registerDevice, unregisterDevice } from '../services/pushService.js';
import { presence } from '../telephony/hub.js';
import { assertNotDemoAccount } from '../services/demoGuard.js';
import { DEMO_PASSWORD, demoAccounts, demoModeEnabled } from '../db/seed.js';
import { handle, httpError } from '../utils/httpError.js';

export { requireAuth, requireRole } from '../auth/index.js';

const router = Router();
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000, MAX_ATTEMPTS = 8;

function rateLimitKey(req, email) { return `${req.ip}|${email}`; }

export function userProfile(userId) {
  const db = getDb();
  const user = publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(userId));
  if (!user) return null;
  const branch = user.branchId ? db.prepare('SELECT id, name, code, city FROM branches WHERE id = ?').get(user.branchId) : null;
  const team = user.teamId ? db.prepare('SELECT id, name FROM teams WHERE id = ?').get(user.teamId) : null;
  return { ...user, branch: branch || null, team: team || null };
}

router.post('/login', handle(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = req.body?.password;
  if (!email || typeof password !== 'string' || password.length > 128) throw httpError(400, 'Enter a valid email and password.');

  const key = rateLimitKey(req, email), now = Date.now();
  const entry = attempts.get(key) || { count: 0, until: now + WINDOW_MS };
  if (entry.until < now) { entry.count = 0; entry.until = now + WINDOW_MS; }
  if (entry.count >= MAX_ATTEMPTS) throw httpError(429, 'Too many sign-in attempts. Please try again in 15 minutes.');

  const row = getDb().prepare('SELECT * FROM users WHERE email = ?').get(email);
  const ok = await verifyPassword(password, row?.salt, row?.password_hash);
  if (!row || !ok || !row.is_active) {
    entry.count++; attempts.set(key, entry);
    audit({ ip: req.ip }, 'auth.login_failed', { entity: 'user', entityId: row?.id || null, branchId: row?.branch_id || null, detail: { email } });
    throw httpError(401, row && ok && !row.is_active ? 'This account has been deactivated. Contact your administrator.' : 'Email or password is incorrect.');
  }
  attempts.delete(key);
  const { token, expiresAt } = createSession(row.id);
  setSessionCookie(req, res, token);
  req.user = publicUser(row);
  audit(req, 'auth.login', { entity: 'user', entityId: row.id });
  // The token is returned for the mobile app (Bearer auth); the web app uses the HttpOnly cookie.
  res.json({ user: userProfile(row.id), token, expiresAt });
}));

router.post('/logout', handle((req, res) => {
  forgetSessionDevices(tokenFromRequest(req)); // the phone stops getting notifications
  destroySession(tokenFromRequest(req));
  setSessionCookie(req, res, '', 0);
  res.json({ ok: true });
}));

// Compatibility for the pre-ERP sign-in page: accounts are created by admins, never by self-setup.
router.get('/status', (req, res) => res.json({ hasOwner: true }));

router.get('/me', requireAuth, handle((req, res) => {
  res.json({ user: userProfile(req.user.id) });
}));

// Phase 9: the mobile app registers its push token for this session (Bearer auth); sign-out removes it.
router.post('/me/devices', requireAuth, handle((req, res) => {
  const b = req.body || {};
  res.status(201).json(registerDevice(req.user, tokenFromRequest(req), { token: b.token, platform: b.platform, appVersion: b.appVersion }));
}));
router.delete('/me/devices/:token', requireAuth, handle((req, res) => res.json({ removed: unregisterDevice(req.user, req.params.token) })));

// Agents set themselves Available / On break / Offline. Ringing, on-call and wrap-up are set by the call system.
router.put('/me/agent-status', requireAuth, handle((req, res) => {
  const status = req.body?.status;
  if (!['available', 'break', 'offline'].includes(status)) throw httpError(400, 'Status must be available, break or offline');
  const current = getDb().prepare('SELECT agent_status FROM users WHERE id = ?').get(req.user.id).agent_status;
  if (['ringing', 'on_call'].includes(current)) throw httpError(409, 'Finish the current call before changing your status');
  if (current === 'wrap_up') throw httpError(409, 'Submit the call disposition before changing your status');
  getDb().prepare('UPDATE users SET agent_status = ? WHERE id = ?').run(status, req.user.id);
  presence(getDb().prepare('SELECT * FROM users WHERE id = ?').get(req.user.id));
  res.json({ agentStatus: status });
}));

router.post('/password', requireAuth, handle(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  assertNotDemoAccount(req.user.email, 'Changing the password');
  if (!validatePassword(newPassword)) throw httpError(400, 'The new password must be 8–128 characters.');
  const row = getDb().prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!(await verifyPassword(currentPassword, row.salt, row.password_hash))) throw httpError(400, 'Your current password is incorrect.');
  const { salt, hash } = await hashPassword(newPassword);
  getDb().prepare('UPDATE users SET salt = ?, password_hash = ? WHERE id = ?').run(salt, hash, req.user.id);
  destroyUserSessions(req.user.id);
  const { token } = createSession(req.user.id);
  setSessionCookie(req, res, token);
  audit(req, 'auth.password_changed', { entity: 'user', entityId: req.user.id });
  res.json({ ok: true, token });
}));

// Public switchboard facts for the sign-in page: the two numbers customers dial, and the extension range.
router.get('/switchboard', handle((req, res) => {
  const db = getDb();
  const numbers = db.prepare("SELECT incoming_number, outgoing_number FROM telephony_config WHERE id = 'central'").get();
  const ext = db.prepare('SELECT MIN(CAST(extension AS INTEGER)) AS lo, MAX(CAST(extension AS INTEGER)) AS hi, COUNT(*) AS n FROM users WHERE is_active = 1').get();
  const branches = db.prepare("SELECT COUNT(*) AS n FROM branches WHERE status = 'active'").get().n;
  res.json({ incomingNumber: numbers?.incoming_number || null, outgoingNumber: numbers?.outgoing_number || null, extensions: { from: ext.lo, to: ext.hi, count: ext.n }, branches });
}));

// One-click demo logins for the jury. Disabled with DEMO_MODE=false.
router.get('/demo-accounts', handle((req, res) => {
  if (!demoModeEnabled()) return res.json({ enabled: false, accounts: [] });
  res.json({ enabled: true, password: DEMO_PASSWORD, accounts: demoAccounts() });
}));

export default router;
