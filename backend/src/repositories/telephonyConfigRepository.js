// Central telephony configuration (Business Rules 1–3).
// One row (id = 'central'), one provider account, exactly two virtual numbers.
//
// Providers:
//   simulator  built in, browser-to-browser audio; clearly a simulation (no carrier).
//   exotel     real carrier calls through Exotel (see telephony/exotel/).
//   twilio, plivo  listed for the roadmap only: they cannot be selected until implemented.
//
// Secrets (API key/token, webhook token) are encrypted with TELEPHONY_ENCRYPTION_KEY before they are stored,
// are never returned to a browser, and can instead come from the server environment (EXOTEL_*).
import { randomBytes } from 'node:crypto';
import { getDb, nowIso, ignoreDuplicate } from '../db/index.js';
import { httpError } from '../utils/httpError.js';
import { logger } from '../utils/logger.js';
import { encryptionAvailable, isEncrypted, open, seal } from '../utils/secretBox.js';

export const PROVIDERS = ['simulator', 'exotel', 'twilio', 'plivo'];
export const IMPLEMENTED_PROVIDERS = ['simulator', 'exotel'];
export const PROVIDER_LABEL = { simulator: 'Built-in simulator', exotel: 'Exotel', twilio: 'Twilio', plivo: 'Plivo' };

/** Credential fields each provider needs. */
export const PROVIDER_FIELDS = {
  simulator: [],
  exotel: ['accountSid', 'apiKey', 'apiToken', 'subdomain'],
  twilio: ['accountSid', 'authToken'],
  plivo: ['authId', 'authToken'],
};
const SECRET_FIELDS = new Set(['apiKey', 'apiToken', 'authToken', 'webhookToken']);
export const EXOTEL_SUBDOMAINS = ['api.exotel.com', 'api.in.exotel.com'];

/** What each provider can actually do in this build (shown in the UI; unsupported controls are disabled). */
export const CAPABILITIES = {
  simulator: { carrier: false, browserAudio: true, agentEndpoint: 'browser', outbound: true, inbound: true, hangup: true, transfer: true, recording: 'browser' },
  exotel: { carrier: true, browserAudio: false, agentEndpoint: 'phone', outbound: true, inbound: true, hangup: true, transfer: false, recording: 'provider' },
  twilio: { carrier: true, implemented: false },
  plivo: { carrier: true, implemented: false },
};

const MASK = '••••';
const mask = v => (typeof v === 'string' && v.length > 4 ? MASK + v.slice(-4) : v ? MASK : '');

async function row() {
  return (await getDb().prepare('SELECT c.*, u.name AS updated_by_name FROM telephony_config c LEFT JOIN users u ON u.id = c.updated_by WHERE c.id = \'central\'').get());
}
const storedCreds = r => { try { return JSON.parse(r?.credentials_json || '{}'); } catch { return {}; } };
const plain = (creds, f) => (SECRET_FIELDS.has(f) ? open(creds[f]) : creds[f] || '');

/** Exotel account: from the database (Super Admin, encrypted) or else from the server environment. */
export async function exotelCredentials() {
  const creds = storedCreds((await row()));
  const db = { accountSid: plain(creds, 'accountSid'), apiKey: plain(creds, 'apiKey'), apiToken: plain(creds, 'apiToken'), subdomain: plain(creds, 'subdomain') };
  const env = {
    accountSid: process.env.EXOTEL_ACCOUNT_SID || '', apiKey: process.env.EXOTEL_API_KEY || '',
    apiToken: process.env.EXOTEL_API_TOKEN || '', subdomain: process.env.EXOTEL_SUBDOMAIN || '',
  };
  const dbComplete = Boolean(db.accountSid && db.apiKey && db.apiToken);
  const pick = dbComplete ? db : env;
  return {
    ...pick,
    subdomain: pick.subdomain || 'api.exotel.com',
    complete: Boolean(pick.accountSid && pick.apiKey && pick.apiToken),
    source: dbComplete ? 'database' : env.accountSid ? 'environment' : null,
  };
}

/** The secret in every Exotel webhook URL. Env first; otherwise generated once and stored encrypted. */
export async function exotelWebhookToken({ create = false } = {}) {
  if (process.env.EXOTEL_WEBHOOK_TOKEN) return process.env.EXOTEL_WEBHOOK_TOKEN;
  const r = (await row());
  const creds = storedCreds(r);
  const existing = open(creds.webhookToken);
  if (existing || !create || !encryptionAvailable()) return existing || '';
  const token = randomBytes(24).toString('hex');
  creds.webhookToken = seal(token);
  (await getDb().prepare("UPDATE telephony_config SET credentials_json = ? WHERE id = 'central'").run(JSON.stringify(creds)));
  return token;
}

export function publicBaseUrl() {
  return (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || process.env.RUNTIME_PUBLIC_URL || '').replace(/\/$/, '');
}

export async function exotelWebhookUrls() {
  const base = publicBaseUrl();
  const token = (await exotelWebhookToken({ create: true }));
  if (!base || !token) return null;
  const u = p => `${base}/api/telephony/exotel/${p}?t=${token}`;
  // ARIA overflow: the Voicebot (AgentStream) applet on the 302 branch of the Passthru streams here.
  // The token travels in the query string only: credentials in the URL (wss://user:pass@host) hide the host in the
  // settings page and are refused by some applet fields. The stream checks the query token in constant time.
  const ws = base.replace(/^http/, 'ws');
  return { status: u('status'), gather: u('gather'), dialWhom: u('dial-whom'), passthru: u('passthru'), ariaStream: `${ws}/api/telephony/exotel/stream/${encodeURIComponent(token)}?sample-rate=16000` };
}

/**
 * What the settings form shows for Exotel: the account in use, wherever it comes from (saved here or the server
 * environment). Secrets are masked; sending a masked value back keeps the stored one, so nothing is retyped.
 */
async function exotelFormValues(r) {
  const ex = (await exotelCredentials()), saved = storedCreds(r);
  const fromEnv = ex.source === 'environment';
  return {
    accountSid: fromEnv ? mask(ex.accountSid) : saved.accountSid || '',
    apiKey: mask(ex.apiKey), apiToken: mask(ex.apiToken),
    subdomain: fromEnv ? ex.subdomain : saved.subdomain || '',
  };
}

async function map(r) {
  if (!r) return null;
  const creds = storedCreds(r);
  const fields = PROVIDER_FIELDS[r.provider] || [];
  const out = {
    provider: r.provider,
    providerLabel: PROVIDER_LABEL[r.provider] || r.provider,
    live: CAPABILITIES[r.provider]?.carrier === true,
    capabilities: CAPABILITIES[r.provider] || {},
    incomingNumber: r.incoming_number,
    outgoingNumber: r.outgoing_number,
    ringTimeoutSec: r.ring_timeout_sec,
    autoRecord: true, // Rule 5: always on; not configurable.
    credentials: Object.fromEntries(fields.map(f => [f, SECRET_FIELDS.has(f) ? mask(open(creds[f]) || (isEncrypted(creds[f]) ? 'x' : '')) : creds[f] || ''])),
    credentialsComplete: fields.every(f => Boolean(creds[f])),
    encryptionAvailable: encryptionAvailable(),
    lastWebhookAt: r.last_webhook_at || null,
    lastProviderError: r.last_provider_error || null,
    lastProviderErrorAt: r.last_provider_error_at || null,
    updatedBy: r.updated_by_name || null,
    updatedAt: r.updated_at,
  };
  if (r.provider === 'exotel' || creds.accountSid || process.env.EXOTEL_ACCOUNT_SID) {
    const ex = (await exotelCredentials());
    out.exotel = {
      credentials: (await exotelFormValues(r)),
      configured: ex.complete, source: ex.source, subdomain: ex.subdomain,
      accountSid: ex.accountSid ? mask(ex.accountSid) : '',
      publicBaseUrl: publicBaseUrl() || null,
      webhookUrls: (await exotelWebhookUrls()), // contains the webhook token: Super Admin only (route is role-checked)
    };
  }
  if (r.provider === 'exotel') { out.credentials = out.exotel.credentials; out.credentialsComplete = out.exotel.configured; }
  return out;
}

export async function getTelephonyConfig() {
  return map((await row()));
}

/** The two central numbers; safe to show every signed-in user (caller ID on the softphone). */
export async function getCentralNumbers() {
  const r = (await row());
  return r ? { incomingNumber: r.incoming_number, outgoingNumber: r.outgoing_number, provider: r.provider, live: CAPABILITIES[r.provider]?.carrier === true } : null;
}

/** The organisation's own two numbers from the server environment (EXOTEL_INCOMING_NUMBER, EXOTEL_OUTGOING_NUMBER), or null. */
export function environmentNumbers() {
  const clean = v => String(v || '').replace(/[\s().-]/g, '');
  const incomingNumber = clean(process.env.EXOTEL_INCOMING_NUMBER), outgoingNumber = clean(process.env.EXOTEL_OUTGOING_NUMBER);
  if (!incomingNumber && !outgoingNumber) return null;
  const valid = n => /^\+\d{8,15}$/.test(n);
  if (!valid(incomingNumber) || !valid(outgoingNumber) || incomingNumber === outgoingNumber) {
    logger.warn('EXOTEL_INCOMING_NUMBER and EXOTEL_OUTGOING_NUMBER must be two different numbers in +country form. They were ignored.');
    return null;
  }
  return { incomingNumber, outgoingNumber };
}

/**
 * Creates the central row on a new database. The numbers come from the environment when set, else the demo pair given here.
 * A row still holding the demo pair is moved to the environment numbers; numbers saved in the app are never overwritten.
 */
export async function ensureTelephonyConfig(demo) {
  const env = environmentNumbers(), first = env || demo;
  (await ignoreDuplicate(getDb().prepare(`INSERT INTO telephony_config (id, provider, incoming_number, outgoing_number) VALUES ('central', 'simulator', ?, ?)`)
    .run(first.incomingNumber, first.outgoingNumber)));
  if (env) {
    (await getDb().prepare(`UPDATE telephony_config SET incoming_number = ?, outgoing_number = ?, updated_at = ?
      WHERE id = 'central' AND incoming_number = ? AND outgoing_number = ?`)
      .run(env.incomingNumber, env.outgoingNumber, nowIso(), demo.incomingNumber, demo.outgoingNumber));
  }
}

export async function recordProviderError(message) {
  (await getDb().prepare("UPDATE telephony_config SET last_provider_error = ?, last_provider_error_at = ? WHERE id = 'central'").run(String(message).slice(0, 300), nowIso()));
}
export async function recordWebhookReceived() {
  (await getDb().prepare("UPDATE telephony_config SET last_webhook_at = ? WHERE id = 'central'").run(nowIso()));
}

export async function updateTelephonyConfig(userId, { provider, incomingNumber, outgoingNumber, credentials, ringTimeoutSec }) {
  const current = (await row());
  if (!current) throw httpError(500, 'Central telephony is not initialised');
  const nextProvider = provider ?? current.provider;
  if (provider && !IMPLEMENTED_PROVIDERS.includes(provider)) {
    throw httpError(400, `${PROVIDER_LABEL[provider] || provider} is not implemented in this build. Choose the simulator or Exotel.`, 'PROVIDER_NOT_IMPLEMENTED');
  }
  const nextIn = incomingNumber ?? current.incoming_number;
  const nextOut = outgoingNumber ?? current.outgoing_number;
  if (nextIn === nextOut) throw httpError(400, 'The incoming and outgoing numbers must be two different numbers');

  const fields = PROVIDER_FIELDS[nextProvider] || [];
  if (credentials) {
    const unknown = Object.keys(credentials).filter(k => !fields.includes(k));
    if (unknown.length) throw httpError(400, `Unsupported credential field(s) for ${nextProvider}: ${unknown.join(', ')}`);
  }
  // Keep stored values when the client sends back the masked value or leaves a field blank.
  const stored = storedCreds(current);
  // Keep every stored value (other providers' keys too) so switching back to the simulator does not erase them.
  const nextCreds = { ...stored };
  for (const f of fields) {
    const v = credentials?.[f];
    const supplied = typeof v === 'string' && v.trim() && !v.startsWith(MASK) ? v.trim() : null;
    if (supplied && SECRET_FIELDS.has(f)) {
      if (!encryptionAvailable()) throw httpError(400, 'Set TELEPHONY_ENCRYPTION_KEY on the server before saving provider secrets, or provide them as EXOTEL_* environment variables.', 'ENCRYPTION_KEY_MISSING');
      nextCreds[f] = seal(supplied);
    } else if (supplied) nextCreds[f] = supplied;
    else nextCreds[f] = provider && provider !== current.provider && !stored[f] ? '' : stored[f] || '';
  }
  if (nextProvider === 'exotel') {
    if (nextCreds.subdomain && !EXOTEL_SUBDOMAINS.includes(nextCreds.subdomain)) throw httpError(400, `Exotel region must be one of: ${EXOTEL_SUBDOMAINS.join(', ')}`);
  }

  (await getDb().prepare(`UPDATE telephony_config SET provider = ?, incoming_number = ?, outgoing_number = ?, credentials_json = ?,
    ring_timeout_sec = ?, updated_by = ?, updated_at = ? WHERE id = 'central'`)
    .run(nextProvider, nextIn, nextOut, JSON.stringify(nextCreds), ringTimeoutSec ?? current.ring_timeout_sec, userId, nowIso()));

  if (nextProvider === 'exotel' && !(await exotelCredentials()).complete) {
    // Roll back the switch: a live provider without an account would fail every call.
    (await getDb().prepare("UPDATE telephony_config SET provider = ? WHERE id = 'central'").run(current.provider));
    throw httpError(400, 'Enter the Exotel Account SID, API key and API token (or set EXOTEL_* on the server) before switching to Exotel.', 'PROVIDER_NOT_CONFIGURED');
  }
  return getTelephonyConfig();
}
