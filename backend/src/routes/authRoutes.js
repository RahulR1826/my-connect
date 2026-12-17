import { Router } from 'express';
import { getDb } from '../db/index.js';
import {
  createSession, destroySession, destroyUserSessions, publicUser, requireAuth,
  setSessionCookie, tokenFromRequest,
} from '../auth/index.js';
import { hashPassword, passwordProblem, verifyPassword } from '../auth/passwords.js';
import { audit } from '../services/auditService.js';
import { forgetSessionDevices, registerDevice, unregisterDevice } from '../services/pushService.js';
import { presence } from '../telephony/hub.js';
import { assertNotDemoAccount } from '../services/demoGuard.js';
import { DEMO_PASSWORD, demoAccounts, demoModeEnabled } from '../db/seed.js';
import { handle, httpError } from '../utils/httpError.js';
import { endLeave, onLeave, startLeave } from '../services/leaveService.js';
import { publicCallMenu } from '../services/callMenuService.js';
import { hit, hits, resetHits } from '../cache/redis.js';

export { requireAuth, requireRole } from '../auth/index.js';

const router = Router();
// Failed sign-ins per IP and email, counted in Redis when configured so the limit holds across servers.
const WINDOW_SEC = 15 * 60, MAX_ATTEMPTS = 8;

function rateLimitKey(req, email) { return `login:${req.ip}|${email}`; }

export async function userProfile(userId) {
  const db = getDb();
  const user = publicUser((await db.prepare('SELECT * FROM users WHERE id = ?').get(userId)));
  if (!user) return null;
  const branch = user.branchId ? (await db.prepare('SELECT id, name, code, city FROM branches WHERE id = ?').get(user.branchId)) : null;
  const team = user.teamId ? (await db.prepare('SELECT id, name FROM teams WHERE id = ?').get(user.teamId)) : null;
  return { ...user, branch: branch || null, team: team || null };
}

router.post('/login', handle(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = req.body?.password;
  if (!email || typeof password !== 'string' || password.length > 128) throw httpError(400, 'Enter a valid email and password.');

  const key = rateLimitKey(req, email);
  if ((await hits(key)) >= MAX_ATTEMPTS) throw httpError(429, 'Too many sign-in attempts. Please try again in 15 minutes.');

  const row = (await getDb().prepare('SELECT * FROM users WHERE email = ?').get(email));
  const ok = await verifyPassword(password, row?.salt, row?.password_hash);
  if (!row || !ok || !row.is_active) {
    (await hit(key, WINDOW_SEC));
    (await audit({ ip: req.ip }, 'auth.login_failed', { entity: 'user', entityId: row?.id || null, branchId: row?.branch_id || null, detail: { email } }));
    throw httpError(401, row && ok && !row.is_active ? 'This account has been deactivated. Contact your administrator.' : 'Email or password is incorrect.');
  }
  (await resetHits(key));
  const { token, expiresAt } = (await createSession(row.id));
  setSessionCookie(req, res, token);
  req.user = publicUser(row);
  (await audit(req, 'auth.login', { entity: 'user', entityId: row.id }));
  // The token is returned for the mobile app (Bearer auth); the web app uses the HttpOnly cookie.
  res.json({ user: (await userProfile(row.id)), token, expiresAt });
}));

router.post('/logout', handle(async (req, res) => {
  (await forgetSessionDevices(tokenFromRequest(req))); // the phone stops getting notifications
  (await destroySession(tokenFromRequest(req)));
  setSessionCookie(req, res, '', 0);
  res.json({ ok: true });
}));

// Compatibility for the pre-ERP sign-in page: accounts are created by admins, never by self-setup.
router.get('/status', (req, res) => res.json({ hasOwner: true }));

router.get('/me', requireAuth, handle(async (req, res) => {
  res.json({ user: (await userProfile(req.user.id)) });
}));

// Phase 9: the mobile app registers its push token for this session (Bearer auth); sign-out removes it.
router.post('/me/devices', requireAuth, handle(async (req, res) => {
  const b = req.body || {};
  res.status(201).json((await registerDevice(req.user, tokenFromRequest(req), { token: b.token, platform: b.platform, appVersion: b.appVersion })));
}));
router.delete('/me/devices/:token', requireAuth, handle(async (req, res) => res.json({ removed: (await unregisterDevice(req.user, req.params.token)) })));

// Agents set themselves Available / On break / Offline. Ringing, on-call and wrap-up are set by the call system.
router.put('/me/agent-status', requireAuth, handle(async (req, res) => {
  const status = req.body?.status;
  if (!['available', 'break', 'offline'].includes(status)) throw httpError(400, 'Status must be available, break or offline');
  const me = (await getDb().prepare('SELECT agent_status, leave_until FROM users WHERE id = ?').get(req.user.id));
  const current = me.agent_status;
  if (status === 'available' && onLeave(me)) throw httpError(409, 'You are on leave. End your leave first to take calls again.');
  if (['ringing', 'on_call'].includes(current)) throw httpError(409, 'Finish the current call before changing your status');
  if (current === 'wrap_up') throw httpError(409, 'Submit the call disposition before changing your status');
  (await getDb().prepare('UPDATE users SET agent_status = ? WHERE id = ?').run(status, req.user.id));
  presence((await getDb().prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)));
  res.json({ agentStatus: status });
}));

// On leave: no calls are offered; the person's customers go to their team leader with the customer brief.
// Body { until: 'YYYY-MM-DD' } starts or changes leave; { until: null } ends it now.
router.put('/me/leave', requireAuth, handle(async (req, res) => {
  const until = req.body?.until;
  if (until === null) {
    const r = (await endLeave(req.user.id));
    (await audit(req, 'user.leave_ended', { entity: 'user', entityId: req.user.id, branchId: req.user.branchId, detail: { customersCalled: r.called } }));
    presence((await getDb().prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)));
    return res.json({ leaveUntil: null, customersCalled: r.called });
  }
  const r = (await startLeave(req.user.id, until));
  (await audit(req, 'user.leave_started', { entity: 'user', entityId: req.user.id, branchId: req.user.branchId, detail: { until: r.leaveUntil } }));
  presence((await getDb().prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)));
  res.json({ leaveUntil: r.leaveUntil, agentStatus: 'offline', backup: r.backup });
}));

router.post('/password', requireAuth, handle(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  assertNotDemoAccount(req.user.email, 'Changing the password');
  const problem = passwordProblem(newPassword);
  if (problem) throw httpError(400, problem.replace(/^The password/, 'The new password'));
  const row = (await getDb().prepare('SELECT * FROM users WHERE id = ?').get(req.user.id));
  if (!(await verifyPassword(currentPassword, row.salt, row.password_hash))) throw httpError(400, 'Your current password is incorrect.');
  const { salt, hash } = await hashPassword(newPassword);
  (await getDb().prepare('UPDATE users SET salt = ?, password_hash = ? WHERE id = ?').run(salt, hash, req.user.id));
  (await destroyUserSessions(req.user.id));
  const { token } = (await createSession(req.user.id));
  setSessionCookie(req, res, token);
  (await audit(req, 'auth.password_changed', { entity: 'user', entityId: req.user.id }));
  res.json({ ok: true, token });
}));

// Public switchboard facts for the sign-in page: the two numbers customers dial, and the extension range.
router.get('/switchboard', handle(async (req, res) => {
  const db = getDb();
  const numbers = (await db.prepare("SELECT incoming_number, outgoing_number FROM telephony_config WHERE id = 'central'").get());
  const ext = (await db.prepare('SELECT MIN(CAST(extension AS SIGNED)) AS lo, MAX(CAST(extension AS SIGNED)) AS hi, COUNT(*) AS n FROM users WHERE is_active = 1').get());
  const branches = (await db.prepare("SELECT COUNT(*) AS n FROM branches WHERE status = 'active'").get()).n;
  res.json({ incomingNumber: numbers?.incoming_number || null, outgoingNumber: numbers?.outgoing_number || null, extensions: { from: ext.lo, to: ext.hi, count: ext.n }, branches,
    callMenu: (await publicCallMenu()) });
}));

// One-click demo logins for the jury. Disabled with DEMO_MODE=false.
router.get('/demo-accounts', handle(async (req, res) => {
  if (!demoModeEnabled()) return res.json({ enabled: false, accounts: [] });
  res.json({ enabled: true, password: DEMO_PASSWORD, accounts: (await demoAccounts()) });
}));

export default router;
