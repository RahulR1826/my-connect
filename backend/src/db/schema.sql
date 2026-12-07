-- MY CONNECT — Enterprise Telecalling ERP & CRM schema (SQLite, WAL, foreign keys ON).
-- Business rules are enforced here where the database can express them, and in the
-- scoped repositories (src/repositories) for everything else.

-- ── ERP: organisation ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS branches (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  code        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  city        TEXT,
  address     TEXT,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  -- Rule 3: deliberately NO telephony account / number columns on branches.
);

CREATE TABLE IF NOT EXISTS teams (
  id          TEXT PRIMARY KEY,
  branch_id   TEXT NOT NULL REFERENCES branches(id),
  name        TEXT NOT NULL,
  leader_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (branch_id, name)
);

-- Rule 4: every user has an individual login (unique email) and a unique extension.
CREATE TABLE IF NOT EXISTS users (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  email          TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash  TEXT NOT NULL,
  salt           TEXT NOT NULL,
  role           TEXT NOT NULL CHECK (role IN ('super_admin','branch_admin','team_leader','employee')),
  branch_id      TEXT REFERENCES branches(id),
  team_id        TEXT REFERENCES teams(id) ON DELETE SET NULL,
  extension      TEXT NOT NULL UNIQUE,
  phone          TEXT,
  agent_status   TEXT NOT NULL DEFAULT 'offline'
                 CHECK (agent_status IN ('offline','available','ringing','on_call','wrap_up','break')),
  is_active      INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  last_login_at  TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  -- Only the Super Admin is organisation-wide; everyone else belongs to exactly one branch.
  CHECK ((role = 'super_admin' AND branch_id IS NULL) OR (role <> 'super_admin' AND branch_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Rules 1–3: a single central telephony account with exactly two virtual numbers.
-- The CHECK on id makes a second configuration row impossible.
CREATE TABLE IF NOT EXISTS telephony_config (
  id                TEXT PRIMARY KEY CHECK (id = 'central'),
  provider          TEXT NOT NULL DEFAULT 'simulator' CHECK (provider IN ('simulator','twilio','exotel','plivo')),
  incoming_number   TEXT NOT NULL,
  outgoing_number   TEXT NOT NULL,
  credentials_json  TEXT NOT NULL DEFAULT '{}',
  ring_timeout_sec  INTEGER NOT NULL DEFAULT 25 CHECK (ring_timeout_sec BETWEEN 5 AND 120),
  updated_by        TEXT REFERENCES users(id),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (incoming_number <> outgoing_number)
);

-- ── CRM ───────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS leads (
  id                 TEXT PRIMARY KEY,
  branch_id          TEXT NOT NULL REFERENCES branches(id),
  team_id            TEXT REFERENCES teams(id) ON DELETE SET NULL,
  assigned_to        TEXT REFERENCES users(id) ON DELETE SET NULL,
  name               TEXT NOT NULL,
  phone              TEXT NOT NULL,
  email              TEXT,
  company            TEXT,
  city               TEXT,
  source             TEXT NOT NULL DEFAULT 'manual'
                     CHECK (source IN ('excel_import','csv_import','inbound_call','manual','ai_campaign')),
  status             TEXT NOT NULL DEFAULT 'new'
                     CHECK (status IN ('new','contacted','interested','follow_up','converted','lost','dnd')),
  priority           TEXT NOT NULL DEFAULT 'warm' CHECK (priority IN ('hot','warm','cold')),
  notes              TEXT,
  deal_value         REAL,
  last_call_at       TEXT,
  next_follow_up_at  TEXT,
  created_by         TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (branch_id, phone)
);

CREATE TABLE IF NOT EXISTS lead_interactions (
  id           TEXT PRIMARY KEY,
  lead_id      TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  branch_id    TEXT NOT NULL REFERENCES branches(id),
  employee_id  TEXT REFERENCES users(id) ON DELETE SET NULL,
  call_id      TEXT REFERENCES calls(id) ON DELETE SET NULL,
  type         TEXT NOT NULL CHECK (type IN ('outbound_call','inbound_call','ai_call','note','follow_up','transfer','status_change','assignment','import')),
  disposition  TEXT,
  notes        TEXT,
  sentiment    TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS follow_ups (
  id            TEXT PRIMARY KEY,
  lead_id       TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  branch_id     TEXT NOT NULL REFERENCES branches(id),
  team_id       TEXT REFERENCES teams(id) ON DELETE SET NULL,
  employee_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
  call_id       TEXT REFERENCES calls(id) ON DELETE SET NULL,
  scheduled_at  TEXT NOT NULL,
  purpose       TEXT,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','missed','canceled')),
  outcome       TEXT,
  completed_at  TEXT,
  created_by    TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ── Telephony ledger ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS calls (
  id                        TEXT PRIMARY KEY,
  direction                 TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  mode                      TEXT NOT NULL DEFAULT 'human' CHECK (mode IN ('human','ai_overflow','ai_campaign')),
  provider                  TEXT NOT NULL CHECK (provider IN ('simulator','twilio','exotel','plivo')),
  provider_call_id          TEXT,
  central_number_used       TEXT NOT NULL,
  customer_phone            TEXT NOT NULL,
  lead_id                   TEXT REFERENCES leads(id) ON DELETE SET NULL,
  branch_id                 TEXT REFERENCES branches(id),
  team_id                   TEXT REFERENCES teams(id) ON DELETE SET NULL,
  employee_id               TEXT REFERENCES users(id) ON DELETE SET NULL,
  extension                 TEXT,
  dialed_extension          TEXT,
  status                    TEXT NOT NULL DEFAULT 'initiated'
                            CHECK (status IN ('initiated','ringing','answered','completed','missed','failed','busy','transferred','canceled')),
  -- Rule 8: a human call that ends is 'awaiting_disposition' until the employee submits one.
  disposition_status        TEXT NOT NULL DEFAULT 'not_required'
                            CHECK (disposition_status IN ('not_required','awaiting_disposition','done')),
  disposition               TEXT,
  disposition_notes         TEXT,
  duration_sec              INTEGER NOT NULL DEFAULT 0,
  ring_sec                  INTEGER NOT NULL DEFAULT 0,
  transferred_from_call_id  TEXT REFERENCES calls(id) ON DELETE SET NULL,
  ai_summary                TEXT,
  ai_sentiment              TEXT,
  ai_suggested_disposition  TEXT,
  started_at                TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  answered_at               TEXT,
  ended_at                  TEXT
);

-- Rules 5–7: recordings live outside the public web root and are served only by the
-- RBAC-guarded /api/recordings routes.
CREATE TABLE IF NOT EXISTS call_recordings (
  id            TEXT PRIMARY KEY,
  call_id       TEXT NOT NULL UNIQUE REFERENCES calls(id) ON DELETE CASCADE,
  branch_id     TEXT REFERENCES branches(id),
  employee_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
  storage_key   TEXT NOT NULL,
  mime_type     TEXT NOT NULL,
  size_bytes    INTEGER NOT NULL DEFAULT 0,
  duration_sec  INTEGER NOT NULL DEFAULT 0,
  transcript    TEXT,
  qa_score      INTEGER CHECK (qa_score IS NULL OR qa_score BETWEEN 0 AND 100),
  qa_flags      TEXT,
  qa_summary    TEXT,
  qa_status     TEXT NOT NULL DEFAULT 'pending' CHECK (qa_status IN ('pending','processing','done','failed','skipped')),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ── Security audit trail ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_events (
  id          TEXT PRIMARY KEY,
  actor_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_role  TEXT,
  branch_id   TEXT REFERENCES branches(id),
  action      TEXT NOT NULL,
  entity      TEXT,
  entity_id   TEXT,
  detail      TEXT,
  ip          TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ── Indexes ──────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_teams_branch        ON teams(branch_id);
CREATE INDEX IF NOT EXISTS idx_users_branch        ON users(branch_id, role);
CREATE INDEX IF NOT EXISTS idx_users_team          ON users(team_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user       ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_leads_branch        ON leads(branch_id, status);
CREATE INDEX IF NOT EXISTS idx_leads_assignee      ON leads(assigned_to, status);
CREATE INDEX IF NOT EXISTS idx_leads_team          ON leads(team_id);
CREATE INDEX IF NOT EXISTS idx_interactions_lead   ON lead_interactions(lead_id, created_at);
CREATE INDEX IF NOT EXISTS idx_followups_employee  ON follow_ups(employee_id, status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_followups_branch    ON follow_ups(branch_id, status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_followups_lead      ON follow_ups(lead_id);
CREATE INDEX IF NOT EXISTS idx_calls_branch        ON calls(branch_id, started_at);
CREATE INDEX IF NOT EXISTS idx_calls_employee      ON calls(employee_id, started_at);
CREATE INDEX IF NOT EXISTS idx_calls_lead          ON calls(lead_id);
CREATE INDEX IF NOT EXISTS idx_calls_disposition   ON calls(employee_id, disposition_status);
CREATE INDEX IF NOT EXISTS idx_recordings_branch   ON call_recordings(branch_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_branch        ON audit_events(branch_id, created_at);

-- Monthly conversion goal per branch. Set by the Super Admin or that branch's admin;
-- without a row the dashboard derives one from recent months.
CREATE TABLE IF NOT EXISTS branch_targets (
  branch_id            TEXT PRIMARY KEY REFERENCES branches(id) ON DELETE CASCADE,
  monthly_conversions  INTEGER NOT NULL CHECK (monthly_conversions BETWEEN 1 AND 100000),
  updated_by           TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
