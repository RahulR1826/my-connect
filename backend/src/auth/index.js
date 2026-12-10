// Multi-role authentication: opaque session tokens stored hashed in auth_sessions,
// accepted from an HttpOnly cookie (web) or an Authorization: Bearer header (mobile app).
import { createHash, randomBytes } from 'crypto';
import { getDb, nowIso } from '../db/index.js';
import { buildScope } from './scope.js';

export const SESSION_COOKIE = 'myconnect_session';
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const hashToken = token => createHash('sha256').update(token).digest('hex');

export function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id, name: row.name, email: row.email, role: row.role,
    branchId: row.branch_id || null, teamId: row.team_id || null,
    extension: row.extension, phone: row.phone || null,
    agentStatus: row.agent_status, isActive: Boolean(row.is_active),
    lastLoginAt: row.last_login_at || null, createdAt: row.created_at,
  };
}

export async function createSession(userId) {
  const token = randomBytes(32).toString('hex');
  const db = getDb();
  (await db.prepare('INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(hashToken(token), userId, Date.now() + TTL_MS));
  (await db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), userId));
  // Opportunistic cleanup of expired sessions.
  (await db.prepare('DELETE FROM auth_sessions WHERE expires_at < ?').run(Date.now()));
  return { token, expiresAt: Date.now() + TTL_MS };
}

export async function destroySession(token) {
  if (token) (await getDb().prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(hashToken(token)));
}

export async function destroyUserSessions(userId) {
  (await getDb().prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(userId));
}

export function tokenFromRequest(req) {
  const header = req.headers.authorization || '';
  if (/^Bearer\s+/i.test(header)) return header.replace(/^Bearer\s+/i, '').trim();
  return tokenFromCookieHeader(req.headers.cookie);
}

export function tokenFromCookieHeader(cookieHeader = '') {
  const part = String(cookieHeader || '').split(';').map(p => p.trim()).find(p => p.startsWith(SESSION_COOKIE + '='));
  return part ? decodeURIComponent(part.slice(SESSION_COOKIE.length + 1)) : '';
}

/** Resolve a raw token to an active user, or null. Used by HTTP and WebSocket auth. */
export async function userFromToken(token) {
  if (!token || token.length > 200) return null;
  const row = (await getDb().prepare(`SELECT u.* FROM auth_sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.is_active = 1`).get(hashToken(token), Date.now()));
  return publicUser(row);
}

export function setSessionCookie(req, res, token, maxAge = TTL_MS) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure || req.get('x-forwarded-proto') === 'https',
    path: '/',
    maxAge,
  });
}

export async function requireAuth(req, res, next) {
  try {
    const user = (await userFromToken(tokenFromRequest(req)));
    if (!user) return res.status(401).json({ error: 'Please sign in to continue', code: 'UNAUTHENTICATED' });
    req.user = user;
    req.scope = buildScope(user, req.query.branchId);
    next();
  } catch (e) { next(e); }
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Please sign in to continue', code: 'UNAUTHENTICATED' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'You do not have permission to do this', code: 'FORBIDDEN' });
    }
    next();
  };
}
