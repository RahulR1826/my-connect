// ERP people: users, roles and unique extensions (Business Rule 4).
import { randomBytes } from 'crypto';
import { getDb, newId, tx } from '../db/index.js';
import { publicUser, destroyUserSessions } from '../auth/index.js';
import { hashPassword } from '../auth/passwords.js';
import { canAccessBranch, scopeWhere } from '../auth/scope.js';
import { httpError, notFound } from '../utils/httpError.js';

export const FIRST_EXTENSION = 1001;

const SELECT = `SELECT u.*, b.name AS branch_name, b.code AS branch_code, t.name AS team_name,
  (SELECT COUNT(*) FROM leads l WHERE l.assigned_to = u.id AND l.status NOT IN ('converted','lost','dnd')) AS open_leads
  FROM users u LEFT JOIN branches b ON b.id = u.branch_id LEFT JOIN teams t ON t.id = u.team_id`;

const mapUser = r => r && ({
  ...publicUser(r), branchName: r.branch_name || null, branchCode: r.branch_code || null, teamName: r.team_name || null,
  openLeads: r.open_leads ?? 0,
});

/** Roles each role may create or manage. */
const MANAGEABLE = {
  super_admin: ['branch_admin', 'team_leader', 'employee'],
  branch_admin: ['team_leader', 'employee'],
  team_leader: [],
  employee: [],
};

export function canManageRole(actorRole, targetRole) {
  return (MANAGEABLE[actorRole] || []).includes(targetRole);
}

/** Next free extension. Extensions are never reused, so call history stays unambiguous. */
export function nextExtension(db = getDb()) {
  const row = db.prepare('SELECT MAX(CAST(extension AS INTEGER)) AS maxExt FROM users').get();
  return String(Math.max(FIRST_EXTENSION - 1, row.maxExt || 0) + 1);
}

export function listUsers(scope, { role, teamId, q, includeInactive = false } = {}) {
  const w = scopeWhere(scope, { branch: 'u.branch_id', team: 'u.team_id', owner: 'u.id' });
  // super_admin rows have no branch; include them only for an org-wide super admin view.
  const where = [scope.role === 'super_admin' && !scope.branchId ? '1 = 1' : w.sql];
  const params = scope.role === 'super_admin' && !scope.branchId ? [] : [...w.params];
  if (!includeInactive) where.push('u.is_active = 1');
  if (role) { where.push('u.role = ?'); params.push(role); }
  if (teamId) { where.push('u.team_id = ?'); params.push(teamId); }
  if (q) { where.push('(u.name LIKE ? OR u.email LIKE ? OR u.extension LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  return getDb().prepare(`${SELECT} WHERE ${where.join(' AND ')}
    ORDER BY CASE u.role WHEN 'super_admin' THEN 0 WHEN 'branch_admin' THEN 1 WHEN 'team_leader' THEN 2 ELSE 3 END, CAST(u.extension AS INTEGER)`)
    .all(...params).map(mapUser);
}

/** Extension directory for transfers and internal calling: same branch, minimal fields. */
export function directory(scope) {
  const params = [];
  let where = 'u.is_active = 1';
  if (scope.role !== 'super_admin') { where += ' AND (u.branch_id = ? OR u.role = \'super_admin\')'; params.push(scope.branchId); }
  else if (scope.branchId) { where += ' AND u.branch_id = ?'; params.push(scope.branchId); }
  return getDb().prepare(`SELECT u.id, u.name, u.role, u.extension, u.agent_status, u.branch_id, u.team_id, b.name AS branch_name, t.name AS team_name
    FROM users u LEFT JOIN branches b ON b.id = u.branch_id LEFT JOIN teams t ON t.id = u.team_id
    WHERE ${where} ORDER BY CAST(u.extension AS INTEGER)`).all(...params)
    .map(r => ({ id: r.id, name: r.name, role: r.role, extension: r.extension, agentStatus: r.agent_status, branchId: r.branch_id, branchName: r.branch_name, teamId: r.team_id, teamName: r.team_name }));
}

export function getUser(scope, id) {
  const row = getDb().prepare(`${SELECT} WHERE u.id = ?`).get(id);
  if (!row) throw notFound('User');
  if (scope.role === 'super_admin') return mapUser(row);
  const w = scopeWhere(scope, { branch: 'u.branch_id', team: 'u.team_id', owner: 'u.id' });
  const visible = getDb().prepare(`SELECT 1 FROM users u WHERE u.id = ? AND ${w.sql}`).get(id, ...w.params);
  if (!visible) throw notFound('User');
  return mapUser(row);
}

function assertTeamInBranch(db, teamId, branchId) {
  if (!teamId) return;
  const t = db.prepare('SELECT branch_id FROM teams WHERE id = ?').get(teamId);
  if (!t || t.branch_id !== branchId) throw httpError(400, 'The team must belong to the same branch');
}

export const generatePassword = () => randomBytes(9).toString('base64').replace(/[+/=]/g, '').slice(0, 10) + '#7';

export async function createUser(scope, { name, email, role, branchId, teamId, phone, password }) {
  if (!canManageRole(scope.role, role)) throw httpError(403, `You cannot create a ${role.replace('_', ' ')} account`);
  const targetBranch = scope.role === 'super_admin' ? branchId : scope.branchId;
  if (!targetBranch) throw httpError(400, 'Branch is required');
  if (!canAccessBranch(scope, targetBranch)) throw notFound('Branch');
  const tempPassword = password || generatePassword();
  const { salt, hash } = await hashPassword(tempPassword);

  const user = tx(() => {
    const db = getDb();
    if (!db.prepare('SELECT 1 FROM branches WHERE id = ? AND status = \'active\'').get(targetBranch)) throw httpError(400, 'Branch not found or inactive');
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw httpError(409, 'A user with this email already exists');
    assertTeamInBranch(db, teamId, targetBranch);
    const id = newId();
    const extension = nextExtension(db);
    db.prepare(`INSERT INTO users (id, name, email, password_hash, salt, role, branch_id, team_id, extension, phone)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, name, email, hash, salt, role, targetBranch, teamId || null, extension, phone || null);
    if (role === 'team_leader' && teamId) {
      db.prepare('UPDATE teams SET leader_id = ? WHERE id = ? AND leader_id IS NULL').run(id, teamId);
    }
    return getUser(scope, id);
  });
  return { user, temporaryPassword: password ? undefined : tempPassword };
}

export function updateUser(scope, id, patch) {
  return tx(() => {
    const db = getDb();
    const current = getUser(scope, id);
    const self = current.id === scope.userId;
    if (!self && !canManageRole(scope.role, current.role)) throw httpError(403, 'You cannot modify this account');
    if (self && (patch.role !== undefined || patch.isActive !== undefined || patch.teamId !== undefined)) {
      throw httpError(403, 'You cannot change your own role, team or status');
    }
    if (patch.role !== undefined && !canManageRole(scope.role, patch.role)) throw httpError(403, `You cannot assign the ${patch.role} role`);
    if (patch.teamId !== undefined) assertTeamInBranch(db, patch.teamId, current.branchId);

    const next = {
      name: patch.name ?? current.name,
      phone: patch.phone !== undefined ? patch.phone : current.phone,
      role: patch.role ?? current.role,
      teamId: patch.teamId !== undefined ? patch.teamId : current.teamId,
      isActive: patch.isActive !== undefined ? (patch.isActive ? 1 : 0) : (current.isActive ? 1 : 0),
    };
    db.prepare('UPDATE users SET name = ?, phone = ?, role = ?, team_id = ?, is_active = ? WHERE id = ?')
      .run(next.name, next.phone, next.role, next.teamId, next.isActive, id);

    // A demoted or moved leader stops leading their old team.
    if (current.role === 'team_leader' && (next.role !== 'team_leader' || next.teamId !== current.teamId || !next.isActive)) {
      db.prepare('UPDATE teams SET leader_id = NULL WHERE leader_id = ?').run(id);
    }
    if (!next.isActive) {
      destroyUserSessions(id);
      db.prepare('UPDATE users SET agent_status = \'offline\' WHERE id = ?').run(id);
    }
    return getUser(scope, id);
  });
}

export async function resetPassword(scope, id) {
  const target = getUser(scope, id);
  if (!canManageRole(scope.role, target.role)) throw httpError(403, 'You cannot reset this account\'s password');
  const temporaryPassword = generatePassword();
  const { salt, hash } = await hashPassword(temporaryPassword);
  getDb().prepare('UPDATE users SET salt = ?, password_hash = ? WHERE id = ?').run(salt, hash, id);
  destroyUserSessions(id);
  return { temporaryPassword };
}

export function setAgentStatus(userId, status) {
  getDb().prepare('UPDATE users SET agent_status = ? WHERE id = ?').run(status, userId);
}
