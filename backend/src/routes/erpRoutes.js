// ERP API: branches, teams, users/extensions, central telephony, audit trail.
// Mounted behind requireAuth; every handler is role-checked and branch-scoped.
import { Router } from 'express';
import { requireRole } from '../auth/index.js';
import { passwordProblem } from '../auth/passwords.js';
import { assertNotDemoAccount, assertTelephonyEditable } from '../services/demoGuard.js';
import * as org from '../repositories/orgRepository.js';
import * as users from '../repositories/userRepository.js';
import * as departments from '../repositories/departmentRepository.js';
import * as telephony from '../repositories/telephonyConfigRepository.js';
import { callMenuView, saveCallMenu } from '../services/callMenuService.js';
import { getDb } from '../db/index.js';
import { testConnection as exotelTestConnection } from '../telephony/exotel/service.js';
import { scopeWhere } from '../auth/scope.js';
import { audit } from '../services/auditService.js';
import { handle, httpError } from '../utils/httpError.js';
import { email, int, onlyKeys, oneOf, pagination, phone, text } from '../utils/validate.js';

const router = Router();
const ADMINS = ['super_admin', 'branch_admin'];
const ROLES = ['super_admin', 'branch_admin', 'team_leader', 'employee'];

// ── Branches ─────────────────────────────────────────────────────────────────
router.get('/branches', handle(async (req, res) => res.json({ branches: (await org.listBranches(req.scope)) })));

router.get('/branches/:id', handle(async (req, res) => res.json({ branch: (await org.getBranch(req.scope, req.params.id)) })));

router.post('/branches', requireRole('super_admin'), handle(async (req, res) => {
  const b = req.body || {};
  onlyKeys(b, ['name', 'code', 'city', 'address'], 'Branch');
  const code = text(b.code, 'Branch code', { required: true, max: 12 });
  if (!/^[A-Za-z0-9-]+$/.test(code)) throw httpError(400, 'Branch code may contain only letters, numbers and dashes');
  const branch = (await org.createBranch({
    name: text(b.name, 'Branch name', { required: true, max: 80 }), code,
    city: text(b.city, 'City', { max: 60 }), address: text(b.address, 'Address', { max: 200 }),
  }));
  (await audit(req, 'branch.created', { entity: 'branch', entityId: branch.id, branchId: branch.id, detail: { name: branch.name, code: branch.code } }));
  res.status(201).json({ branch });
}));

router.patch('/branches/:id', requireRole('super_admin'), handle(async (req, res) => {
  const b = req.body || {};
  onlyKeys(b, ['name', 'code', 'city', 'address', 'status'], 'Branch');
  const branch = (await org.updateBranch(req.params.id, {
    name: b.name !== undefined ? text(b.name, 'Branch name', { required: true, max: 80 }) : undefined,
    code: b.code !== undefined ? text(b.code, 'Branch code', { required: true, max: 12 }) : undefined,
    city: b.city !== undefined ? text(b.city, 'City', { max: 60 }) : undefined,
    address: b.address !== undefined ? text(b.address, 'Address', { max: 200 }) : undefined,
    status: oneOf(b.status, 'Status', ['active', 'inactive']) ?? undefined,
  }));
  (await audit(req, 'branch.updated', { entity: 'branch', entityId: branch.id, branchId: branch.id, detail: b }));
  res.json({ branch });
}));

// ── Teams ────────────────────────────────────────────────────────────────────
router.get('/teams', handle(async (req, res) => res.json({ teams: (await org.listTeams(req.scope, { branchId: req.query.branchId })) })));

router.post('/teams', requireRole(...ADMINS), handle(async (req, res) => {
  const b = req.body || {};
  onlyKeys(b, ['name', 'branchId', 'leaderId'], 'Team');
  const team = (await org.createTeam(req.scope, {
    branchId: req.user.role === 'super_admin' ? text(b.branchId, 'Branch', { required: true, max: 64 }) : req.user.branchId,
    name: text(b.name, 'Team name', { required: true, max: 60 }),
    leaderId: text(b.leaderId, 'Team leader', { max: 64 }),
  }));
  (await audit(req, 'team.created', { entity: 'team', entityId: team.id, branchId: team.branchId, detail: { name: team.name } }));
  res.status(201).json({ team });
}));

router.patch('/teams/:id', requireRole(...ADMINS), handle(async (req, res) => {
  const b = req.body || {};
  onlyKeys(b, ['name', 'leaderId'], 'Team');
  const team = (await org.updateTeam(req.scope, req.params.id, {
    name: b.name !== undefined ? text(b.name, 'Team name', { required: true, max: 60 }) : undefined,
    leaderId: b.leaderId !== undefined ? text(b.leaderId, 'Team leader', { max: 64 }) : undefined,
  }));
  (await audit(req, 'team.updated', { entity: 'team', entityId: team.id, branchId: team.branchId, detail: b }));
  res.json({ team });
}));

// ── Departments ──────────────────────────────────────────────────────────────
// Everyone may read the departments they can see (for filters); only admins change them.
router.get('/departments', handle(async (req, res) => res.json({
  departments: (await departments.listDepartments(req.scope, {
    branchId: text(req.query.branchId, 'branchId', { max: 64 }),
    includeInactive: req.query.includeInactive === 'true',
  })),
})));

router.post('/departments', requireRole(...ADMINS), handle(async (req, res) => {
  const b = req.body || {};
  onlyKeys(b, ['name', 'description', 'branchId'], 'Department');
  const department = (await departments.createDepartment(req.scope, {
    branchId: b.branchId === null ? null : text(b.branchId, 'Branch', { max: 64 }),
    name: text(b.name, 'Department name', { required: true, max: 60 }),
    description: text(b.description, 'Description', { max: 200 }),
    actorId: req.user.id,
  }));
  (await audit(req, 'department.created', { entity: 'department', entityId: department.id, branchId: department.branchId, detail: { name: department.name, scope: department.scope } }));
  res.status(201).json({ department });
}));

router.patch('/departments/:id', requireRole(...ADMINS), handle(async (req, res) => {
  const b = req.body || {};
  onlyKeys(b, ['name', 'description', 'status'], 'Department');
  const department = (await departments.updateDepartment(req.scope, req.params.id, {
    name: b.name !== undefined ? text(b.name, 'Department name', { required: true, max: 60 }) : undefined,
    description: b.description !== undefined ? (b.description === null ? null : text(b.description, 'Description', { max: 200 })) : undefined,
    status: oneOf(b.status, 'Status', ['active', 'inactive']) ?? undefined,
  }));
  (await audit(req, 'department.updated', { entity: 'department', entityId: department.id, branchId: department.branchId, detail: b }));
  res.json({ department });
}));

// ── Users & extensions ───────────────────────────────────────────────────────
router.get('/users', handle(async (req, res) => {
  if (req.user.role === 'employee') throw httpError(403, 'You do not have permission to do this');
  res.json({
    users: (await users.listUsers(req.scope, {
      role: oneOf(req.query.role, 'role', ROLES),
      teamId: text(req.query.teamId, 'teamId', { max: 64 }),
      departmentId: text(req.query.departmentId, 'departmentId', { max: 64 }),
      q: text(req.query.q, 'Search', { max: 80 }),
      includeInactive: req.query.includeInactive === 'true',
    })),
  });
}));

router.get('/users/directory', handle(async (req, res) => res.json({ directory: (await users.directory(req.scope)) })));

router.get('/users/:id', handle(async (req, res) => res.json({ user: (await users.getUser(req.scope, req.params.id)) })));

router.post('/users', requireRole(...ADMINS), handle(async (req, res) => {
  const b = req.body || {};
  onlyKeys(b, ['name', 'email', 'role', 'branchId', 'teamId', 'departmentId', 'phone', 'password', 'extension'], 'User');
  // Rule 4: extensions are always generated by the system, never chosen by the client.
  if (b.extension !== undefined) throw httpError(400, 'Extensions are generated automatically and cannot be set manually');
  if (b.password !== undefined && passwordProblem(b.password)) throw httpError(400, passwordProblem(b.password));
  const result = await users.createUser(req.scope, {
    name: text(b.name, 'Name', { required: true, max: 80 }),
    email: email(b.email, 'Email', { required: true }),
    role: oneOf(b.role, 'Role', ['branch_admin', 'team_leader', 'employee'], { required: true }),
    branchId: text(b.branchId, 'Branch', { max: 64 }),
    teamId: text(b.teamId, 'Team', { max: 64 }),
    departmentId: text(b.departmentId, 'Department', { max: 64 }),
    phone: phone(b.phone, 'Phone'),
    password: b.password,
  });
  (await audit(req, 'user.created', { entity: 'user', entityId: result.user.id, branchId: result.user.branchId, detail: { role: result.user.role, extension: result.user.extension } }));
  res.status(201).json(result);
}));

router.patch('/users/:id', handle(async (req, res) => {
  const b = req.body || {};
  onlyKeys(b, ['name', 'phone', 'role', 'teamId', 'departmentId', 'isActive'], 'User');
  if (b.isActive !== undefined && typeof b.isActive !== 'boolean') throw httpError(400, 'isActive must be true or false');
  const user = (await users.updateUser(req.scope, req.params.id, {
    name: b.name !== undefined ? text(b.name, 'Name', { required: true, max: 80 }) : undefined,
    phone: b.phone !== undefined ? phone(b.phone, 'Phone') : undefined,
    role: b.role !== undefined ? oneOf(b.role, 'Role', ['branch_admin', 'team_leader', 'employee'], { required: true }) : undefined,
    teamId: b.teamId !== undefined ? text(b.teamId, 'Team', { max: 64 }) : undefined,
    departmentId: b.departmentId !== undefined ? (b.departmentId === null ? null : text(b.departmentId, 'Department', { max: 64 })) : undefined,
    isActive: b.isActive,
  }));
  (await audit(req, 'user.updated', { entity: 'user', entityId: user.id, branchId: user.branchId, detail: b }));
  res.json({ user });
}));

router.post('/users/:id/reset-password', requireRole(...ADMINS), handle(async (req, res) => {
  assertNotDemoAccount((await getDb().prepare('SELECT email FROM users WHERE id = ?').get(req.params.id))?.email, "Resetting a demo account's password");
  const result = await users.resetPassword(req.scope, req.params.id);
  (await audit(req, 'user.password_reset', { entity: 'user', entityId: req.params.id }));
  res.json(result);
}));

// ── Central telephony (Rules 1–3) ────────────────────────────────────────────
// Any signed-in user may read the two central numbers (softphone caller ID)...
router.get('/telephony-config/numbers', handle(async (req, res) => res.json({ numbers: (await telephony.getCentralNumbers()) })));

// ...but only the Super Admin may read or change the provider account.
router.get('/telephony-config', requireRole('super_admin'), handle(async (req, res) => {
  res.json({
    config: (await telephony.getTelephonyConfig()), providers: telephony.PROVIDERS, implementedProviders: telephony.IMPLEMENTED_PROVIDERS,
    providerLabels: telephony.PROVIDER_LABEL, providerFields: telephony.PROVIDER_FIELDS, capabilities: telephony.CAPABILITIES,
    exotelSubdomains: telephony.EXOTEL_SUBDOMAINS,
  });
}));

// ARIA inbound overflow (Phase 5): ARIA answers only after human routing found nobody.
async function overflowView() {
  const { getOverflowSettings, overflowDecision, activeOverflowCount } = await import('../aria/overflow.js');
  const { getKillSwitch } = await import('../aria/campaignCrm.js');
  const { overflowReady, ariaTransport, twilioOverflowStatus, exotelAriaStatus } = await import('../aria/exotelTransport.js');
  const settings = await getOverflowSettings(), kill = await getKillSwitch(), ready = (await overflowReady(settings.via));
  const now = overflowDecision({ settings: { ...settings, enabled: true }, killOn: kill.on, ready });
  const db = getDb();
  const last7 = (await db.prepare(`SELECT COUNT(*) AS calls, SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS answered,
      SUM(CASE WHEN disposition IN ('information_shared','not_interested','interested','callback_requested') THEN 1 ELSE 0 END) AS resolved
    FROM calls WHERE mode = 'ai_overflow' AND started_at >= ?`).get(new Date(Date.now() - 7 * 86400000).toISOString()));
  const twilio = twilioOverflowStatus();
  const { getPublicUrl } = await import('../services/twilioService.js');
  const twilioBase = telephony.publicBaseUrl() || getPublicUrl();
  const lines = {
    // Which line ARIA's own calls use right now, and whether each line could carry ARIA.
    outbound: (await ariaTransport()), forced: ['twilio', 'exotel'].includes(String(process.env.ARIA_TRANSPORT || '').toLowerCase()),
    twilio: { ready: twilio.ready, missing: twilio.missing, number: twilio.number ? `••••${twilio.number.slice(-4)}` : null,
      // Paste into the Twilio number's "A call comes in" webhook (HTTP POST). Requests are checked by Twilio's signature.
      voiceUrl: twilioBase ? `${twilioBase}/api/twilio/voice` : null },
    exotel: (await exotelAriaStatus()),
  };
  return { settings, ready, lines, killSwitch: kill.on, active: activeOverflowCount(), wouldTakeNow: settings.enabled && now.aria, reasonNow: settings.enabled ? now.reason : 'ARIA overflow is off', last7: { calls: last7.calls || 0, answered: last7.answered || 0, resolved: last7.resolved || 0 } };
}
router.get('/telephony-config/aria-overflow', requireRole('super_admin'), handle(async (req, res) => res.json(await overflowView())));
router.put('/telephony-config/aria-overflow', requireRole('super_admin'), handle(async (req, res) => {
  assertTelephonyEditable(req.user);
  const b = req.body || {};
  onlyKeys(b, ['enabled', 'start', 'end', 'timezone', 'maxConcurrent', 'via', 'outboundVia'], 'ARIA overflow');
  const { saveOverflowSettings } = await import('../aria/overflow.js');
  const settings = await saveOverflowSettings(b, req.user.id);
  (await audit(req, 'telephony.aria_overflow_changed', { entity: 'telephony_config', entityId: 'aria_overflow', branchId: null, detail: { enabled: settings.enabled, start: settings.start, end: settings.end, maxConcurrent: settings.maxConcurrent, via: settings.via, outboundVia: settings.outboundVia } }));
  res.json(await overflowView());
}));

// Call menu on the incoming number ("Press 1 for Sakas. Press 2 for Sales."). Super Admin only, like the numbers.
router.get('/telephony-config/call-menu', requireRole('super_admin'), handle(async (req, res) => res.json({ menu: (await callMenuView()) })));
router.put('/telephony-config/call-menu', requireRole('super_admin'), handle(async (req, res) => {
  assertTelephonyEditable(req.user);
  const b = req.body || {};
  onlyKeys(b, ['enabled', 'options'], 'Call menu');
  if (b.options !== undefined && !Array.isArray(b.options)) throw httpError(400, 'options must be a list');
  for (const o of b.options || []) onlyKeys(o || {}, ['key', 'label', 'userId', 'departmentId'], 'Call menu option');
  const menu = (await saveCallMenu(b, req.user.id));
  (await audit(req, 'telephony.call_menu_changed', { entity: 'telephony_config', entityId: 'call_menu', branchId: null, detail: { enabled: menu.enabled, keys: menu.options.map(o => `${o.key}:${o.label}`) } }));
  res.json({ menu });
}));

// Checks the Exotel account answers (read-only API call; never places a call).
router.post('/telephony-config/test', requireRole('super_admin'), handle(async (req, res) => {
  const result = await exotelTestConnection();
  (await audit(req, 'telephony.connection_tested', { entity: 'telephony_config', entityId: 'central', branchId: null, detail: { provider: 'exotel', ok: result.ok } }));
  res.json(result);
}));

router.put('/telephony-config', requireRole('super_admin'), handle(async (req, res) => {
  assertTelephonyEditable(req.user);
  const b = req.body || {};
  // Rule 2: the organisation has exactly two numbers; any attempt to add more is refused.
  if (['numbers', 'additionalNumbers', 'extraNumbers', 'branchNumbers'].some(k => k in b)) {
    throw httpError(400, 'The organisation uses exactly two central numbers (one incoming, one outgoing). Additional or branch numbers are not allowed.');
  }
  onlyKeys(b, ['provider', 'incomingNumber', 'outgoingNumber', 'credentials', 'ringTimeoutSec'], 'Telephony configuration');
  if (b.credentials !== undefined && (typeof b.credentials !== 'object' || b.credentials === null || Array.isArray(b.credentials))) {
    throw httpError(400, 'credentials must be an object');
  }
  const config = (await telephony.updateTelephonyConfig(req.user.id, {
    provider: oneOf(b.provider, 'Provider', telephony.PROVIDERS) ?? undefined,
    incomingNumber: b.incomingNumber !== undefined ? phone(b.incomingNumber, 'Incoming number', { required: true }) : undefined,
    outgoingNumber: b.outgoingNumber !== undefined ? phone(b.outgoingNumber, 'Outgoing number', { required: true }) : undefined,
    credentials: b.credentials,
    ringTimeoutSec: int(b.ringTimeoutSec, 'Ring timeout', { min: 5, max: 120 }) ?? undefined,
  }));
  (await audit(req, 'telephony.config_updated', { entity: 'telephony_config', entityId: 'central', branchId: null, detail: { provider: config.provider, incomingNumber: config.incomingNumber, outgoingNumber: config.outgoingNumber } }));
  res.json({ config });
}));

// ── Audit trail ──────────────────────────────────────────────────────────────
router.get('/audit', requireRole(...ADMINS), handle(async (req, res) => {
  const { pageSize, offset } = pagination(req.query, { defaultSize: 50 });
  const w = scopeWhere(req.scope, { branch: 'a.branch_id' });
  const rows = (await getDb().prepare(`SELECT a.*, u.name AS actor_name FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id
    WHERE ${w.sql} ORDER BY a.created_at DESC, a.seq DESC LIMIT ? OFFSET ?`).all(...w.params, pageSize, offset));
  res.json({
    events: rows.map(r => ({
      id: r.id, action: r.action, actorName: r.actor_name, actorRole: r.actor_role, branchId: r.branch_id,
      entity: r.entity, entityId: r.entity_id, detail: r.detail ? safeJson(r.detail) : null, createdAt: r.created_at,
    })),
  });
}));

const safeJson = s => { try { return JSON.parse(s); } catch { return s; } };

export default router;
