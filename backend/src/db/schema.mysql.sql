-- MY CONNECT: Enterprise Telecalling ERP & CRM schema for MySQL 8.0 (InnoDB, utf8mb4).
--
-- Business rules are enforced here where the database can express them (unique email and extension,
-- one telephony row, two different central numbers, role/branch consistency) and in the scoped
-- repositories (src/repositories) for everything else.
--
-- Conventions
--   ids            VARCHAR(64)  (UUIDs from the application)
--   timestamps     VARCHAR(32)  ISO-8601 UTC strings, e.g. 2026-12-10T09:30:00.000Z. They sort and compare
--                               correctly as text, which every query relies on.
--   flags          TINYINT      0 / 1
--   enumerations   VARCHAR + CHECK, so a new value is one migration, not a table rebuild.
--   collation      utf8mb4_0900_ai_ci (case-insensitive), so search and e-mail matching ignore case.
-- Applied once by the '2026-12-10-01-mysql-baseline' migration (src/db/migrations.js).

-- ── ERP: organisation ─────────────────────────────────────────────────────────
CREATE TABLE branches (
  id          VARCHAR(64)  NOT NULL PRIMARY KEY,
  name        VARCHAR(255) NOT NULL,
  code        VARCHAR(32)  NOT NULL,
  city        VARCHAR(255),
  address     TEXT,
  status      VARCHAR(16)  NOT NULL DEFAULT 'active',
  created_at  VARCHAR(32)  NOT NULL DEFAULT (CONCAT(LEFT(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z')),
  -- Rule 3: deliberately NO telephony account / number columns on branches.
  UNIQUE KEY uq_branches_code (code),
  CONSTRAINT ck_branches_status CHECK (status IN ('active','inactive'))
);

CREATE TABLE teams (
  id          VARCHAR(64)  NOT NULL PRIMARY KEY,
  branch_id   VARCHAR(64)  NOT NULL,
  name        VARCHAR(255) NOT NULL,
  leader_id   VARCHAR(64),
  created_at  VARCHAR(32)  NOT NULL DEFAULT (CONCAT(LEFT(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z')),
  UNIQUE KEY uq_teams_branch_name (branch_id, name),
  KEY idx_teams_branch (branch_id)
);

-- Rule 4: every user has an individual login (unique email) and a unique extension.
CREATE TABLE users (
  id             VARCHAR(64)  NOT NULL PRIMARY KEY,
  name           VARCHAR(255) NOT NULL,
  email          VARCHAR(255) NOT NULL,
  password_hash  VARCHAR(255) NOT NULL,
  salt           VARCHAR(255) NOT NULL,
  role           VARCHAR(32)  NOT NULL,
  branch_id      VARCHAR(64),
  team_id        VARCHAR(64),
  extension      VARCHAR(16)  NOT NULL,
  phone          VARCHAR(32),
  agent_status   VARCHAR(16)  NOT NULL DEFAULT 'offline',
  is_active      TINYINT      NOT NULL DEFAULT 1,
  last_login_at  VARCHAR(32),
  created_at     VARCHAR(32)  NOT NULL DEFAULT (CONCAT(LEFT(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z')),
  UNIQUE KEY uq_users_email (email),
  UNIQUE KEY uq_users_extension (extension),
  KEY idx_users_branch (branch_id, role),
  KEY idx_users_team (team_id),
  CONSTRAINT ck_users_role CHECK (role IN ('super_admin','branch_admin','team_leader','employee')),
  CONSTRAINT ck_users_agent_status CHECK (agent_status IN ('offline','available','ringing','on_call','wrap_up','break')),
  CONSTRAINT ck_users_active CHECK (is_active IN (0,1)),
  -- Only the Super Admin is organisation-wide; everyone else belongs to exactly one branch.
  CONSTRAINT ck_users_branch CHECK ((role = 'super_admin' AND branch_id IS NULL) OR (role <> 'super_admin' AND branch_id IS NOT NULL))
);

CREATE TABLE auth_sessions (
  token_hash  CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  user_id     VARCHAR(64) NOT NULL,
  expires_at  BIGINT      NOT NULL,
  created_at  VARCHAR(32) NOT NULL DEFAULT (CONCAT(LEFT(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z')),
  KEY idx_sessions_user (user_id)
);

-- Rules 1–3: a single central telephony account with exactly two virtual numbers.
-- The CHECK on id makes a second configuration row impossible.
CREATE TABLE telephony_config (
  id                      VARCHAR(16) NOT NULL PRIMARY KEY,
  provider                VARCHAR(16) NOT NULL DEFAULT 'simulator',
  incoming_number         VARCHAR(32) NOT NULL,
  outgoing_number         VARCHAR(32) NOT NULL,
  credentials_json        TEXT        NOT NULL DEFAULT ('{}'),
  ring_timeout_sec        INT         NOT NULL DEFAULT 25,
  updated_by              VARCHAR(64),
  updated_at              VARCHAR(32) NOT NULL DEFAULT (CONCAT(LEFT(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z')),
  last_webhook_at         VARCHAR(32),
  last_provider_error     TEXT,
  last_provider_error_at  VARCHAR(32),
  CONSTRAINT ck_telephony_single CHECK (id = 'central'),
  CONSTRAINT ck_telephony_provider CHECK (provider IN ('simulator','twilio','exotel','plivo')),
  CONSTRAINT ck_telephony_ring CHECK (ring_timeout_sec BETWEEN 5 AND 120),
  CONSTRAINT ck_telephony_two_numbers CHECK (incoming_number <> outgoing_number)
);

-- ── CRM ───────────────────────────────────────────────────────────────────────
CREATE TABLE leads (
  id                 VARCHAR(64)  NOT NULL PRIMARY KEY,
  branch_id          VARCHAR(64)  NOT NULL,
  team_id            VARCHAR(64),
  assigned_to        VARCHAR(64),
  name               VARCHAR(255) NOT NULL,
  phone              VARCHAR(32)  NOT NULL,
  email              VARCHAR(255),
  company            VARCHAR(255),
  city               VARCHAR(255),
  source             VARCHAR(32)  NOT NULL DEFAULT 'manual',
  status             VARCHAR(32)  NOT NULL DEFAULT 'new',
  priority           VARCHAR(16)  NOT NULL DEFAULT 'warm',
  notes              TEXT,
  deal_value         DOUBLE,
  last_call_at       VARCHAR(32),
  next_follow_up_at  VARCHAR(32),
  created_by         VARCHAR(64),
  created_at         VARCHAR(32)  NOT NULL DEFAULT (CONCAT(LEFT(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z')),
  updated_at         VARCHAR(32)  NOT NULL DEFAULT (CONCAT(LEFT(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z')),
  UNIQUE KEY uq_leads_branch_phone (branch_id, phone),
  KEY idx_leads_branch (branch_id, status),
  KEY idx_leads_assignee (assigned_to, status),
  KEY idx_leads_team (team_id),
  KEY idx_leads_phone (phone),
  CONSTRAINT ck_leads_source CHECK (source IN ('excel_import','csv_import','inbound_call','manual','ai_campaign')),
  CONSTRAINT ck_leads_status CHECK (status IN ('new','contacted','interested','follow_up','converted','lost','dnd')),
  CONSTRAINT ck_leads_priority CHECK (priority IN ('hot','warm','cold'))
);

CREATE TABLE lead_interactions (
  id           VARCHAR(64) NOT NULL PRIMARY KEY,
  lead_id      VARCHAR(64) NOT NULL,
  branch_id    VARCHAR(64) NOT NULL,
  employee_id  VARCHAR(64),
  call_id      VARCHAR(64),
  type         VARCHAR(32) NOT NULL,
  disposition  VARCHAR(64),
  notes        TEXT,
  sentiment    VARCHAR(32),
  created_at   VARCHAR(32) NOT NULL DEFAULT (CONCAT(LEFT(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z')),
  KEY idx_interactions_lead (lead_id, created_at),
  CONSTRAINT ck_interactions_type CHECK (type IN ('outbound_call','inbound_call','ai_call','note','follow_up','transfer','status_change','assignment','import'))
);

CREATE TABLE follow_ups (
  id                VARCHAR(64) NOT NULL PRIMARY KEY,
  lead_id           VARCHAR(64) NOT NULL,
  branch_id         VARCHAR(64) NOT NULL,
  team_id           VARCHAR(64),
  employee_id       VARCHAR(64),
  call_id           VARCHAR(64),
  scheduled_at      VARCHAR(32) NOT NULL,
  purpose           TEXT,
  status            VARCHAR(16) NOT NULL DEFAULT 'pending',
  outcome           TEXT,
  completed_at      VARCHAR(32),
  created_by        VARCHAR(64),
  created_at        VARCHAR(32) NOT NULL DEFAULT (CONCAT(LEFT(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z')),
  reminder_sent_at  VARCHAR(32),
  KEY idx_followups_employee (employee_id, status, scheduled_at),
  KEY idx_followups_branch (branch_id, status, scheduled_at),
  KEY idx_followups_lead (lead_id),
  CONSTRAINT ck_followups_status CHECK (status IN ('pending','completed','missed','canceled'))
);

CREATE TABLE calls (
  id                        VARCHAR(64)  NOT NULL PRIMARY KEY,
  direction                 VARCHAR(16)  NOT NULL,
  mode                      VARCHAR(16)  NOT NULL DEFAULT 'human',
  provider                  VARCHAR(16)  NOT NULL,
  provider_call_id          VARCHAR(128),
  central_number_used       VARCHAR(32)  NOT NULL,
  customer_phone            VARCHAR(32)  NOT NULL,
  lead_id                   VARCHAR(64),
  branch_id                 VARCHAR(64),
  team_id                   VARCHAR(64),
  employee_id               VARCHAR(64),
  extension                 VARCHAR(16),
  dialed_extension          VARCHAR(16),
  status                    VARCHAR(16)  NOT NULL DEFAULT 'initiated',
  -- Rule 8: a human call that ends is 'awaiting_disposition' until the employee submits one.
  disposition_status        VARCHAR(32)  NOT NULL DEFAULT 'not_required',
  disposition               VARCHAR(64),
  disposition_notes         TEXT,
  duration_sec              INT          NOT NULL DEFAULT 0,
  ring_sec                  INT          NOT NULL DEFAULT 0,
  transferred_from_call_id  VARCHAR(64),
  ai_summary                TEXT,
  ai_sentiment              VARCHAR(32),
  ai_suggested_disposition  VARCHAR(64),
  started_at                VARCHAR(32)  NOT NULL DEFAULT (CONCAT(LEFT(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z')),
  answered_at               VARCHAR(32),
  ended_at                  VARCHAR(32),
  provider_status           VARCHAR(64),
  recording_status          VARCHAR(16)  NOT NULL DEFAULT 'none',
  recording_attempts        INT          NOT NULL DEFAULT 0,
  recording_next_at         VARCHAR(32),
  recording_error           TEXT,
  provider_recording_url    TEXT,
  route_attempts            TEXT,
  end_reason                VARCHAR(64),
  ai_transcript             MEDIUMTEXT,
  ai_campaign_id            VARCHAR(64),
  ai_intent                 VARCHAR(128),
  parent_call_id            VARCHAR(64),
  -- One row per provider call. MySQL unique indexes already allow many NULLs, which is what the
  -- SQLite partial index (WHERE provider_call_id IS NOT NULL) expressed.
  UNIQUE KEY idx_calls_provider_call (provider, provider_call_id),
  KEY idx_calls_branch (branch_id, started_at),
  KEY idx_calls_employee (employee_id, started_at),
  KEY idx_calls_lead (lead_id),
  KEY idx_calls_disposition (employee_id, disposition_status),
  KEY idx_calls_recording_status (recording_status, recording_next_at),
  KEY idx_calls_provider_open (provider, status),
  KEY idx_calls_mode (mode, started_at),
  KEY idx_calls_customer (customer_phone, started_at),
  CONSTRAINT ck_calls_direction CHECK (direction IN ('inbound','outbound')),
  CONSTRAINT ck_calls_mode CHECK (mode IN ('human','ai_overflow','ai_campaign')),
  CONSTRAINT ck_calls_provider CHECK (provider IN ('simulator','twilio','exotel','plivo')),
  CONSTRAINT ck_calls_status CHECK (status IN ('initiated','ringing','answered','completed','missed','failed','busy','transferred','canceled')),
  CONSTRAINT ck_calls_disposition_status CHECK (disposition_status IN ('not_required','awaiting_disposition','done'))
);

CREATE TABLE call_recordings (
  id                VARCHAR(64)  NOT NULL PRIMARY KEY,
  call_id           VARCHAR(64)  NOT NULL,
  branch_id         VARCHAR(64),
  employee_id       VARCHAR(64),
  storage_key       VARCHAR(512) NOT NULL,
  mime_type         VARCHAR(64)  NOT NULL,
  size_bytes        BIGINT       NOT NULL DEFAULT 0,
  duration_sec      INT          NOT NULL DEFAULT 0,
  transcript        MEDIUMTEXT,
  qa_score          INT,
  qa_flags          MEDIUMTEXT,
  qa_summary        TEXT,
  qa_status         VARCHAR(16)  NOT NULL DEFAULT 'pending',
  created_at        VARCHAR(32)  NOT NULL DEFAULT (CONCAT(LEFT(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z')),
  source            VARCHAR(16)  NOT NULL DEFAULT 'audio',
  qa_model          VARCHAR(128),
  qa_scored_at      VARCHAR(32),
  qa_ai_score       INT,
  qa_review_status  VARCHAR(16)  NOT NULL DEFAULT 'unreviewed',
  qa_reviewed_by    VARCHAR(64),
  qa_reviewed_at    VARCHAR(32),
  purged_at         VARCHAR(32),
  UNIQUE KEY uq_recordings_call (call_id),
  KEY idx_recordings_branch (branch_id, created_at),
  KEY idx_recordings_qa (qa_status),
  CONSTRAINT ck_recordings_score CHECK (qa_score IS NULL OR qa_score BETWEEN 0 AND 100),
  CONSTRAINT ck_recordings_qa_status CHECK (qa_status IN ('pending','processing','done','failed','skipped'))
);

CREATE TABLE audit_events (
  id          VARCHAR(64)  NOT NULL PRIMARY KEY,
  actor_id    VARCHAR(64),
  actor_role  VARCHAR(32),
  branch_id   VARCHAR(64),
  action      VARCHAR(64)  NOT NULL,
  entity      VARCHAR(64),
  entity_id   VARCHAR(255),
  detail      MEDIUMTEXT,
  ip          VARCHAR(64),
  created_at  VARCHAR(32)  NOT NULL DEFAULT (CONCAT(LEFT(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z')),
  KEY idx_audit_branch (branch_id, created_at),
  KEY idx_audit_action_time (action, created_at),
  KEY idx_audit_time (created_at)
);

CREATE TABLE branch_targets (
  branch_id            VARCHAR(64) NOT NULL PRIMARY KEY,
  monthly_conversions  INT         NOT NULL,
  updated_by           VARCHAR(64),
  updated_at           VARCHAR(32) NOT NULL DEFAULT (CONCAT(LEFT(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 23), 'Z')),
  CONSTRAINT ck_targets_range CHECK (monthly_conversions BETWEEN 1 AND 100000)
);

-- ── Telephony provider events (idempotent webhook processing) ────────────────
CREATE TABLE provider_events (
  dedup_key         VARCHAR(255) NOT NULL PRIMARY KEY,
  provider          VARCHAR(16)  NOT NULL,
  provider_call_id  VARCHAR(128),
  call_id           VARCHAR(64),
  event_type        VARCHAR(64)  NOT NULL,
  status            VARCHAR(64),
  received_at       VARCHAR(32)  NOT NULL,
  outcome           VARCHAR(255),
  KEY idx_provider_events_call (provider_call_id)
);

-- ── AI: wrap-up copilot, QA reviews, lead priority decisions ─────────────────
CREATE TABLE call_copilot (
  call_id     VARCHAR(64) NOT NULL PRIMARY KEY,
  status      VARCHAR(16) NOT NULL,
  suggestion  MEDIUMTEXT,
  model       VARCHAR(128),
  created_at  VARCHAR(32) NOT NULL,
  decision    TEXT,
  decided_by  VARCHAR(64),
  decided_at  VARCHAR(32),
  CONSTRAINT ck_copilot_status CHECK (status IN ('pending','ready','failed','unavailable'))
);

CREATE TABLE qa_score_changes (
  id          VARCHAR(64) NOT NULL PRIMARY KEY,
  call_id     VARCHAR(64) NOT NULL,
  changed_by  VARCHAR(64),
  kind        VARCHAR(16) NOT NULL,
  old_score   INT,
  new_score   INT,
  old_checks  MEDIUMTEXT,
  new_checks  MEDIUMTEXT,
  reason      TEXT,
  created_at  VARCHAR(32) NOT NULL,
  KEY idx_qa_changes_call (call_id, created_at),
  CONSTRAINT ck_qa_changes_kind CHECK (kind IN ('confirmed','overridden'))
);

CREATE TABLE lead_priority_decisions (
  id             VARCHAR(64) NOT NULL PRIMARY KEY,
  lead_id        VARCHAR(64) NOT NULL,
  branch_id      VARCHAR(64) NOT NULL,
  recommended    VARCHAR(16) NOT NULL,
  previous       VARCHAR(16),
  chosen         VARCHAR(16) NOT NULL,
  decision       VARCHAR(16) NOT NULL,
  score          INT,
  reasons        TEXT,
  reason         TEXT,
  rules_version  VARCHAR(64),
  decided_by     VARCHAR(64),
  created_at     VARCHAR(32) NOT NULL,
  KEY idx_priority_decisions_lead (lead_id, created_at),
  CONSTRAINT ck_priority_decision CHECK (decision IN ('accept','override'))
);

-- ── Compliance Centre ─────────────────────────────────────────────────────────
CREATE TABLE suppression_list (
  phone           VARCHAR(32) NOT NULL PRIMARY KEY,
  source          VARCHAR(32) NOT NULL,
  reason          TEXT,
  lead_id         VARCHAR(64),
  branch_id       VARCHAR(64),
  added_by        VARCHAR(64),
  created_at      VARCHAR(32) NOT NULL,
  removed_at      VARCHAR(32),
  removed_by      VARCHAR(64),
  removal_reason  TEXT
);

CREATE TABLE consents (
  id           VARCHAR(64) NOT NULL PRIMARY KEY,
  phone        VARCHAR(32) NOT NULL,
  lead_id      VARCHAR(64),
  branch_id    VARCHAR(64),
  purpose      VARCHAR(16) NOT NULL,
  status       VARCHAR(16) NOT NULL,
  source       VARCHAR(32) NOT NULL,
  evidence     TEXT,
  captured_at  VARCHAR(32) NOT NULL,
  recorded_by  VARCHAR(64),
  created_at   VARCHAR(32) NOT NULL,
  KEY idx_consents_phone (phone, purpose, captured_at),
  CONSTRAINT ck_consents_purpose CHECK (purpose IN ('calls','recording','marketing')),
  CONSTRAINT ck_consents_status CHECK (status IN ('granted','withdrawn'))
);

CREATE TABLE compliance_reviews (
  call_id      VARCHAR(64) NOT NULL PRIMARY KEY,
  outcome      VARCHAR(16) NOT NULL,
  note         TEXT,
  reviewed_by  VARCHAR(64),
  reviewed_at  VARCHAR(32) NOT NULL,
  CONSTRAINT ck_reviews_outcome CHECK (outcome IN ('ok','action_needed'))
);

CREATE TABLE compliance_alert_acks (
  alert_key  VARCHAR(255) NOT NULL PRIMARY KEY,
  note       TEXT,
  acked_by   VARCHAR(64),
  acked_at   VARCHAR(32)  NOT NULL
);

CREATE TABLE compliance_settings (
  id          VARCHAR(32) NOT NULL PRIMARY KEY,
  data        MEDIUMTEXT  NOT NULL,
  updated_by  VARCHAR(64),
  updated_at  VARCHAR(32) NOT NULL
);

-- ── Mobile app push devices ───────────────────────────────────────────────────
CREATE TABLE push_devices (
  token         VARCHAR(600) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  user_id       VARCHAR(64)  NOT NULL,
  session_hash  CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  platform      VARCHAR(16)  NOT NULL,
  app_version   VARCHAR(32),
  created_at    VARCHAR(32)  NOT NULL,
  last_seen_at  VARCHAR(32)  NOT NULL,
  KEY idx_push_devices_user (user_id),
  KEY idx_push_devices_session (session_hash),
  CONSTRAINT ck_push_platform CHECK (platform IN ('android','ios'))
);

-- ── Legacy NexusCall AI studio store (ARIA campaigns, sessions, call logs) ────
CREATE TABLE app_records (
  kind  VARCHAR(64)  NOT NULL,
  id    VARCHAR(255) NOT NULL,
  data  MEDIUMTEXT   NOT NULL,
  PRIMARY KEY (kind, id)
);

CREATE TABLE sessions (
  id          VARCHAR(255) NOT NULL PRIMARY KEY,
  data        MEDIUMTEXT   NOT NULL,
  updated_at  BIGINT       NOT NULL DEFAULT (UNIX_TIMESTAMP())
);

CREATE TABLE campaigns (
  id               VARCHAR(255) NOT NULL PRIMARY KEY,
  name             VARCHAR(255) NOT NULL,
  type             VARCHAR(64),
  objective        TEXT,
  voice            VARCHAR(128),
  speaking_speed   DOUBLE       DEFAULT 1.0,
  tone             VARCHAR(64),
  start_date       VARCHAR(32),
  timezone         VARCHAR(64),
  daily_limit      INT          DEFAULT 500,
  dnd              TINYINT      DEFAULT 1,
  adaptive_script  TINYINT      DEFAULT 1,
  status           VARCHAR(32)  DEFAULT 'draft',
  created_at       VARCHAR(32)  DEFAULT (DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%d %H:%i:%s')),
  updated_at       VARCHAR(32)  DEFAULT (DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%d %H:%i:%s'))
);

CREATE TABLE call_logs (
  id                  VARCHAR(255) NOT NULL PRIMARY KEY,
  session_id          VARCHAR(255) NOT NULL,
  campaign_id         VARCHAR(255),
  customer_name       VARCHAR(255),
  customer_phone      VARCHAR(32),
  customer_company    VARCHAR(255),
  customer_role       VARCHAR(255),
  intent              VARCHAR(128) DEFAULT 'Unknown',
  sentiment           VARCHAR(64)  DEFAULT 'Neutral',
  conversation_stage  VARCHAR(64)  DEFAULT 'GREETING',
  duration            INT          DEFAULT 0,
  summary             TEXT,
  transcript          MEDIUMTEXT,
  callback_requested  TINYINT      DEFAULT 0,
  should_end_call     TINYINT      DEFAULT 0,
  status              VARCHAR(32)  DEFAULT 'active',
  start_time          VARCHAR(32)  DEFAULT (DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%d %H:%i:%s')),
  end_time            VARCHAR(32),
  created_at          VARCHAR(32)  DEFAULT (DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%d %H:%i:%s')),
  KEY idx_call_logs_campaign (campaign_id),
  KEY idx_call_logs_created (created_at)
);

-- ── Foreign keys (added after every table exists: teams and users refer to each other) ──
ALTER TABLE teams
  ADD CONSTRAINT fk_teams_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  ADD CONSTRAINT fk_teams_leader FOREIGN KEY (leader_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users
  ADD CONSTRAINT fk_users_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  ADD CONSTRAINT fk_users_team FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE SET NULL;
ALTER TABLE auth_sessions
  ADD CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE telephony_config
  ADD CONSTRAINT fk_telephony_updated_by FOREIGN KEY (updated_by) REFERENCES users(id);
ALTER TABLE leads
  ADD CONSTRAINT fk_leads_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  ADD CONSTRAINT fk_leads_team FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_leads_assignee FOREIGN KEY (assigned_to) REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_leads_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE lead_interactions
  ADD CONSTRAINT fk_interactions_lead FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE,
  ADD CONSTRAINT fk_interactions_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  ADD CONSTRAINT fk_interactions_employee FOREIGN KEY (employee_id) REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_interactions_call FOREIGN KEY (call_id) REFERENCES calls(id) ON DELETE SET NULL;
ALTER TABLE follow_ups
  ADD CONSTRAINT fk_followups_lead FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE,
  ADD CONSTRAINT fk_followups_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  ADD CONSTRAINT fk_followups_team FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_followups_employee FOREIGN KEY (employee_id) REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_followups_call FOREIGN KEY (call_id) REFERENCES calls(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_followups_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE calls
  ADD CONSTRAINT fk_calls_lead FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_calls_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  ADD CONSTRAINT fk_calls_team FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_calls_employee FOREIGN KEY (employee_id) REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_calls_transferred_from FOREIGN KEY (transferred_from_call_id) REFERENCES calls(id) ON DELETE SET NULL;
ALTER TABLE call_recordings
  ADD CONSTRAINT fk_recordings_call FOREIGN KEY (call_id) REFERENCES calls(id) ON DELETE CASCADE,
  ADD CONSTRAINT fk_recordings_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  ADD CONSTRAINT fk_recordings_employee FOREIGN KEY (employee_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE audit_events
  ADD CONSTRAINT fk_audit_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_audit_branch FOREIGN KEY (branch_id) REFERENCES branches(id);
ALTER TABLE branch_targets
  ADD CONSTRAINT fk_targets_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
  ADD CONSTRAINT fk_targets_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE call_copilot
  ADD CONSTRAINT fk_copilot_call FOREIGN KEY (call_id) REFERENCES calls(id) ON DELETE CASCADE,
  ADD CONSTRAINT fk_copilot_decided_by FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE qa_score_changes
  ADD CONSTRAINT fk_qa_changes_call FOREIGN KEY (call_id) REFERENCES calls(id) ON DELETE CASCADE,
  ADD CONSTRAINT fk_qa_changes_by FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE lead_priority_decisions
  ADD CONSTRAINT fk_priority_lead FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE,
  ADD CONSTRAINT fk_priority_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  ADD CONSTRAINT fk_priority_decided_by FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE suppression_list
  ADD CONSTRAINT fk_suppression_lead FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_suppression_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_suppression_added_by FOREIGN KEY (added_by) REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_suppression_removed_by FOREIGN KEY (removed_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE consents
  ADD CONSTRAINT fk_consents_lead FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_consents_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_consents_recorded_by FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE compliance_reviews
  ADD CONSTRAINT fk_reviews_call FOREIGN KEY (call_id) REFERENCES calls(id) ON DELETE CASCADE,
  ADD CONSTRAINT fk_reviews_by FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE compliance_alert_acks
  ADD CONSTRAINT fk_acks_by FOREIGN KEY (acked_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE compliance_settings
  ADD CONSTRAINT fk_compliance_settings_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE push_devices
  ADD CONSTRAINT fk_push_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
