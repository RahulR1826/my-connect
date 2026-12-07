// Central telephony configuration (Business Rules 1–3).
// One row (id = 'central'), one provider account, exactly two virtual numbers.
import { getDb, nowIso } from '../db/index.js';
import { httpError } from '../utils/httpError.js';

export const PROVIDERS = ['simulator', 'twilio', 'exotel', 'plivo'];

/** Credential fields each provider needs. */
export const PROVIDER_FIELDS = {
  simulator: [],
  twilio: ['accountSid', 'authToken'],
  exotel: ['accountSid', 'apiKey', 'apiToken', 'subdomain'],
  plivo: ['authId', 'authToken'],
};

const MASK = '••••';
const mask = v => (typeof v === 'string' && v.length > 4 ? MASK + v.slice(-4) : v ? MASK : '');

function row() {
  return getDb().prepare('SELECT c.*, u.name AS updated_by_name FROM telephony_config c LEFT JOIN users u ON u.id = c.updated_by WHERE c.id = \'central\'').get();
}

function map(r, { reveal = false } = {}) {
  if (!r) return null;
  const creds = JSON.parse(r.credentials_json || '{}');
  const fields = PROVIDER_FIELDS[r.provider] || [];
  return {
    provider: r.provider,
    incomingNumber: r.incoming_number,
    outgoingNumber: r.outgoing_number,
    ringTimeoutSec: r.ring_timeout_sec,
    autoRecord: true, // Rule 5: always on; not configurable.
    credentials: Object.fromEntries(fields.map(f => [f, reveal ? creds[f] || '' : mask(creds[f])])),
    credentialsComplete: fields.every(f => Boolean(creds[f])),
    updatedBy: r.updated_by_name || null,
    updatedAt: r.updated_at,
  };
}

export function getTelephonyConfig(opts) {
  return map(row(), opts);
}

/** The two central numbers; safe to show every signed-in user (caller ID on the softphone). */
export function getCentralNumbers() {
  const r = row();
  return r ? { incomingNumber: r.incoming_number, outgoingNumber: r.outgoing_number, provider: r.provider } : null;
}

export function ensureTelephonyConfig({ incomingNumber, outgoingNumber }) {
  getDb().prepare(`INSERT OR IGNORE INTO telephony_config (id, provider, incoming_number, outgoing_number) VALUES ('central', 'simulator', ?, ?)`)
    .run(incomingNumber, outgoingNumber);
}

export function updateTelephonyConfig(userId, { provider, incomingNumber, outgoingNumber, credentials, ringTimeoutSec }) {
  const current = row();
  if (!current) throw httpError(500, 'Central telephony is not initialised');
  const nextProvider = provider ?? current.provider;
  const nextIn = incomingNumber ?? current.incoming_number;
  const nextOut = outgoingNumber ?? current.outgoing_number;
  if (nextIn === nextOut) throw httpError(400, 'The incoming and outgoing numbers must be two different numbers');

  // Keep stored secrets when the client sends back the masked value or leaves a field blank.
  const stored = JSON.parse(current.credentials_json || '{}');
  const fields = PROVIDER_FIELDS[nextProvider];
  const nextCreds = {};
  for (const f of fields) {
    const v = credentials?.[f];
    nextCreds[f] = typeof v === 'string' && v && !v.startsWith(MASK) ? v.trim() : (provider && provider !== current.provider ? '' : stored[f] || '');
  }
  if (credentials) {
    const unknown = Object.keys(credentials).filter(k => !fields.includes(k));
    if (unknown.length) throw httpError(400, `Unsupported credential field(s) for ${nextProvider}: ${unknown.join(', ')}`);
  }

  getDb().prepare(`UPDATE telephony_config SET provider = ?, incoming_number = ?, outgoing_number = ?, credentials_json = ?,
    ring_timeout_sec = ?, updated_by = ?, updated_at = ? WHERE id = 'central'`)
    .run(nextProvider, nextIn, nextOut, JSON.stringify(nextCreds), ringTimeoutSec ?? current.ring_timeout_sec, userId, nowIso());
  return getTelephonyConfig();
}
