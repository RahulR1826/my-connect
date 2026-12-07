// AI call intelligence: after an answered call's recording is saved, transcribe it, then have the
// language model write a CRM summary and score the call against a fixed QA rubric.
//
// The model only judges each check; the score is computed here from fixed weights, so it is
// consistent and cannot be talked up by the transcript. The transcript is recording content and
// stays administrator-only (Rules 6–7); the summary and QA feedback are CRM data.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import axios from 'axios';
import FormData from 'form-data';
import { config } from '../config/env.js';
import { getDb } from '../db/index.js';
import { generateConversationalResponse } from '../services/llmService.js';
import { recordingsDir } from '../repositories/callRepository.js';
import { logger } from '../utils/logger.js';

/** The rubric. Weights add up to 100; checks the model marks "not applicable" are left out and the rest rescaled. */
export const QA_CHECKS = [
  { key: 'greeting', label: 'Greeted and introduced themselves and the company', weight: 10 },
  { key: 'need', label: 'Understood what the customer needs', weight: 20 },
  { key: 'explanation', label: 'Explained clearly and accurately', weight: 20 },
  { key: 'objections', label: 'Handled questions and objections', weight: 15 },
  { key: 'next_step', label: 'Agreed a clear next step', weight: 20 },
  { key: 'close', label: 'Closed the call politely', weight: 5 },
  { key: 'compliance', label: 'No false promises, pressure or ignored opt-outs', weight: 10 },
];
const SENTIMENTS = ['positive', 'neutral', 'negative'];
const MIN_WORDS = 6; // Whisper invents "Thank you." on silence; fewer words than this is not a conversation.
const MAX_TRANSCRIPT = 14000;

// ── Providers (replaceable in tests) ─────────────────────────────────────────
const providers = {
  async transcribe(buffer, mime) {
    const ext = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'mp4', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' }[mime] || 'webm';
    if (config.llm.configured && config.llm.provider === 'groq') {
      const form = new FormData();
      form.append('file', buffer, { filename: `call.${ext}`, contentType: mime });
      form.append('model', process.env.STT_MODEL || 'whisper-large-v3-turbo');
      form.append('response_format', 'json');
      form.append('temperature', '0');
      const res = await axios.post(`${config.llm.baseUrl}/audio/transcriptions`, form, {
        headers: { Authorization: `Bearer ${config.llm.apiKey}`, ...form.getHeaders() }, timeout: 120000, maxBodyLength: Infinity,
      });
      return String(res.data?.text || '').trim();
    }
    if (config.elevenlabs.sttConfigured) {
      const { transcribeAudio } = await import('../services/sttService.js');
      return transcribeAudio(buffer, mime);
    }
    throw Object.assign(new Error('Speech-to-text is not configured'), { code: 'NOT_CONFIGURED' });
  },
  async complete(messages) {
    if (!config.llm.configured) throw Object.assign(new Error('The language model is not configured'), { code: 'NOT_CONFIGURED' });
    return generateConversationalResponse(messages, {
      responseFormat: 'json_object', temperature: 0.2, maxTokens: 1200, timeoutMs: 45000,
      validateResponse: t => { try { return typeof JSON.parse(t) === 'object'; } catch { return false; } },
    });
  },
};
export function _setProviders(p) { Object.assign(providers, p); }

/** Speech to text with the configured provider. */
export const transcribe = (buffer, mime) => providers.transcribe(buffer, mime);
/** Summary and QA for a transcript. `call` carries employee_name, lead_name, lead_company, branch_name, direction, disposition, disposition_notes. */
export async function reviewTranscript(call, transcript) {
  return parseAnalysis(await providers.complete(prompt(call, transcript.slice(0, MAX_TRANSCRIPT))));
}

// ── Queue: one analysis at a time, in the order recordings arrive ────────────
let chain = Promise.resolve();
const queued = new Set();
let onAnalysed = () => {};
export function onCallAnalysed(fn) { onAnalysed = fn; }

export function queueAnalysis(callId) {
  if (queued.has(callId)) return chain;
  queued.add(callId);
  chain = chain.then(() => analyseCall(callId)).catch(err => logger.error(`Call analysis crashed: ${err.message}`)).finally(() => queued.delete(callId));
  return chain;
}
/** Wait for everything queued so far (tests, shutdown). */
export const analysisIdle = () => chain;

/** At boot: pick up recordings that were waiting or half-done when the server stopped. */
export function resumePendingAnalysis() {
  const rows = getDb().prepare(`SELECT call_id FROM call_recordings WHERE qa_status IN ('pending','processing') ORDER BY created_at`).all();
  for (const r of rows) queueAnalysis(r.call_id);
  return rows.length;
}

const setStatus = (callId, fields) => {
  const keys = Object.keys(fields);
  getDb().prepare(`UPDATE call_recordings SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE call_id = ?`).run(...keys.map(k => fields[k]), callId);
};

export async function analyseCall(callId) {
  const db = getDb();
  const row = db.prepare(`SELECT r.storage_key, r.mime_type, c.direction, c.duration_sec, c.disposition, c.disposition_notes,
      l.name AS lead_name, l.company AS lead_company, u.name AS employee_name, b.name AS branch_name
    FROM call_recordings r JOIN calls c ON c.id = r.call_id LEFT JOIN leads l ON l.id = c.lead_id
    LEFT JOIN users u ON u.id = c.employee_id LEFT JOIN branches b ON b.id = c.branch_id WHERE r.call_id = ?`).get(callId);
  if (!row) return null;
  setStatus(callId, { qa_status: 'processing' });

  try {
    let transcript = db.prepare('SELECT transcript FROM call_recordings WHERE call_id = ?').get(callId).transcript;
    if (!transcript) {
      const buffer = readFileSync(path.join(recordingsDir(), path.basename(row.storage_key)));
      transcript = await providers.transcribe(buffer, row.mime_type);
      setStatus(callId, { transcript: transcript || '' });
    }
    if ((transcript.match(/[\p{L}\p{N}]+/gu) || []).length < MIN_WORDS) {
      setStatus(callId, { qa_status: 'skipped', qa_summary: 'No conversation could be heard in the recording, so it was not scored.', qa_score: null, qa_flags: null });
      return finish(callId);
    }

    const result = await reviewTranscript(row, transcript);
    db.prepare('UPDATE calls SET ai_summary = ?, ai_sentiment = ? WHERE id = ?').run(result.summary, result.sentiment, callId);
    setStatus(callId, { qa_status: 'done', qa_score: result.score, qa_flags: JSON.stringify(result.checks), qa_summary: result.coaching });
    logger.info(`Call ${callId} analysed: QA ${result.score}`);
  } catch (err) {
    const skipped = err.code === 'NOT_CONFIGURED';
    setStatus(callId, { qa_status: skipped ? 'skipped' : 'failed', qa_summary: skipped ? 'AI analysis is switched off on this server.' : 'The analysis could not be completed. An administrator can run it again.' });
    if (!skipped) logger.warn(`Call ${callId} analysis failed: ${err.message}`);
  }
  return finish(callId);
}

function finish(callId) {
  const out = insightsRow(callId);
  try { onAnalysed(callId); } catch { /* realtime is best-effort */ }
  return out;
}

function prompt(row, transcript) {
  const who = row.lead_name ? `${row.lead_name}${row.lead_company ? ` of ${row.lead_company}` : ''}` : 'an unknown caller';
  const system = `You review recorded sales and service phone calls for a telecalling team in India.
The transcript is one stream with both voices mixed and no speaker labels; work out who is speaking from context.
The employee is ${row.employee_name || 'the agent'} (branch ${row.branch_name || 'unknown'}); the customer is ${who}. The call was ${row.direction === 'inbound' ? 'made by the customer' : 'made by the employee'}.
${row.disposition ? `The employee recorded the outcome as "${row.disposition}"${row.disposition_notes ? ` with the note: ${row.disposition_notes}` : ''}.` : ''}
Judge only what is in the transcript. Never invent details. Write in plain English.

Return one JSON object with exactly these fields:
- "summary": 2 to 3 sentences for the CRM: what the customer wanted, what was agreed, and any next step with its date or time if one was said.
- "sentiment": the customer's mood by the end, one of "positive", "neutral", "negative".
- "checks": an object with the keys ${QA_CHECKS.map(c => `"${c.key}"`).join(', ')}. Each value is {"result": "pass" | "fail" | "na", "note": "one short sentence of evidence"}. Use "na" only when the check could not apply (for example no objections were raised).
  ${QA_CHECKS.map(c => `${c.key}: ${c.label}`).join('\n  ')}
- "coaching": one or two sentences of specific, kind advice for the employee's next call.`;
  return [{ role: 'system', content: system }, { role: 'user', content: `Transcript:\n"""\n${transcript}\n"""` }];
}

/** Validate the model's JSON and compute the score from the rubric weights. */
export function parseAnalysis(text) {
  let j;
  try { j = JSON.parse(String(text).replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { throw new Error('The model did not return JSON'); }
  const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const summary = clip(j.summary, 700);
  if (!summary) throw new Error('The model returned no summary');
  const sentiment = SENTIMENTS.includes(String(j.sentiment).toLowerCase()) ? String(j.sentiment).toLowerCase() : 'neutral';
  const checks = QA_CHECKS.map(c => {
    const v = j.checks?.[c.key] || {};
    const raw = String(v.result ?? v).toLowerCase();
    const result = ['pass', 'fail', 'na'].includes(raw) ? raw : raw === 'true' ? 'pass' : raw === 'false' ? 'fail' : 'na';
    return { key: c.key, label: c.label, result, note: clip(v.note, 240) };
  });
  const scored = checks.filter(c => c.result !== 'na');
  const possible = scored.reduce((s, c) => s + QA_CHECKS.find(q => q.key === c.key).weight, 0);
  const earned = scored.filter(c => c.result === 'pass').reduce((s, c) => s + QA_CHECKS.find(q => q.key === c.key).weight, 0);
  let score = possible ? Math.round((earned / possible) * 100) : null;
  if (score !== null && checks.find(c => c.key === 'compliance').result === 'fail') score = Math.min(score, 40); // a compliance miss caps the call
  return { summary, sentiment, checks, coaching: clip(j.coaching, 500), score };
}

/** What the API returns for a call's AI panel. The transcript only when `withTranscript` (administrators). */
export function insightsRow(callId, { withTranscript = false } = {}) {
  const r = getDb().prepare(`SELECT c.ai_summary, c.ai_sentiment, r.qa_status, r.qa_score, r.qa_flags, r.qa_summary, r.transcript
    FROM calls c LEFT JOIN call_recordings r ON r.call_id = c.id WHERE c.id = ?`).get(callId);
  if (!r) return null;
  let checks = [];
  try { checks = r.qa_flags ? JSON.parse(r.qa_flags) : []; } catch { /* old rows */ }
  return {
    summary: r.ai_summary || null,
    sentiment: r.ai_sentiment || null,
    qa: r.qa_status ? { status: r.qa_status, score: r.qa_score, checks, coaching: r.qa_summary || null } : null,
    ...(withTranscript ? { transcript: r.transcript ?? null } : {}),
  };
}

/** For a manual re-run: forget the previous result (keeping the transcript) and queue again. */
export function resetAnalysis(callId, { retranscribe = false } = {}) {
  const fields = { qa_status: 'pending', qa_score: null, qa_flags: null, qa_summary: null };
  if (retranscribe) fields.transcript = null;
  setStatus(callId, fields);
  return queueAnalysis(callId);
}

export const aiAvailable = () => config.llm.configured;
