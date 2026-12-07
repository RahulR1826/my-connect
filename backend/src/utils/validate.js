import { httpError } from './httpError.js';
import { normalizeNumber } from '../services/twilioService.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function text(value, label, { required = false, max = 200 } = {}) {
  if (value === undefined || value === null || String(value).trim() === '') {
    if (required) throw httpError(400, `${label} is required`);
    return null;
  }
  if (typeof value !== 'string' && typeof value !== 'number') throw httpError(400, `${label} must be text`);
  const s = String(value).trim();
  if (s.length > max) throw httpError(400, `${label} must be at most ${max} characters`);
  return s;
}

export function oneOf(value, label, allowed, { required = false, fallback = null } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw httpError(400, `${label} is required`);
    return fallback;
  }
  if (!allowed.includes(value)) throw httpError(400, `${label} must be one of: ${allowed.join(', ')}`);
  return value;
}

export function email(value, label = 'Email', { required = false } = {}) {
  const s = text(value, label, { required, max: 160 });
  if (s === null) return null;
  if (!EMAIL_RE.test(s)) throw httpError(400, `${label} is not a valid email address`);
  return s.toLowerCase();
}

export function phone(value, label = 'Phone', { required = false } = {}) {
  const s = text(value, label, { required, max: 30 });
  if (s === null) return null;
  const n = normalizeNumber(s);
  if (!n) throw httpError(400, `${label} is not a valid phone number`);
  return n;
}

export function isoDate(value, label, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw httpError(400, `${label} is required`);
    return null;
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw httpError(400, `${label} must be a valid date/time`);
  return d.toISOString();
}

export function int(value, label, { min = -Infinity, max = Infinity, fallback = null } = {}) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw httpError(400, `${label} must be a whole number between ${min} and ${max}`);
  return n;
}

export function money(value, label) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1e12) throw httpError(400, `${label} must be a positive amount`);
  return Math.round(n * 100) / 100;
}

export function idList(value, label, { max = 5000 } = {}) {
  if (!Array.isArray(value) || value.length === 0) throw httpError(400, `${label} must be a non-empty list`);
  if (value.length > max) throw httpError(400, `${label} can contain at most ${max} items`);
  if (value.some(v => typeof v !== 'string' || !v || v.length > 64)) throw httpError(400, `${label} contains an invalid id`);
  return [...new Set(value)];
}

/** Reject unexpected keys so clients can't smuggle fields (e.g. extra telephony numbers). */
export function onlyKeys(body, allowed, label = 'Request') {
  const extra = Object.keys(body || {}).filter(k => !allowed.includes(k));
  if (extra.length) throw httpError(400, `${label} contains unsupported field(s): ${extra.join(', ')}`);
}

export function pagination(query, { defaultSize = 25, maxSize = 200 } = {}) {
  const page = int(query.page, 'page', { min: 1, max: 100000, fallback: 1 });
  const pageSize = int(query.pageSize, 'pageSize', { min: 1, max: maxSize, fallback: defaultSize });
  return { page, pageSize, offset: (page - 1) * pageSize };
}
