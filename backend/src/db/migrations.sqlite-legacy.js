// Versioned schema migrations. schema.sql still creates a fresh database; changes to an existing one go
// here, applied once each, in order, inside a transaction, and recorded in schema_migrations.
// Rollback: every migration below only adds columns, tables or indexes, so older code ignores them.
const hasColumn = (db, table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col);
const addColumn = (db, table, col, ddl) => { if (!hasColumn(db, table, col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`); };

export const MIGRATIONS = [
  {
    id: '2026-12-08-01-provider-telephony',
    up(db) {
      // Carrier calls: provider state, recording lifecycle (independent of call state) and routing attempts.
      addColumn(db, 'calls', 'provider_status', 'TEXT');
      addColumn(db, 'calls', 'recording_status', "TEXT NOT NULL DEFAULT 'none'");
      addColumn(db, 'calls', 'recording_attempts', 'INTEGER NOT NULL DEFAULT 0');
      addColumn(db, 'calls', 'recording_next_at', 'TEXT');
      addColumn(db, 'calls', 'recording_error', 'TEXT');
      addColumn(db, 'calls', 'provider_recording_url', 'TEXT'); // server-side only; never sent to a browser
      addColumn(db, 'calls', 'route_attempts', 'TEXT');
      addColumn(db, 'calls', 'end_reason', 'TEXT');
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_calls_provider_call ON calls(provider, provider_call_id) WHERE provider_call_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_calls_recording_status ON calls(recording_status, recording_next_at);
        CREATE INDEX IF NOT EXISTS idx_calls_provider_open ON calls(provider, status);
        CREATE TABLE IF NOT EXISTS provider_events (
          dedup_key         TEXT PRIMARY KEY,
          provider          TEXT NOT NULL,
          provider_call_id  TEXT,
          call_id           TEXT,
          event_type        TEXT NOT NULL,
          status            TEXT,
          received_at       TEXT NOT NULL,
          outcome           TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_provider_events_call ON provider_events(provider_call_id);`);
      addColumn(db, 'telephony_config', 'last_webhook_at', 'TEXT');
      addColumn(db, 'telephony_config', 'last_provider_error', 'TEXT');
      addColumn(db, 'telephony_config', 'last_provider_error_at', 'TEXT');
    },
  },
  {
    id: '2026-12-08-02-aria-crm',
    up(db) {
      // ARIA (AI) calls live in the same calls ledger as human calls; these hold what only an AI call has.
      addColumn(db, 'calls', 'ai_transcript', 'TEXT');     // JSON [{role, content}] of the ARIA conversation
      addColumn(db, 'calls', 'ai_campaign_id', 'TEXT');    // AI studio campaign that placed the call, if any
      addColumn(db, 'calls', 'ai_intent', 'TEXT');         // ARIA's final intent label
      db.exec(`CREATE INDEX IF NOT EXISTS idx_calls_mode ON calls(mode, started_at)`);
    },
  },
  {
    id: '2026-12-08-03-aria-overflow',
    up(db) {
      // An ARIA overflow call points at the human inbound call nobody answered (same customer, same carrier call).
      addColumn(db, 'calls', 'parent_call_id', 'TEXT');
    },
  },
  {
    id: '2026-12-08-04-copilot-qa',
    up(db) {
      // Phase 6. A review row can come from audio (a recording) or from ARIA's own labelled transcript (no audio).
      addColumn(db, 'call_recordings', 'source', "TEXT NOT NULL DEFAULT 'audio'");
      addColumn(db, 'call_recordings', 'qa_model', 'TEXT');           // scorer version + model id
      addColumn(db, 'call_recordings', 'qa_scored_at', 'TEXT');
      addColumn(db, 'call_recordings', 'qa_ai_score', 'INTEGER');     // the model's score, kept when a supervisor overrides
      addColumn(db, 'call_recordings', 'qa_review_status', "TEXT NOT NULL DEFAULT 'unreviewed'"); // unreviewed | confirmed | overridden
      addColumn(db, 'call_recordings', 'qa_reviewed_by', 'TEXT');
      addColumn(db, 'call_recordings', 'qa_reviewed_at', 'TEXT');
      db.exec(`
        -- Wrap-up copilot: what the AI suggested for a human call, and what the employee did with it.
        CREATE TABLE IF NOT EXISTS call_copilot (
          call_id     TEXT PRIMARY KEY REFERENCES calls(id) ON DELETE CASCADE,
          status      TEXT NOT NULL CHECK (status IN ('pending','ready','failed','unavailable')),
          suggestion  TEXT,
          model       TEXT,
          created_at  TEXT NOT NULL,
          decision    TEXT,
          decided_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
          decided_at  TEXT
        );
        -- Audit history of QA score reviews (confirm or override) by supervisors.
        CREATE TABLE IF NOT EXISTS qa_score_changes (
          id          TEXT PRIMARY KEY,
          call_id     TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
          changed_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
          kind        TEXT NOT NULL CHECK (kind IN ('confirmed','overridden')),
          old_score   INTEGER,
          new_score   INTEGER,
          old_checks  TEXT,
          new_checks  TEXT,
          reason      TEXT,
          created_at  TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_qa_changes_call ON qa_score_changes(call_id, created_at);`);
    },
  },
  {
    id: '2026-12-08-05-lead-intelligence',
    up(db) {
      // Phase 7: every accept / override of a lead priority suggestion, so suggestions can be measured.
      db.exec(`
        CREATE TABLE IF NOT EXISTS lead_priority_decisions (
          id             TEXT PRIMARY KEY,
          lead_id        TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
          branch_id      TEXT NOT NULL REFERENCES branches(id),
          recommended    TEXT NOT NULL,
          previous       TEXT,
          chosen         TEXT NOT NULL,
          decision       TEXT NOT NULL CHECK (decision IN ('accept','override')),
          score          INTEGER,
          reasons        TEXT,
          reason         TEXT,
          rules_version  TEXT,
          decided_by     TEXT REFERENCES users(id) ON DELETE SET NULL,
          created_at     TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_priority_decisions_lead ON lead_priority_decisions(lead_id, created_at);`);
    },
  },
  {
    id: '2026-12-08-06-compliance',
    up(db) {
      // Phase 8: Compliance Centre. One suppression list for every call path, consent records, compliance
      // reviews of ARIA calls, acknowledged alerts, recording retention, and the policy settings.
      db.exec(`
        CREATE TABLE IF NOT EXISTS suppression_list (
          phone          TEXT PRIMARY KEY,
          source         TEXT NOT NULL,
          reason         TEXT,
          lead_id        TEXT REFERENCES leads(id) ON DELETE SET NULL,
          branch_id      TEXT REFERENCES branches(id) ON DELETE SET NULL,
          added_by       TEXT REFERENCES users(id) ON DELETE SET NULL,
          created_at     TEXT NOT NULL,
          removed_at     TEXT,
          removed_by     TEXT REFERENCES users(id) ON DELETE SET NULL,
          removal_reason TEXT
        );
        -- A lead marked Do Not Call (by hand, by a disposition or by ARIA) puts its number on the list.
        -- Reopening the lead later does not take the number off: only a Super Admin can, with a reason.
        CREATE TRIGGER IF NOT EXISTS trg_leads_dnd_insert AFTER INSERT ON leads WHEN NEW.status = 'dnd' AND NEW.phone IS NOT NULL
        BEGIN
          INSERT INTO suppression_list (phone, source, reason, lead_id, branch_id, created_at)
          VALUES (NEW.phone, 'lead_dnd', 'Lead marked Do Not Call', NEW.id, NEW.branch_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
          ON CONFLICT(phone) DO UPDATE SET removed_at = NULL, removed_by = NULL, removal_reason = NULL,
            source = excluded.source, reason = excluded.reason, lead_id = excluded.lead_id, branch_id = excluded.branch_id
          WHERE suppression_list.removed_at IS NOT NULL;
        END;
        CREATE TRIGGER IF NOT EXISTS trg_leads_dnd_update AFTER UPDATE OF status, phone ON leads WHEN NEW.status = 'dnd' AND NEW.phone IS NOT NULL
        BEGIN
          INSERT INTO suppression_list (phone, source, reason, lead_id, branch_id, created_at)
          VALUES (NEW.phone, 'lead_dnd', 'Lead marked Do Not Call', NEW.id, NEW.branch_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
          ON CONFLICT(phone) DO UPDATE SET removed_at = NULL, removed_by = NULL, removal_reason = NULL,
            source = excluded.source, reason = excluded.reason, lead_id = excluded.lead_id, branch_id = excluded.branch_id
          WHERE suppression_list.removed_at IS NOT NULL;
        END;
        INSERT OR IGNORE INTO suppression_list (phone, source, reason, lead_id, branch_id, created_at)
          SELECT phone, 'lead_dnd', 'Lead marked Do Not Call', id, branch_id, COALESCE(updated_at, created_at) FROM leads WHERE status = 'dnd' AND phone IS NOT NULL;

        CREATE TABLE IF NOT EXISTS consents (
          id            TEXT PRIMARY KEY,
          phone         TEXT NOT NULL,
          lead_id       TEXT REFERENCES leads(id) ON DELETE SET NULL,
          branch_id     TEXT REFERENCES branches(id) ON DELETE SET NULL,
          purpose       TEXT NOT NULL CHECK (purpose IN ('calls','recording','marketing')),
          status        TEXT NOT NULL CHECK (status IN ('granted','withdrawn')),
          source        TEXT NOT NULL,
          evidence      TEXT,
          captured_at   TEXT NOT NULL,
          recorded_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
          created_at    TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_consents_phone ON consents(phone, purpose, captured_at);

        CREATE TABLE IF NOT EXISTS compliance_reviews (
          call_id      TEXT PRIMARY KEY REFERENCES calls(id) ON DELETE CASCADE,
          outcome      TEXT NOT NULL CHECK (outcome IN ('ok','action_needed')),
          note         TEXT,
          reviewed_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
          reviewed_at  TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS compliance_alert_acks (
          alert_key  TEXT PRIMARY KEY,
          note       TEXT,
          acked_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
          acked_at   TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS compliance_settings (
          id          TEXT PRIMARY KEY,
          data        TEXT NOT NULL,
          updated_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
          updated_at  TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_audit_action_time ON audit_events(action, created_at);`);
      addColumn(db, 'call_recordings', 'purged_at', 'TEXT');
      // ARIA's own Do Not Call records (kept in app_records by the AI engine) join the central list.
      const hasRecords = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'app_records'").get();
      if (hasRecords) {
        for (const r of db.prepare("SELECT data FROM app_records WHERE kind = 'dnd'").all()) {
          let d; try { d = JSON.parse(r.data); } catch { continue; }
          if (d?.phone) db.prepare(`INSERT OR IGNORE INTO suppression_list (phone, source, reason, created_at) VALUES (?, 'aria', 'Customer asked ARIA not to call again', ?)`).run(d.phone, d.createdAt || new Date().toISOString());
        }
      }
    },
  },
  {
    id: '2026-12-08-07-mobile-push',
    up(db) {
      // Phase 9: phones registered for push notifications, tied to the session that registered them.
      db.exec(`
        CREATE TABLE IF NOT EXISTS push_devices (
          token         TEXT PRIMARY KEY,
          user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          session_hash  TEXT NOT NULL,
          platform      TEXT NOT NULL CHECK (platform IN ('android','ios')),
          app_version   TEXT,
          created_at    TEXT NOT NULL,
          last_seen_at  TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_push_devices_user ON push_devices(user_id);
        CREATE INDEX IF NOT EXISTS idx_push_devices_session ON push_devices(session_hash);`);
      addColumn(db, 'follow_ups', 'reminder_sent_at', 'TEXT');
    },
  },
];

export function runMigrations(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`);
  const done = new Set(db.prepare('SELECT id FROM schema_migrations').all().map(r => r.id));
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    db.transaction(() => {
      m.up(db);
      db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(m.id, new Date().toISOString());
    })();
  }
}
