// Phase 8: recording and transcript retention.
//
// When the Super Admin sets "days to keep", older call audio files are deleted from storage and the recording
// row is marked purged (playback then answers 410, and the call shows no recording). Transcripts older than
// their limit are blanked. Scores, summaries and the call itself stay, so reports do not change.
// Always previewable first; runs by hand, or once a day when automatic removal is on. Every run is audited.
import { existsSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { getDb, nowIso } from '../db/index.js';
import { recordingsDir } from '../repositories/callRepository.js';
import { audit } from '../services/auditService.js';
import { logger } from '../utils/logger.js';
import { getPolicy } from './policy.js';

const DAY = 86400000;
const cutoff = (days, now) => (days ? new Date(now - days * DAY).toISOString() : null);

function candidates(db, policy, now) {
  const rc = cutoff(policy.retention.recordingDays, now);
  const tc = cutoff(policy.retention.transcriptDays, now);
  const recordings = rc ? db.prepare(`SELECT id, call_id, storage_key, size_bytes FROM call_recordings
    WHERE source = 'audio' AND purged_at IS NULL AND created_at < ?`).all(rc) : [];
  const transcripts = tc ? db.prepare(`SELECT COUNT(*) n FROM call_recordings WHERE transcript IS NOT NULL AND created_at < ?`).get(tc).n : 0;
  return { rc, tc, recordings, transcripts };
}

/** What a run would remove now, without removing anything. */
export function retentionPreview(now = Date.now()) {
  const policy = getPolicy();
  const { rc, tc, recordings, transcripts } = candidates(getDb(), policy, now);
  return {
    recordingDays: policy.retention.recordingDays, transcriptDays: policy.retention.transcriptDays, autoPurge: policy.retention.autoPurge,
    recordingsBefore: rc, transcriptsBefore: tc,
    recordings: recordings.length, bytes: recordings.reduce((s, r) => s + (r.size_bytes || 0), 0), transcripts,
  };
}

/** Removes what the policy says is past its time. `req` is null for the daily run. */
export function runRetention(req = null, now = Date.now()) {
  const db = getDb();
  const policy = getPolicy();
  const { tc, recordings } = candidates(db, policy, now);
  const dir = recordingsDir();
  let files = 0; let missing = 0; let bytes = 0;
  const at = nowIso();
  const mark = db.prepare('UPDATE call_recordings SET purged_at = ? WHERE id = ? AND purged_at IS NULL');
  for (const r of recordings) {
    const file = path.join(dir, path.basename(r.storage_key));
    try {
      if (existsSync(file)) { bytes += statSync(file).size; unlinkSync(file); files++; } else missing++;
      mark.run(at, r.id);
    } catch (e) { logger.error(`Retention: could not remove recording ${r.id}: ${e.message}`); }
  }
  const transcripts = tc ? db.prepare('UPDATE call_recordings SET transcript = NULL WHERE transcript IS NOT NULL AND created_at < ?').run(tc).changes : 0;
  const result = { recordings: files + missing, filesDeleted: files, filesAlreadyMissing: missing, bytes, transcripts, at };
  audit(req || { user: null }, 'compliance.retention_run', { entity: 'retention', entityId: req ? 'manual' : 'daily', branchId: null, detail: result });
  return result;
}

let timer = null;
/** Daily automatic run, only when the Super Admin turned it on. Checked every hour; runs at most once a day. */
export function startRetentionJob() {
  if (timer) return;
  let lastDay = null;
  timer = setInterval(() => {
    try {
      const p = getPolicy();
      const today = new Date().toISOString().slice(0, 10);
      if (!p.retention.autoPurge || lastDay === today) return;
      lastDay = today;
      const r = runRetention(null);
      if (r.recordings || r.transcripts) logger.info(`Retention: removed ${r.recordings} recordings and ${r.transcripts} transcripts`);
    } catch (e) { logger.error(`Retention job failed: ${e.message}`); }
  }, 3600000);
  timer.unref?.();
}
export function stopRetentionJob() { if (timer) clearInterval(timer); timer = null; }
