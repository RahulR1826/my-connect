# Operations

How to run MY CONNECT day to day: storage, backups, database changes, monitoring and compliance jobs.
Deployment itself is in [DEPLOYMENT.md](DEPLOYMENT.md); security controls are in [SECURITY.md](SECURITY.md).

## Storage

| What | Where | Notes |
|---|---|---|
| Database (MySQL 8) | `MYSQL_URL` | InnoDB, utf8mb4, UTC. Remote servers need `?ssl=true`. The schema is created and migrated at start-up. |
| Cache (Redis, optional) | `REDIS_URL` | Rate-limit counters, short-lived cache, Socket.IO events. Holds nothing that is not also in MySQL. |
| Call recordings | `S3_BUCKET` (+ `S3_REGION`, keys, `S3_ENDPOINT` for non-AWS); otherwise `RECORDINGS_DIR`, default `backend/data/recordings` | Objects under `recordings/`, named after the call, server-side encrypted on AWS. Played only through the API, by administrators, and every play is audited. |
| Secrets | `backend/.env` locally, the host's secret store in production | Never committed. Exotel credentials entered in the app are encrypted with `TELEPHONY_ENCRYPTION_KEY`. |

With MySQL, Redis and a bucket configured, the API server keeps no state on its own disk, so it can be
replaced or run as several instances. Two things are still per process: the in-memory call-control lock and
the background workers (see [ARCHITECTURE.md](ARCHITECTURE.md#scaling-out)).

Moving an existing SQLite installation (before 10 Dec 2026) to MySQL, once:

```powershell
cd backend; node --env-file-if-exists=.env scripts/migrate-sqlite-to-mysql.js data/voiceiq.db
```

It creates the schema, copies every table in one transaction, refuses a non-empty target (`--replace` empties it
first), and leaves the SQLite file untouched. Recording files are not moved: upload `RECORDINGS_DIR` to the bucket
under `recordings/` if you switch to S3.

## Backups

```powershell
cd backend; npm run backup
```

- Runs `mysqldump --single-transaction` (one consistent InnoDB snapshot), so the server can keep running. Needs
  the MySQL client tools on the PATH, or `MYSQLDUMP` set to `mysqldump`'s full path.
- Writes `backend/data/backups/myconnect-YYYYMMDD-HHMMSS.sql.gz` (or the folder given as an argument), checks
  that the dump completed, and keeps the newest 14 (`BACKUP_KEEP`).
- Managed MySQL (RDS, Cloud SQL, Aiven) has automated backups and point-in-time recovery: use those in production.
- Recordings are not inside the database: turn on bucket versioning, or back up `RECORDINGS_DIR`.
- Backups contain customer phone numbers, notes and transcripts. Store them encrypted, off the server, with the
  same access limits as production.
- Suggested schedule: daily, plus before every deploy that adds a migration.

Restore: stop the server, load the dump into an empty database
(`gunzip -c myconnect-....sql.gz | mysql -h HOST -u USER -p myconnect`), start the server. Test a restore on a copy at least once a month.

## Database changes (migrations)

- `backend/src/db/schema.mysql.sql` builds a fresh database (migration `2026-12-10-01-mysql-baseline`). Later
  changes are in `backend/src/db/migrations.js`, applied once each, in order, at start-up, and recorded in
  `schema_migrations`. A MySQL named lock (`GET_LOCK`) stops two instances starting together from both
  migrating. MySQL commits DDL immediately, so each migration checks what already exists and can be re-run.
- Migrations only add tables, columns and indexes, so the previous release still runs against a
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
