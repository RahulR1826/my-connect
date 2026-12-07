// Demo recordings with AI reviews already done, so a fresh deploy shows call review without anyone
// making a call and without an AI key. The audio is synthetic (backend/scripts/make-demo-calls.ps1)
// and the reviews were produced by the real pipeline (backend/scripts/review-demo-calls.js).
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb, newId, tx } from './index.js';
import { recordingsDir } from '../repositories/callRepository.js';
import { DEMO_DOMAIN, demoModeEnabled } from './seed.js';
import { logger } from '../utils/logger.js';

const SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../seed/demo-calls');
const PREFIX = 'demo-';

export function seedDemoRecordings() {
  if (!demoModeEnabled() || process.env.DEMO_RECORDINGS === 'false') return 0;
  const reviewsFile = path.join(SOURCE, 'reviews.json');
  if (!existsSync(reviewsFile)) return 0;
  const db = getDb();
  const dir = recordingsDir();
  mkdirSync(dir, { recursive: true });

  // Already seeded: only put back audio files a host may have wiped.
  const existing = db.prepare(`SELECT storage_key FROM call_recordings WHERE storage_key LIKE '${PREFIX}%'`).all();
  if (existing.length) {
    for (const r of existing) {
      const target = path.join(dir, r.storage_key);
      const source = path.join(SOURCE, r.storage_key.replace(/^demo-(.+)-[0-9a-f-]{36}\.wav$/, '$1.wav'));
      if (!existsSync(target) && existsSync(source)) copyFileSync(source, target);
    }
    return 0;
  }

  const reviews = JSON.parse(readFileSync(reviewsFile, 'utf8'));
  let added = 0;
  tx(() => {
    for (const r of reviews) {
      const user = db.prepare('SELECT id FROM users WHERE email = ?').get(`${r.employee}@${DEMO_DOMAIN}`);
      if (!user) continue;
      // The employee's latest answered call with the same outcome and direction; else any answered call.
      const free = `c.employee_id = ? AND c.status = 'completed' AND c.answered_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM call_recordings x WHERE x.call_id = c.id)`;
      const call = db.prepare(`SELECT c.* FROM calls c WHERE ${free} AND c.disposition = ? AND c.direction = ? ORDER BY c.started_at DESC LIMIT 1`).get(user.id, r.disposition, r.direction)
        || db.prepare(`SELECT c.* FROM calls c WHERE ${free} AND c.disposition = ? ORDER BY c.started_at DESC LIMIT 1`).get(user.id, r.disposition)
        || db.prepare(`SELECT c.* FROM calls c WHERE ${free} ORDER BY c.started_at DESC LIMIT 1`).get(user.id);
      if (!call) continue;

      const key = `${PREFIX}${r.file.replace(/\.wav$/, '')}-${call.id}.wav`;
      const source = path.join(SOURCE, r.file);
      if (!existsSync(source)) continue;
      copyFileSync(source, path.join(dir, key));
      const size = readFileSync(source).length;
      // Talk time follows the audio, so the call log, reports and player agree.
      const endedAt = new Date(new Date(call.answered_at).getTime() + r.durationSec * 1000).toISOString();
      db.prepare('UPDATE calls SET duration_sec = ?, ended_at = ?, ai_summary = ?, ai_sentiment = ? WHERE id = ?')
        .run(r.durationSec, endedAt, r.summary, r.sentiment, call.id);
      db.prepare(`INSERT INTO call_recordings (id, call_id, branch_id, employee_id, storage_key, mime_type, size_bytes, duration_sec, transcript, qa_score, qa_flags, qa_summary, qa_status, created_at)
        VALUES (?, ?, ?, ?, ?, 'audio/wav', ?, ?, ?, ?, ?, ?, 'done', ?)`)
        .run(newId(), call.id, call.branch_id, user.id, key, size, r.durationSec, r.transcript, r.score, JSON.stringify(r.checks), r.coaching || null, endedAt);
      added++;
    }
  });
  if (added) logger.info(`Demo recordings: ${added} calls with AI reviews`);
  return added;
}
