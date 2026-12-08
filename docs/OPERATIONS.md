# Operations

How to run MY CONNECT day to day: storage, backups, database changes, monitoring and compliance jobs.
Deployment itself is in [DEPLOYMENT.md](DEPLOYMENT.md); security controls are in [SECURITY.md](SECURITY.md).

## Storage

| What | Where | Notes |
|---|---|---|
| Database (SQLite, WAL mode) | `DATABASE_PATH`, default `backend/data/voiceiq.db`; `/data/myconnect.db` in Docker | One file plus `-wal` and `-shm` files next to it. |
| Call recordings | `RECORDINGS_DIR`, default `backend/data/recordings`; `/data/recordings` in Docker | Audio files named after the call. Played only through the API, by administrators, and every play is audited. |
| Secrets | `backend/.env` locally, the host's secret store in production | Never committed. Exotel credentials entered in the app are encrypted with `TELEPHONY_ENCRYPTION_KEY`. |

On Render the persistent disk is mounted at `/data`. Without a paid disk, data is lost on every deploy.

SQLite suits one server instance. Running several instances behind a load balancer needs a shared database
(for example PostgreSQL) and shared recording storage (for example S3-compatible object storage) first.

## Backups

```powershell
cd backend; npm run backup
```

- Uses SQLite's online backup, so the server can keep running.
- Writes `backend/data/backups/myconnect-YYYYMMDD-HHMMSS.db` (or the folder given as an argument), checks it
  with `PRAGMA integrity_check`, and keeps the newest 14 (`BACKUP_KEEP`).
- Recordings are not inside the database: back up `RECORDINGS_DIR` with your normal file backup.
- Backups contain customer phone numbers, notes and transcripts. Store them encrypted, off the server, with the
  same access limits as production.
- Suggested schedule: daily, plus before every deploy that adds a migration.

Restore: stop the server, replace the database file with the backup (delete the old `-wal` and `-shm` files),
start the server. Test a restore on a copy at least once a month.

## Database changes (migrations)

- `backend/src/db/schema.sql` builds a fresh database. Changes to an existing one are in
  `backend/src/db/migrations.js`, applied once each, in order, in a transaction, at startup, and recorded in
  `schema_migrations`.
- Migrations only add tables, columns, indexes and triggers, so the previous release still runs against a
  migrated database (rollback = deploy the previous release).
- Take a backup before deploying a release with a new migration.

## Monitoring

- `GET /api/health` answers `status: ok` with which services are configured. Point an uptime monitor at it.
- Server logs go to standard output (Render shows them in the dashboard).
- **Compliance Centre → Overview** shows rule-based alerts for: repeated calls to Do Not Call numbers, bursts of
  failed sign-ins, unusually many recordings played by one person, repeated refused recording requests, calls
  failing at the provider, and call volume far above a branch's normal. Thresholds are set by the Super Admin.
  Alerts are worked out when the page is opened; there is no e-mail or SMS paging yet.
- Central telephony shows the last webhook received and the last provider error.

## Scheduled jobs (inside the server process)

| Job | How often | What it does |
|---|---|---|
| Exotel reconcile | every minute | Checks open carrier calls against Exotel and fetches recordings. |
| Follow-up sweep | every 10 minutes | Marks missed follow-ups. |
| ARIA campaigns and callbacks | continuous | Dial queued contacts within the calling window, after the Do Not Call and consent checks. |
| Recording retention | hourly check, runs once a day | Only when the Super Admin has set a retention period **and** turned on automatic removal. |

## Compliance controls

- **Do Not Call list.** Checked on the server before every outbound call: manual dialling (simulator and
  Exotel), the Exotel client itself (Connect and AgentStream), Twilio, ARIA campaigns, scheduled callbacks and
  ARIA phone calls. A lead marked Do Not Call in any branch blocks its number everywhere. Blocked attempts are
  audited with the number masked. Calls customers make to us are never blocked.
- **Consent.** Recorded per number and purpose (calls, recording, marketing) with how it was captured.
  Withdrawing consent to calls adds the number to the Do Not Call list. Campaigns can be limited to numbers
  with recorded consent to calls.
- **Recording notice.** When switched on, ARIA says it before its greeting. For people's calls over Exotel,
  play the notice in the Exotel flow (a Greeting applet before Connect); the app cannot add audio to those.
- **Retention.** Recordings and transcripts older than the set number of days are removed; scores, summaries
  and call records stay. Preview first; every run is audited.
- **Access log and export.** Sensitive actions (recording plays and refusals, transcript views, telephony and
  policy changes, Do Not Call removals, exports) are listed for administrators; the full audit log exports as
  CSV for a period of up to a year. Exports are themselves audited.

MY CONNECT records and enforces what the business decides. Whether the settings meet TRAI (TCCCPR, DLT) or
DPDP Act requirements has to be confirmed by the business and its advisers.
