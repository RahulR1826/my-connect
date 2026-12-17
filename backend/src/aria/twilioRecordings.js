// Recordings of ARIA's Twilio calls. Twilio records the call (Record=true on the outbound call) and posts the
// recording URL to /api/twilio/recording when it is ready. The call row is marked pending; this worker downloads
// the MP3 with the account's credentials, stores it like every other recording, and hands it to the AI review.
import axios from 'axios';
import { config } from '../config/env.js';
import { getDb, newId, nowIso, tx, ignoreDuplicate } from '../db/index.js';
import { putRecording } from '../storage/recordings.js';
import { recordingSaved } from '../telephony/exotel/service.js';
import { logger } from '../utils/logger.js';

const MAX_ATTEMPTS = 6;
// Only Twilio's own API host: the URL comes from a signed webhook, but the download sends our credentials.
const TWILIO_RECORDING = /^https:\/\/api\.twilio\.com\/2010-04-01\/Accounts\/AC[0-9a-f]{32}\/Recordings\/RE[0-9a-f]{32}(?:\.mp3)?$/i;

/** ARIA's Twilio calls are recorded unless ARIA_RECORD_CALLS=false. */
export function ariaRecordsTwilioCalls() {
  return String(process.env.ARIA_RECORD_CALLS || '').toLowerCase() !== 'false';
}

/** A Twilio recording URL we may download, as MP3; null for anything else. */
export function twilioRecordingUrl(url) {
  const u = String(url || '').trim();
  if (!TWILIO_RECORDING.test(u)) return null;
  return u.endsWith('.mp3') ? u : `${u}.mp3`;
}

let download = async url => {
  const res = await axios.get(url, { auth: { username: config.twilio.accountSid, password: config.twilio.authToken }, responseType: 'arraybuffer', timeout: 30000 });
  return Buffer.from(res.data);
};
/** Tests replace the download. */
export function _setTwilioDownload(fn) { download = fn; }

/** Mark the call (if it is already in the ledger) as having a recording to fetch. */
export async function markTwilioRecording(sessionId, url) {
  const mp3 = twilioRecordingUrl(url);
  if (!mp3 || !sessionId) return false;
  (await getDb().prepare(`UPDATE calls SET provider_recording_url = ?, recording_status = 'pending', recording_next_at = ?
    WHERE provider = 'twilio' AND provider_call_id = ? AND recording_status IN ('none','failed')`).run(mp3, nowIso(), `aria:${sessionId}`));
  return true;
}

let sweeping = false;
export async function processTwilioRecordings({ limit = 5 } = {}) {
  if (sweeping) return 0;
  sweeping = true;
  let done = 0;
  try {
    const db = getDb();
    const due = (await db.prepare(`SELECT * FROM calls WHERE provider = 'twilio' AND recording_status = 'pending' AND (recording_next_at IS NULL OR recording_next_at <= ?)
      ORDER BY recording_next_at LIMIT ?`).all(nowIso(), limit));
    for (const c of due) {
      const attempt = c.recording_attempts + 1;
      try {
        const url = twilioRecordingUrl(c.provider_recording_url);
        if (!url) throw new Error('No Twilio recording URL');
        const buffer = await download(url);
        if (!buffer.length) throw new Error('Twilio returned an empty recording');
        const key = `${c.id}.mp3`;
        (await putRecording(key, buffer, 'audio/mpeg'));
        (await tx(async () => {
          (await ignoreDuplicate(db.prepare(`INSERT INTO call_recordings (id, call_id, branch_id, employee_id, storage_key, mime_type, size_bytes, duration_sec, qa_status, created_at)
            VALUES (?, ?, ?, ?, ?, 'audio/mpeg', ?, ?, 'pending', ?)`).run(newId(), c.id, c.branch_id, c.employee_id, key, buffer.length, c.duration_sec, nowIso())));
          // ARIA's transcript-only review already exists: attach the audio to it and keep its QA.
          (await db.prepare(`UPDATE call_recordings SET source = 'audio', storage_key = ?, mime_type = 'audio/mpeg', size_bytes = ? WHERE call_id = ? AND source = 'transcript'`)
            .run(key, buffer.length, c.id));
          (await db.prepare("UPDATE calls SET recording_status = 'available', recording_attempts = ?, recording_error = NULL WHERE id = ?").run(attempt, c.id));
        }));
        done++;
        if ((await db.prepare('SELECT qa_status FROM call_recordings WHERE call_id = ?').get(c.id))?.qa_status === 'pending') recordingSaved(c.id);
      } catch (e) {
        const failed = attempt >= MAX_ATTEMPTS;
        const msg = e.response?.status ? `Twilio answered ${e.response.status}` : String(e.message);
        (await db.prepare('UPDATE calls SET recording_attempts = ?, recording_error = ?, recording_status = ?, recording_next_at = ? WHERE id = ?')
          .run(attempt, msg.slice(0, 200), failed ? 'failed' : 'pending', new Date(Date.now() + attempt * 30000).toISOString(), c.id));
        if (failed) logger.warn(`Twilio recording for call ${c.id} could not be fetched: ${msg}`);
      }
    }
  } finally { sweeping = false; }
  return done;
}
