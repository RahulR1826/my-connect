// Call menu on the central incoming number: "Press 1 for Sakas. Press 2 for Sales. Or stay on the line."
// Each key goes to one person or to a department. The chosen person (or the department's free person who has
// waited longest) is rung first; if they cannot take it, routing falls back exactly as before: the customer's own
// person (or their backup while on leave), anyone free in the branch, then ARIA. Pressing nothing changes nothing.
// A menu key is one digit; extensions are four digits, so the two never clash.
import { getDb, nowIso } from '../db/index.js';
import { listRecords, putRecord } from '../config/database.js';
import { httpError } from '../utils/httpError.js';
import { backupFor, onLeave } from './leaveService.js';

const KIND = 'telephony_settings';
const ID = 'call_menu';
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const ORG = 'MY CONNECT';

let cache = null;
export function _resetCallMenuCache() { cache = null; }

export async function getCallMenu() {
  if (cache) return cache;
  const saved = (await listRecords(KIND)).find(r => r.id === ID) || {};
  cache = { enabled: Boolean(saved.enabled), options: Array.isArray(saved.options) ? saved.options : [], changedBy: saved.changedBy || null, changedAt: saved.changedAt || null };
  return cache;
}

/** What the caller hears. Written from the menu, so it always matches the keys. */
export function greetingFor(menu) {
  const opts = (menu?.options || []);
  if (!opts.length) return `Welcome to ${ORG}. Please stay on the line and we will connect you.`;
  return `Welcome to ${ORG}. ${opts.map(o => `Press ${o.key} for ${o.label}.`).join(' ')} Or stay on the line and we will connect you.`;
}

/** Safe for the public customer-phone page and the Exotel greeting: keys and labels only. */
export async function publicCallMenu() {
  const m = (await getCallMenu());
  if (!m.enabled || !m.options.length) return { enabled: false, options: [], greeting: null };
  return { enabled: true, options: m.options.map(o => ({ key: o.key, label: o.label })), greeting: greetingFor(m) };
}

/** Admin view: each option with who or what it reaches now. */
export async function callMenuView() {
  const m = (await getCallMenu());
  const db = getDb();
  const options = [];
  for (const o of m.options) {
    const u = o.userId ? (await db.prepare('SELECT id, name, extension, is_active FROM users WHERE id = ?').get(o.userId)) : null;
    const d = o.departmentId ? (await db.prepare("SELECT id, name, status FROM departments WHERE id = ?").get(o.departmentId)) : null;
    options.push({ ...o, target: u ? { kind: 'user', name: u.name, extension: u.extension, active: Boolean(u.is_active) } : d ? { kind: 'department', name: d.name, active: d.status === 'active' } : null });
  }
  return { enabled: m.enabled, options, greeting: greetingFor(m), changedAt: m.changedAt };
}

export async function saveCallMenu(data = {}, userId = null) {
  const db = getDb();
  const enabled = data.enabled === undefined ? (await getCallMenu()).enabled : Boolean(data.enabled);
  const raw = Array.isArray(data.options) ? data.options : (await getCallMenu()).options;
  if (raw.length > 9) throw httpError(400, 'A call menu has at most 9 options (keys 1 to 9)');
  const seen = new Set();
  const options = [];
  for (const o of raw) {
    const key = String(o?.key ?? '').trim();
    if (!KEYS.includes(key)) throw httpError(400, 'Each option needs a key from 1 to 9');
    if (seen.has(key)) throw httpError(400, `Key ${key} is used twice`);
    seen.add(key);
    const uid = o.userId ? String(o.userId).slice(0, 64) : null;
    const did = o.departmentId ? String(o.departmentId).slice(0, 64) : null;
    if (Boolean(uid) === Boolean(did)) throw httpError(400, `Key ${key}: choose one person or one department`);
    let label = String(o.label || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (uid) {
      const u = (await db.prepare("SELECT name, is_active, role FROM users WHERE id = ?").get(uid));
      if (!u || !u.is_active) throw httpError(400, `Key ${key}: that person is not an active user`);
      if (!['employee', 'team_leader', 'branch_admin'].includes(u.role)) throw httpError(400, `Key ${key}: choose an employee, team leader or branch admin`);
      if (!label) label = u.name.split(' ')[0];
    } else {
      const d = (await db.prepare("SELECT name, status FROM departments WHERE id = ?").get(did));
      if (!d || d.status !== 'active') throw httpError(400, `Key ${key}: that department is not active`);
      if (!label) label = d.name;
    }
    if (!/^[\p{L}\p{N} .,'&()-]+$/u.test(label)) throw httpError(400, `Key ${key}: use letters, numbers and simple punctuation in the label`);
    options.push({ key, label, userId: uid, departmentId: did });
  }
  options.sort((a, b) => a.key.localeCompare(b.key));
  if (enabled && !options.length) throw httpError(400, 'Add at least one option before turning the call menu on');
  const next = { enabled, options, changedBy: userId, changedAt: nowIso() };
  await putRecord(KIND, ID, { ...next, id: ID });
  cache = next;
  return callMenuView();
}

/** The option for a key the caller pressed, or null (menu off, or no such key). */
export async function resolveMenuKey(key) {
  const k = String(key ?? '').replace(/\D/g, '');
  if (k.length !== 1) return null;
  const m = (await getCallMenu());
  if (!m.enabled) return null;
  return m.options.find(o => o.key === k) || null;
}

/**
 * Who to ring first for a pressed key, best first. A person on leave is replaced by their backup (team leader).
 * A department gives its members who are Available, longest without a call first. The caller still checks each
 * one can take this kind of call (softphone open, or a phone number for Exotel).
 */
export async function menuCandidates(option) {
  if (!option) return [];
  const db = getDb();
  if (option.userId) {
    const u = (await db.prepare('SELECT * FROM users WHERE id = ? AND is_active = 1').get(option.userId));
    if (!u) return [];
    if (onLeave(u)) { const b = (await backupFor(u)); return b ? [b.id] : []; }
    return [u.id];
  }
  const rows = (await db.prepare(`SELECT u.id, (SELECT MAX(c.started_at) FROM calls c WHERE c.employee_id = u.id) AS last_call
    FROM users u WHERE u.is_active = 1 AND u.department_id = ? AND u.agent_status = 'available' AND u.role IN ('employee','team_leader')
    ORDER BY COALESCE(last_call, '') ASC`).all(option.departmentId));
  return rows.map(r => r.id);
}

/** The person a pressed key is for (for "is not available" messages and the intended agent), or null for a department. */
export async function menuPerson(option) {
  return option?.userId ? (await getDb().prepare('SELECT * FROM users WHERE id = ?').get(option.userId)) : null;
}
