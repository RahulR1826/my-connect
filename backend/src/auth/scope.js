// Branch-level data isolation (Business Rule 10).
//
// Every repository function takes a `scope` built here from the signed-in user and
// builds its own WHERE clause with scopeWhere(). There are no unscoped repository
// entry points, so a route cannot forget to filter by branch.

export function buildScope(user, requestedBranchId) {
  const scope = { role: user.role, userId: user.id, branchId: user.branchId || null, teamId: user.teamId || null };
  // Only the Super Admin is organisation-wide; they may narrow their view to one branch.
  if (user.role === 'super_admin') scope.branchId = typeof requestedBranchId === 'string' && requestedBranchId ? requestedBranchId : null;
  return Object.freeze(scope);
}

const DENY = Object.freeze({ sql: '0 = 1', params: [] });

/**
 * SQL fragment restricting rows to what `scope` may see.
 * cols.branch — branch column (required)
 * cols.team   — team column, used for team leaders
 * cols.owner  — owning-employee column, used for employees (and team leaders' own rows)
 * A role whose column is not provided sees nothing (fail closed).
 */
export function scopeWhere(scope, cols) {
  const { branch, team, owner } = cols;
  switch (scope.role) {
    case 'super_admin':
      return scope.branchId ? { sql: `${branch} = ?`, params: [scope.branchId] } : { sql: '1 = 1', params: [] };
    case 'branch_admin':
      return scope.branchId ? { sql: `${branch} = ?`, params: [scope.branchId] } : DENY;
    case 'team_leader': {
      if (!scope.branchId) return DENY;
      if (team && owner && scope.teamId) return { sql: `(${branch} = ? AND (${team} = ? OR ${owner} = ?))`, params: [scope.branchId, scope.teamId, scope.userId] };
      if (team && scope.teamId) return { sql: `(${branch} = ? AND ${team} = ?)`, params: [scope.branchId, scope.teamId] };
      if (owner) return { sql: `(${branch} = ? AND ${owner} = ?)`, params: [scope.branchId, scope.userId] };
      return DENY;
    }
    case 'employee':
      return owner && scope.branchId ? { sql: `(${branch} = ? AND ${owner} = ?)`, params: [scope.branchId, scope.userId] } : DENY;
    default:
      return DENY;
  }
}

/** True when `scope` may act on something that lives in `branchId`. */
export function canAccessBranch(scope, branchId) {
  if (scope.role === 'super_admin') return true;
  return Boolean(branchId) && scope.branchId === branchId;
}

export const isAdmin = scope => scope.role === 'super_admin' || scope.role === 'branch_admin';
export const isManager = scope => isAdmin(scope) || scope.role === 'team_leader';
