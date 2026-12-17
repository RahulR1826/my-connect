// Demo recordings with AI reviews already done, so a fresh deploy shows call review without anyone
// making a call and without an AI key. The audio is synthetic (backend/scripts/make-demo-calls.ps1)
// and the reviews were produced by the real pipeline (backend/scripts/review-demo-calls.js).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb, newId, tx } from './index.js';
import { putRecording, recordingSize } from '../storage/recordings.js';
import { DEMO_DOMAIN, sampleDataEnabled } from './seed.js';
import { logger } from '../utils/logger.js';

const SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../seed/demo-calls');
const PREFIX = 'demo-';

export async function seedDemoRecordings() {
  if (!sampleDataEnabled() || process.env.DEMO_RECORDINGS === 'false') return 0;
  const reviewsFile = path.join(SOURCE, 'reviews.json');
  if (!existsSync(reviewsFile)) return 0;
  const db = getDb();

  // Already seeded: only put back audio files a host may have wiped.
  const existing = (await db.prepare(`SELECT storage_key FROM call_recordings WHERE storage_key LIKE '${PREFIX}%'`).all());
  if (existing.length) {
    for (const r of existing) {
      const source = path.join(SOURCE, r.storage_key.replace(/^demo-(.+)-[0-9a-f-]{36}\.wav$/, '$1.wav'));
      if ((await recordingSize(r.storage_key)) === null && existsSync(source)) await putRecording(r.storage_key, readFileSync(source), 'audio/wav');
    }
    return 0;
  }

  const reviews = JSON.parse(readFileSync(reviewsFile, 'utf8'));
  let added = 0;
  (await tx(async () => {
    for (const r of reviews) {
      const user = (await db.prepare('SELECT id FROM users WHERE email = ?').get(`${r.employee}@${DEMO_DOMAIN}`));
      if (!user) continue;
      // The employee's latest answered call with the same outcome and direction; else any answered call.
      const free = `c.employee_id = ? AND c.status = 'completed' AND c.answered_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM call_recordings x WHERE x.call_id = c.id)`;
      const call = (await db.prepare(`SELECT c.* FROM calls c WHERE ${free} AND c.disposition = ? AND c.direction = ? ORDER BY c.started_at DESC LIMIT 1`).get(user.id, r.disposition, r.direction))
        || (await db.prepare(`SELECT c.* FROM calls c WHERE ${free} AND c.disposition = ? ORDER BY c.started_at DESC LIMIT 1`).get(user.id, r.disposition))
        || (await db.prepare(`SELECT c.* FROM calls c WHERE ${free} ORDER BY c.started_at DESC LIMIT 1`).get(user.id));
      if (!call) continue;

      const key = `${PREFIX}${r.file.replace(/\.wav$/, '')}-${call.id}.wav`;
      const source = path.join(SOURCE, r.file);
      if (!existsSync(source)) continue;
      const audio = readFileSync(source);
      await putRecording(key, audio, 'audio/wav');
      const size = audio.length;
      // Talk time follows the audio, so the call log, reports and player agree.
      const endedAt = new Date(new Date(call.answered_at).getTime() + r.durationSec * 1000).toISOString();
      (await db.prepare('UPDATE calls SET duration_sec = ?, ended_at = ?, ai_summary = ?, ai_sentiment = ? WHERE id = ?')
        .run(r.durationSec, endedAt, r.summary, r.sentiment, call.id));
      (await db.prepare(`INSERT INTO call_recordings (id, call_id, branch_id, employee_id, storage_key, mime_type, size_bytes, duration_sec, transcript, qa_score, qa_flags, qa_summary, qa_status, created_at)
        VALUES (?, ?, ?, ?, ?, 'audio/wav', ?, ?, ?, ?, ?, ?, 'done', ?)`)
        .run(newId(), call.id, call.branch_id, user.id, key, size, r.durationSec, r.transcript, r.score, JSON.stringify(r.checks), r.coaching || null, endedAt));
      added++;
    }
  }));
  if (added) logger.info(`Demo recordings: ${added} calls with AI reviews`);
  return added;
}
