// ERP organisation: departments (problem statement: "multiple branches, departments, employees").
//
// A department is either organisation-wide (branch_id NULL, managed by the Super Admin, e.g. "Sales")
// or belongs to one branch (managed by that branch's admin or the Super Admin). Each person belongs to
// at most one department, which must be organisation-wide or in the person's own branch.
// Branch isolation (Rule 10): outside the Super Admin, people see organisation-wide departments and
// their own branch's, and member counts only ever count people in their own branch.
import { getDb, newId } from '../db/index.js';
import { httpError, notFound } from '../utils/httpError.js';

const mapDepartment = r => r && ({
  id: r.id, branchId: r.branch_id || null, branchName: r.branch_name || null, name: r.name, description: r.description || null,
  status: r.status, scope: r.branch_id ? 'branch' : 'organisation', memberCount: r.member_count ?? 0, createdAt: r.created_at,
});

/** Who a member count may include: everyone for an org-wide Super Admin, else one branch. */
function memberFilter(scope, branchFilter) {
  const branchId = scope.role === 'super_admin' ? (scope.branchId || branchFilter || null) : scope.branchId;
  return branchId ? { sql: ' AND m.branch_id = ?', params: [branchId] } : { sql: '', params: [] };
}

function visibility(scope, branchFilter) {
  if (scope.role === 'super_admin') {
    const b = scope.branchId || branchFilter;
    return b ? { sql: '(d.branch_id IS NULL OR d.branch_id = ?)', params: [b] } : { sql: '1 = 1', params: [] };
  }
  if (!scope.branchId) return { sql: '0 = 1', params: [] };
  return { sql: '(d.branch_id IS NULL OR d.branch_id = ?)', params: [scope.branchId] };
}

async function select(scope, where, params, branchFilter) {
  const m = memberFilter(scope, branchFilter);
  return getDb().prepare(`SELECT d.*, b.name AS branch_name,
      (SELECT COUNT(*) FROM users m WHERE m.department_id = d.id AND m.is_active = 1${m.sql}) AS member_count
    FROM departments d LEFT JOIN branches b ON b.id = d.branch_id
    WHERE ${where} ORDER BY d.branch_id IS NOT NULL, b.name, d.name`).all(...m.params, ...params);
}

export async function listDepartments(scope, { branchId, includeInactive = false } = {}) {
  const v = visibility(scope, branchId);
  const where = [v.sql];
  if (!includeInactive) where.push("d.status = 'active'");
  return (await select(scope, where.join(' AND '), v.params, branchId)).map(mapDepartment);
}

export async function getDepartment(scope, id) {
  const v = visibility(scope);
  const [row] = await select(scope, `d.id = ? AND ${v.sql}`, [id, ...v.params]);
  if (!row) throw notFound('Department');
  return mapDepartment(row);
}

async function assertNameFree(db, name, branchId, exceptId = null) {
  // A branch department may not repeat an organisation-wide name, and names are unique within a branch.
  const clash = branchId
    ? await db.prepare('SELECT 1 FROM departments WHERE LOWER(name) = LOWER(?) AND (branch_id = ? OR branch_id IS NULL) AND id <> ?').get(name, branchId, exceptId || '')
    : await db.prepare('SELECT 1 FROM departments WHERE LOWER(name) = LOWER(?) AND branch_id IS NULL AND id <> ?').get(name, exceptId || '');
  if (clash) throw httpError(409, `A department named "${name}" already exists${branchId ? ' in this branch or organisation-wide' : ''}`);
}

export async function createDepartment(scope, { branchId, name, description, actorId }) {
  let target;
  if (scope.role === 'super_admin') target = branchId || null;
  else if (scope.role === 'branch_admin') {
    if (branchId && branchId !== scope.branchId) throw httpError(403, 'You can only add departments to your own branch');
    target = scope.branchId;
  } else throw httpError(403, 'You do not have permission to do this');
  const db = getDb();
  if (target && !(await db.prepare("SELECT 1 FROM branches WHERE id = ? AND status = 'active'").get(target))) throw httpError(400, 'Branch not found or inactive');
  await assertNameFree(db, name, target);
  const id = newId();
  await db.prepare('INSERT INTO departments (id, branch_id, name, description, created_by) VALUES (?, ?, ?, ?, ?)').run(id, target, name, description || null, actorId || null);
  return getDepartment(scope, id);
}

export async function updateDepartment(scope, id, { name, description, status }) {
  const db = getDb();
  const current = await getDepartment(scope, id);
  if (scope.role === 'branch_admin' && !current.branchId) throw httpError(403, 'Only the Super Admin can change an organisation-wide department');
  if (!['super_admin', 'branch_admin'].includes(scope.role)) throw httpError(403, 'You do not have permission to do this');
  if (name && name.toLowerCase() !== current.name.toLowerCase()) await assertNameFree(db, name, current.branchId, id);
  if (status === 'inactive' && current.status === 'active') {
    // Safeguard: nobody is left in a closed department (counted across every branch, not just the viewer's).
    const { n } = await db.prepare('SELECT COUNT(*) AS n FROM users WHERE department_id = ? AND is_active = 1').get(id);
    if (n > 0) throw httpError(409, `Move the ${n} ${n === 1 ? 'person' : 'people'} in ${current.name} to another department before closing it`);
  }
  await db.prepare('UPDATE departments SET name = COALESCE(?, name), description = CASE WHEN ? THEN ? ELSE description END, status = COALESCE(?, status) WHERE id = ?')
    .run(name || null, description !== undefined ? 1 : 0, description || null, status || null, id);
  return getDepartment(scope, id);
}

/** A person in `branchId` may join `departmentId` only if it is active and organisation-wide or in that branch. */
export async function assertDepartmentFor(db, departmentId, branchId) {
  if (!departmentId) return;
  const d = await db.prepare('SELECT branch_id, status FROM departments WHERE id = ?').get(departmentId);
  if (!d || (d.branch_id && d.branch_id !== branchId)) throw httpError(400, 'The department must be organisation-wide or belong to the same branch');
  if (d.status !== 'active') throw httpError(400, 'That department is closed');
}
