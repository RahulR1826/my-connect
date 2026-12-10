// ARIA campaign store: campaigns, ARIA call logs, conversation sessions and small JSON records
// (contacts, callbacks, campaign profiles, knowledge gaps, feedback, overflow settings).
//
// It lives in the same MySQL 8 database as the ERP (tables app_records, sessions, campaigns, call_logs in
// db/schema.mysql.sql). It used to have its own Firestore / SQLite / in-memory modes; one database is simpler to
// back up, secure and scale, and the ERP and ARIA can now be queried together.
import { getDb } from '../db/index.js';

const camel = k => k.replace(/([A-Z])/g, '_$1').toLowerCase();
const sanitizeDoc = obj => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, v === undefined ? null : v]));
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2);
const parse = text => { try { return JSON.parse(text); } catch { return null; } };

/** Kept for the health endpoint. */
export function getDatabaseStatus() {
  return 'mysql';
}

/** Kept for app start-up; the tables are created by the MySQL migrations. */
export async function initDatabase() {}

// ─── JSON records ─────────────────────────────────────────────────────────────
export async function putRecord(kind, id, data) {
  await getDb().prepare('INSERT INTO app_records (kind, id, data) VALUES (?, ?, ?) AS new ON DUPLICATE KEY UPDATE data = new.data')
    .run(kind, id, JSON.stringify(data));
}

export async function listRecords(kind) {
  return (await getDb().prepare('SELECT data FROM app_records WHERE kind = ?').all(kind)).map(r => JSON.parse(r.data));
}

// ─── Sessions ─────────────────────────────────────────────────────────────────
export async function saveSession(sessionId, data) {
  await getDb().prepare('INSERT INTO sessions (id, data, updated_at) VALUES (?, ?, UNIX_TIMESTAMP()) AS new ON DUPLICATE KEY UPDATE data = new.data, updated_at = new.updated_at')
    .run(sessionId, JSON.stringify(data));
}

export async function getSession(sessionId) {
  const row = await getDb().prepare('SELECT data FROM sessions WHERE id = ?').get(sessionId);
  return row ? parse(row.data) : null;
}

export async function listSessions() {
  return (await getDb().prepare('SELECT id, data FROM sessions').all()).map(r => [r.id, JSON.parse(r.data)]);
}

// ─── Campaigns ────────────────────────────────────────────────────────────────
const campaignRow = r => (r ? { ...r, dnd: Boolean(r.dnd), adaptiveScript: Boolean(r.adaptive_script) } : null);

export async function saveCampaign(data) {
  const id = data.id || newId();
  const c = sanitizeDoc({ ...data, id });
  await getDb().prepare(`INSERT INTO campaigns
      (id, name, type, objective, voice, speaking_speed, tone, start_date, timezone, daily_limit, dnd, adaptive_script, status, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%d %H:%i:%s'))
    AS new ON DUPLICATE KEY UPDATE name = new.name, type = new.type, objective = new.objective, voice = new.voice,
      speaking_speed = new.speaking_speed, tone = new.tone, start_date = new.start_date, timezone = new.timezone,
      daily_limit = new.daily_limit, dnd = new.dnd, adaptive_script = new.adaptive_script, status = new.status, updated_at = new.updated_at`).run(
    id, c.name || 'Untitled', c.type || 'Cold Outreach', c.objective || '', c.voice || 'alex', c.speakingSpeed || 1.0,
    c.tone || 'Consultative', c.startDate || null, c.timezone || 'IST (UTC+5:30)', c.dailyLimit || 500,
    c.dnd ? 1 : 0, c.adaptiveScript ? 1 : 0, c.status || 'draft',
  );
  return id;
}

export async function getCampaigns() {
  return (await getDb().prepare('SELECT * FROM campaigns ORDER BY created_at DESC').all()).map(campaignRow);
}

export async function getCampaign(id) {
  return campaignRow(await getDb().prepare('SELECT * FROM campaigns WHERE id = ?').get(id));
}

const CAMPAIGN_FIELDS = new Set(['name', 'type', 'objective', 'voice', 'speakingSpeed', 'tone', 'startDate', 'timezone', 'dailyLimit', 'dnd', 'adaptiveScript', 'status']);

export async function updateCampaign(id, updates) {
  const entries = Object.entries(sanitizeDoc(updates))
    .filter(([key]) => CAMPAIGN_FIELDS.has(key))
    .map(([k, v]) => [camel(k), typeof v === 'boolean' ? Number(v) : v]);
  if (!entries.length) return;
  // Column names come only from the allow-list above, never from the request.
  await getDb().prepare(`UPDATE campaigns SET ${entries.map(([c]) => `${c} = ?`).join(', ')}, updated_at = DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%d %H:%i:%s') WHERE id = ?`)
    .run(...entries.map(([, v]) => v), id);
}

// ─── Call logs ────────────────────────────────────────────────────────────────
export async function saveCallLog(data) {
  const id = data.id || newId();
  const log = sanitizeDoc({ ...data, id });
  await getDb().prepare(`INSERT INTO call_logs
      (id, session_id, campaign_id, customer_name, customer_phone, customer_company, customer_role,
       intent, sentiment, conversation_stage, duration, summary, transcript, callback_requested,
       should_end_call, status, start_time, end_time)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    AS new ON DUPLICATE KEY UPDATE session_id = new.session_id, campaign_id = new.campaign_id, customer_name = new.customer_name,
      customer_phone = new.customer_phone, customer_company = new.customer_company, customer_role = new.customer_role,
      intent = new.intent, sentiment = new.sentiment, conversation_stage = new.conversation_stage, duration = new.duration,
      summary = new.summary, transcript = new.transcript, callback_requested = new.callback_requested,
      should_end_call = new.should_end_call, status = new.status, start_time = new.start_time, end_time = new.end_time`).run(
    id, log.sessionId || id, log.campaignId || null,
    log.customerName || null, log.customerPhone || null, log.customerCompany || null, log.customerRole || null,
    log.intent || 'Unknown', log.sentiment || 'Neutral', log.conversationStage || 'GREETING', log.duration || 0,
    log.summary || null, log.transcript ? JSON.stringify(log.transcript) : null,
    log.callbackRequested ? 1 : 0, log.shouldEndCall ? 1 : 0,
    log.status || 'active', log.startTime || new Date().toISOString(), log.endTime || null,
  );
  return id;
}

const CALL_LOG_COLUMNS = new Set(['campaign_id', 'customer_name', 'customer_phone', 'customer_company', 'customer_role',
  'intent', 'sentiment', 'conversation_stage', 'duration', 'summary', 'transcript', 'callback_requested',
  'should_end_call', 'status', 'start_time', 'end_time']);

export async function updateCallLog(id, updates) {
  const entries = Object.entries(sanitizeDoc(updates))
    .map(([k, v]) => [camel(k), v])
    .filter(([col]) => CALL_LOG_COLUMNS.has(col))
    .map(([col, v]) => [col, typeof v === 'boolean' ? (v ? 1 : 0) : (v !== null && typeof v === 'object' ? JSON.stringify(v) : v)]);
  if (!entries.length) return;
  await getDb().prepare(`UPDATE call_logs SET ${entries.map(([c]) => `${c} = ?`).join(', ')} WHERE id = ?`)
    .run(...entries.map(([, v]) => v ?? null), id);
}

export async function getCallLogs(filters = {}) {
  const wheres = []; const params = [];
  if (filters.sessionId) { wheres.push('session_id = ?'); params.push(filters.sessionId); }
  if (filters.status) { wheres.push('status = ?'); params.push(filters.status); }
  const limit = Math.min(Math.max(1, Math.trunc(Number(filters.limit)) || 100), 10000);
  const sql = `SELECT * FROM call_logs${wheres.length ? ' WHERE ' + wheres.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ${limit}`;
  return (await getDb().prepare(sql).all(...params)).map(r => ({
    ...r, callbackRequested: Boolean(r.callback_requested),
    shouldEndCall: Boolean(r.should_end_call),
    sessionId: r.session_id, campaignId: r.campaign_id,
    customerName: r.customer_name, customerPhone: r.customer_phone,
    customerCompany: r.customer_company, customerRole: r.customer_role,
    conversationStage: r.conversation_stage, startTime: r.start_time, endTime: r.end_time,
    transcript: r.transcript ? parse(r.transcript) || [] : [],
  }));
}

export async function getAnalytics() {
  const logs = await getCallLogs({ limit: 10000 });
  const completed = logs.filter(l => l.status === 'completed');
  const total = completed.length;

  const intentCounts = {};
  const sentimentCounts = { Positive: 0, Neutral: 0, Negative: 0 };
  let totalDuration = 0;

  for (const l of completed) {
    intentCounts[l.intent] = (intentCounts[l.intent] || 0) + 1;
    if (l.sentiment) sentimentCounts[l.sentiment] = (sentimentCounts[l.sentiment] || 0) + 1;
    totalDuration += l.duration || 0;
  }

  const interested = intentCounts['Interested'] || 0;
  const conversionRate = total > 0 ? parseFloat(((interested / total) * 100).toFixed(1)) : 0;
  const avgDuration = total > 0 ? Math.round(totalDuration / total) : 0;

  return {
    totalCalls: logs.length,
    dbMode: getDatabaseStatus(),
    completedCalls: total,
    failedCalls: logs.filter(l => ['failed', 'busy', 'no-answer', 'canceled', 'interrupted'].includes(l.status)).length,
    activeCalls: logs.filter(l => l.status === 'active').length,
    interested,
    notInterested: intentCounts['Not Interested'] || 0,
    callbackRequested: intentCounts['Callback Requested'] || 0,
    meetingRequested: intentCounts['Meeting Requested'] || 0,
    needsMoreInfo: intentCounts['Needs More Information'] || 0,
    conversionRate,
    avgDuration,
    sentimentDistribution: sentimentCounts,
    recentCalls: logs.filter(l => l.status !== 'active').slice(0, 10).map(l => ({
      id: l.id,
      sessionId: l.sessionId,
      customerName: l.customerName,
      customerCompany: l.customerCompany,
      intent: l.intent,
      status: l.status,
      sentiment: l.sentiment,
      duration: l.duration,
      endTime: l.endTime,
    })),
  };
}
