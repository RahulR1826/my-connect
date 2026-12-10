# Architecture

MY CONNECT is one Node.js service (API, real-time socket, web app) in front of MySQL 8, with Redis and a
private S3-compatible bucket beside it, and two clients: the React web app and the Flutter mobile app.
Calls reach it from Exotel (carrier) or from the built-in browser simulator.

```mermaid
flowchart LR
  subgraph Clients
    W[React web app<br/>admins, team leaders, employees]
    M[Flutter app<br/>employees]
  end
  subgraph API["MY CONNECT service (Node.js 24, Express)"]
    R[REST API<br/>/api/*]
    S[Socket.IO<br/>live calls, dashboards]
    T[Call engine<br/>state machine, routing]
    A[ARIA voice agent<br/>AI campaigns, overflow]
    J[Workers<br/>recordings, AI review,<br/>follow-ups, retention]
  end
  DB[(MySQL 8<br/>system of record)]
  RD[(Redis<br/>cache, rate limits,<br/>socket events)]
  B[(Private bucket<br/>call recordings)]
  X[Exotel<br/>two central numbers]
  G[Groq<br/>Whisper + LLM]
  F[Firebase Cloud<br/>Messaging]

  W -- HTTPS + cookie --> R
  W -- WSS --> S
  M -- HTTPS + Bearer --> R
  M -- WSS --> S
  X -- webhooks, AgentStream --> R
  R --> T --> X
  A <--> X
  R & T & J --> DB
  R & S --> RD
  J & R --> B
  J --> G
  J --> F --> M
```

## Components

| Part | Where | What it does |
|---|---|---|
| REST API | `backend/src/routes` | Every request passes authentication, the role check and the branch scope (`auth/scope.js`) before any query. |
| Call engine | `backend/src/telephony` | One state machine for carrier and simulator calls ([CALL_STATE_MACHINE.md](telephony/CALL_STATE_MACHINE.md)): routing to a free agent, ringing, transfer, missed-call handling. |
| ARIA | `backend/src/aria` | The AI voice agent: outbound AI campaigns and inbound overflow when no person is free, writing results to the same CRM records. |
| AI review | `backend/src/ai` | Transcribes each recording, summarises it and scores it against the seven-point QA rubric, in a background queue. |
| Compliance | `backend/src/compliance` | Central Do Not Call list, consent records, recording notice, retention, sensitive-access log. |
| Data access | `backend/src/repositories`, `backend/src/db` | Parameterised SQL over a `mysql2` pool. `tx()` runs a block in one transaction; nested calls join it. |
| Storage | `backend/src/storage/recordings.js` | Recording put/get/delete/stream; S3 when `S3_BUCKET` is set, local disk otherwise. |
| Cache | `backend/src/cache/redis.js` | Rate-limit counters, read-through cache, Socket.IO adapter; in-memory when `REDIS_URL` is unset. |

## Data

**MySQL 8 is the only system of record.** InnoDB tables, utf8mb4, timestamps stored as UTC ISO-8601.
Main groups:

- Organisation: `branches`, `teams`, `users`, `auth_sessions`, `telephony_config`.
- CRM: `leads`, `lead_interactions`, `follow_ups`, `branch_targets`, `lead_priority_decisions`.
- Calls: `calls`, `call_recordings`, `call_copilot`, `qa_score_changes`, `provider_events`.
- Compliance: `suppression_list`, `consents`, `compliance_settings`, `compliance_reviews`, `compliance_alert_acks`, `audit_events`.
- AI studio: `campaigns`, `call_logs`, `app_records`, `sessions`.

Every branch-owned row carries `branch_id`, and the scope filter adds it to every query, so a record from
another branch is not found (404) rather than forbidden.

The schema is `backend/src/db/schema.mysql.sql`; changes go in `migrations.js`, applied at start-up under a MySQL
named lock so two instances never migrate at once.

**Redis is never the source of truth.** It holds counters and copies that can be lost. If Redis is down at
start-up the service runs in memory mode; if it drops later, cache reads miss (falling back to MySQL) and
rate-limit counters let the request through, logged.

**Recordings** are objects named `<callId>.<ext>` under `recordings/` in a private bucket. The database row
holds the key, type, size and the AI review; the audio is fetched only to stream to an administrator or to
transcribe.

## Request paths

- **Employee dials a lead:** web or app → `POST /api/calls` → Do Not Call and consent check → call engine
  claims the agent (a per-agent lock, then a guarded `UPDATE ... WHERE status = 'available'`) → Exotel connects
  the employee, then the customer → status webhooks update the call → the employee saves the outcome; the
  call, lead status, timeline and follow-up are written in one transaction.
- **Customer calls a central number:** Exotel → webhook → call engine picks a free agent in the branch
  → rings them over Socket.IO. Nobody free: ARIA answers (overflow).
- **After a recorded call:** the Exotel recording is downloaded into the bucket → AI review queue →
  transcript, summary, QA score → dashboards update over Socket.IO.

## Security

Summary here; detail in [SECURITY.md](SECURITY.md).

- Four roles; branch isolation enforced in one place that fails closed.
- HttpOnly cookie sessions on the web, Bearer tokens on mobile; sessions are stored server-side and revocable.
- Strict CORS and origin-checked CSRF protection; CSP; HSTS.
- Provider secrets encrypted with AES-256-GCM; webhooks authenticated by token.
- Recordings: private bucket, encrypted at rest, streamed only after role + branch checks, every play audited.
- Sensitive actions audited, with an export for administrators.

## Scaling out

What already allows more than one API server:

- No local state needed: data in MySQL, recordings in the bucket, sessions in MySQL.
- Sign-in rate limits are counted in Redis, so the limit holds across servers.
- Socket.IO uses the Redis adapter, so an event raised on one server reaches users connected to another.
- Exotel webhooks are idempotent on the CallSid, so a retried or duplicated webhook changes nothing twice.
- Migrations take a MySQL lock.

What is still per process, and what it would take:

| Item | Today | For several servers |
|---|---|---|
| Call-control lock (`utils/keyedLock.js`) | In memory, one process | A Redis lock (for example `SET key NX PX`) around the same sections; the guarded SQL updates already stop double-booking an agent |
| Simulator (browser-to-browser) calls | Held in the memory of the server that started them | Sticky sessions for the socket, or move live call state to Redis |
| Background workers (recording fetch, AI review, follow-up sweeps, retention) | Run on every server | Run them on one worker instance, or elect one with a MySQL `GET_LOCK` |

Until then, run one API server. That handles one company's three branches comfortably; MySQL, Redis and
the bucket can still be managed services, scaled independently.

## Testing

`npm test` runs 155 Node tests (15 files; those that need a database each get their own throwaway MySQL database), 116 API checks and the browser voice test. The
S3 path is tested against an in-memory fake that follows the S3 API; Redis code is tested in memory mode.
See [TESTING.md](TESTING.md).
