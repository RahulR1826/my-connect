// ERP organisation: branches and teams.
import { getDb, newId, tx } from '../db/index.js';
import { canAccessBranch, scopeWhere } from '../auth/scope.js';
import { httpError, notFound } from '../utils/httpError.js';

const mapBranch = r => r && ({
  id: r.id, name: r.name, code: r.code, city: r.city, address: r.address, status: r.status, createdAt: r.created_at,
  ...(r.employee_count !== undefined ? {
    stats: { employees: r.employee_count, teams: r.team_count, leads: r.lead_count, openFollowUps: r.open_followups },
  } : {}),
  ...(r.admin_names !== undefined ? { admins: r.admin_names ? r.admin_names.split('||') : [] } : {}),
});

const mapTeam = r => r && ({
  id: r.id, branchId: r.branch_id, branchName: r.branch_name, name: r.name,
  leaderId: r.leader_id, leaderName: r.leader_name || null, memberCount: r.member_count ?? undefined, createdAt: r.created_at,
});

// ── Branches ─────────────────────────────────────────────────────────────────
export async function listBranches(scope) {
  const w = scopeWhere(scope, { branch: 'b.id', team: 'NULL', owner: 'NULL' });
  // Team leaders and employees see their own branch record (name/code only matters to them).
  const where = scope.role === 'super_admin' ? w : { sql: 'b.id = ?', params: [scope.branchId] };
  return (await getDb().prepare(`SELECT b.*,
      (SELECT COUNT(*) FROM users u WHERE u.branch_id = b.id AND u.is_active = 1) AS employee_count,
      (SELECT COUNT(*) FROM teams t WHERE t.branch_id = b.id) AS team_count,
      (SELECT COUNT(*) FROM leads l WHERE l.branch_id = b.id) AS lead_count,
      (SELECT COUNT(*) FROM follow_ups f WHERE f.branch_id = b.id AND f.status = 'pending') AS open_followups,
      (SELECT GROUP_CONCAT(u.name ORDER BY u.name SEPARATOR '||') FROM users u WHERE u.branch_id = b.id AND u.role = 'branch_admin' AND u.is_active = 1) AS admin_names
    FROM branches b WHERE ${where.sql} ORDER BY b.created_at`).all(...where.params)).map(mapBranch);
}

export async function getBranch(scope, id) {
  if (!canAccessBranch(scope, id)) throw notFound('Branch');
  const row = (await getDb().prepare('SELECT * FROM branches WHERE id = ?').get(id));
  if (!row) throw notFound('Branch');
  return mapBranch(row);
}

export async function createBranch({ name, code, city, address }) {
  const db = getDb();
  if ((await db.prepare('SELECT 1 FROM branches WHERE code = ?').get(code))) throw httpError(409, `Branch code ${code} is already in use`);
  const id = newId();
  (await db.prepare('INSERT INTO branches (id, name, code, city, address) VALUES (?, ?, ?, ?, ?)').run(id, name, code.toUpperCase(), city, address));
  return mapBranch((await db.prepare('SELECT * FROM branches WHERE id = ?').get(id)));
}

export async function updateBranch(id, patch) {
  const db = getDb();
  const row = (await db.prepare('SELECT * FROM branches WHERE id = ?').get(id));
  if (!row) throw notFound('Branch');
  if (patch.code && patch.code.toUpperCase() !== row.code && (await db.prepare('SELECT 1 FROM branches WHERE code = ? AND id <> ?').get(patch.code, id))) {
    throw httpError(409, `Branch code ${patch.code} is already in use`);
  }
  const next = {
    name: patch.name ?? row.name, code: (patch.code ?? row.code).toUpperCase(), city: patch.city !== undefined ? patch.city : row.city,
    address: patch.address !== undefined ? patch.address : row.address, status: patch.status ?? row.status,
  };
  (await db.prepare('UPDATE branches SET name = ?, code = ?, city = ?, address = ?, status = ? WHERE id = ?').run(next.name, next.code, next.city, next.address, next.status, id));
  return mapBranch((await db.prepare('SELECT * FROM branches WHERE id = ?').get(id)));
}

// ── Teams ────────────────────────────────────────────────────────────────────
const TEAM_SELECT = `SELECT t.*, b.name AS branch_name, u.name AS leader_name,
  (SELECT COUNT(*) FROM users m WHERE m.team_id = t.id AND m.is_active = 1 AND m.role = 'employee') AS member_count
  FROM teams t JOIN branches b ON b.id = t.branch_id LEFT JOIN users u ON u.id = t.leader_id`;

export async function listTeams(scope, { branchId } = {}) {
  // Team metadata is visible branch-wide (needed for transfers and assignment pickers).
  const params = [];
  let where = '1 = 1';
  if (scope.role !== 'super_admin') { where = 't.branch_id = ?'; params.push(scope.branchId); }
  else if (scope.branchId || branchId) { where = 't.branch_id = ?'; params.push(scope.branchId || branchId); }
  return (await getDb().prepare(`${TEAM_SELECT} WHERE ${where} ORDER BY b.name, t.name`).all(...params)).map(mapTeam);
}

export async function getTeam(scope, id) {
  const row = (await getDb().prepare(`${TEAM_SELECT} WHERE t.id = ?`).get(id));
  if (!row || !canAccessBranch(scope, row.branch_id)) throw notFound('Team');
  return mapTeam(row);
}

async function assertLeader(db, leaderId, branchId) {
  if (!leaderId) return;
  const u = (await db.prepare('SELECT * FROM users WHERE id = ?').get(leaderId));
  if (!u || u.branch_id !== branchId || !u.is_active) throw httpError(400, 'The team leader must be an active user of the same branch');
  if (u.role !== 'team_leader') throw httpError(400, 'Only a user with the Team Leader role can lead a team');
}

export async function createTeam(scope, { branchId, name, leaderId }) {
  if (!canAccessBranch(scope, branchId)) throw notFound('Branch');
  return (await tx(async () => {
    const db = getDb();
    if (!(await db.prepare('SELECT 1 FROM branches WHERE id = ?').get(branchId))) throw notFound('Branch');
    if ((await db.prepare('SELECT 1 FROM teams WHERE branch_id = ? AND name = ?').get(branchId, name))) throw httpError(409, `A team named "${name}" already exists in this branch`);
    (await assertLeader(db, leaderId, branchId));
    const id = newId();
    (await db.prepare('INSERT INTO teams (id, branch_id, name, leader_id) VALUES (?, ?, ?, ?)').run(id, branchId, name, leaderId || null));
    if (leaderId) (await db.prepare('UPDATE users SET team_id = ? WHERE id = ?').run(id, leaderId));
    return getTeam(scope, id);
  }));
}

export async function updateTeam(scope, id, { name, leaderId }) {
  return (await tx(async () => {
    const db = getDb();
    const team = (await getTeam(scope, id));
    if (name && name !== team.name && (await db.prepare('SELECT 1 FROM teams WHERE branch_id = ? AND name = ? AND id <> ?').get(team.branchId, name, id))) {
      throw httpError(409, `A team named "${name}" already exists in this branch`);
    }
    if (leaderId !== undefined) {
      (await assertLeader(db, leaderId, team.branchId));
      // A leader leads one team at a time.
      if (leaderId) {
        (await db.prepare('UPDATE teams SET leader_id = NULL WHERE leader_id = ? AND id <> ?').run(leaderId, id));
        (await db.prepare('UPDATE users SET team_id = ? WHERE id = ?').run(id, leaderId));
      }
    }
    (await db.prepare('UPDATE teams SET name = COALESCE(?, name), leader_id = CASE WHEN ? THEN ? ELSE leader_id END WHERE id = ?')
      .run(name || null, leaderId !== undefined ? 1 : 0, leaderId || null, id));
    return getTeam(scope, id);
  }));
}
