# MY CONNECT — Enterprise Telecalling ERP & CRM Platform (CS-03 | OK BOZ)
> **Team:** ATMEN · **Team Leader:** Rahul R · **Challenge:** CS-03 — Enterprise Telecalling ERP & CRM Platform (`MY CONNECT`)  
> **Base Codebase:** `d:\myconnect` (**NexusCall v2.0** — AI-Powered Telecaller)  
> **Hackathon Milestones:**
> - **Stage 03 — MVP Submission (Online):** `11 December 2026` *(GitHub Repo URL + Live Prototype URL + Demo Video URL)*
> - **Stage 04 — Online Pitch Deck:** `14 December 2026`
> - **Stage 05 — Grand Finale (Offline @ Sri Eshwar College of Engineering):** `18 December 2026`

---

## 0. Revision Notes (7 December 2026)

After a full code review against CS-03, the plan was revised:
- **Schedule reset:** the original Dec 4–6 slots were not used (git holds only the baseline commit). The MVP sprint is now **4 days: Dec 7 → Dec 11** (see §4.4), with hard scope tiers (see §4.5).
- **Honest reuse estimate:** NexusCall is ~4.3k lines. Its **AI/voice layer, Twilio + signature verification, CSV parser, DND, callback worker and UI shell** are reusable. Its **auth** (single owner, full-scan of JSON records per request), **data layer** (Firebase / SQLite / memory tri-mode with JSON blobs) and **`leadService.js`** (3-line keyword stub) are not. ~80% of MY CONNECT (org model, RBAC, CRM, call ledger, sockets, reports) is new code. NexusCall becomes the **AI module** plugged into a new ERP core.
- **Single data mode:** SQLite-only with relational tables; Firebase and in-memory modes are removed from the ERP path.
- **Status labels are honest:** "Met" only for things demonstrable on the live URL; untested provider adapters are labelled as such.
- **Deployment fixed:** single-origin deploy (Express serves the built React app) to avoid cross-site cookie and WebSocket failures (see §8).

---

## 1. Existing Project Audit (`d:\myconnect` — NexusCall v2.0)

Instead of starting from zero, we are upgrading **NexusCall**, an already-working full-stack AI telecalling platform in `d:\myconnect`.

### 1.1 Existing Tech Stack (Verified in Codebase)
| Layer | Current Technology | Verified Files |
|---|---|---|
| **Frontend** | React `19.2.5`, Vite `6.0.0`, Tailwind CSS `4.2.2`, React Router `7.14.0`, Framer Motion `12.38.0`, Recharts `3.8.1`, Lucide React `1.8.0`, Axios `1.15.0` | `frontend/package.json`, `frontend/src/App.jsx` |
| **Backend** | Node.js (ESM), Express `4.18.2`, CORS, `@ngrok/ngrok`, `better-sqlite3` `12.11.1`, `firebase-admin` `12.0.0`, `axios`, `form-data` | `backend/package.json`, `backend/src/app.js` |
| **Database** | SQLite (WAL mode) at `backend/data/voiceiq.db` (`app_records`, `sessions`, `campaigns`, `call_logs` tables) + optional Firebase Firestore fallback | `backend/src/config/database.js` |
| **AI & Voice** | Groq OpenAI-compatible LLM (`openai/gpt-oss-20b` + recovery fallback), ElevenLabs TTS/STT (optional), Browser Web Speech API (`LiveCall.jsx`) | `backend/src/config/env.js`, `llmService.js`, `conversationService.js` |
| **Telephony** | Twilio REST + TwiML Gather + cryptographic `X-Twilio-Signature` webhook verification + automatic ngrok tunnel; basic Asterisk PJSIP route stub | `backend/src/routes/twilioRoutes.js`, `twilioService.js`, `phoneCallService.js`, `telephonyRoutes.js` |
| **Auth** | Single local workspace owner account (`scrypt` password hash + `HttpOnly` 7-day cookie `voiceiq_session`) | `backend/src/routes/authRoutes.js` |
| **Automation & Testing** | RFC 4180 CSV parser, Do-Not-Call (DND) list, scheduled callback worker, human team follow-up requests, knowledge-gap inbox, automated API & voice tests (`npm test`) | `csvService.js`, `contactService.js`, `callbackWorker.js`, `teamFollowUpService.js`, `knowledgeGapService.js` |

### 1.2 What We Reuse Directly vs. What Must Be Added
- **Keep & Leverage:**
  - Working Twilio outbound calling + webhook verification + Browser Voice Studio (`/live`).
  - Groq LLM conversation intelligence (intent, sentiment, post-call summaries, campaign knowledge retrieval, knowledge-gap inbox).
  - SQLite WAL database engine, CSV parser, DND enforcement, callback scheduler, and React + Tailwind + Recharts UI shell.
- **Replace / Rewrite (not reusable for an ERP):**
  - `authRoutes.js` — single-owner setup flow; `requireAuth` loads *all* users and sessions on every request. Rewrite with real `users` / `sessions` tables, roles, and cookie **+** Bearer support.
  - `database.js` — drop Firebase + in-memory fallbacks and the JSON `app_records` pattern for ERP data; use relational SQLite tables only.
  - `leadService.js` — keyword stub; replaced by the CRM lead service.
  - Out-of-story pages (`Welcome`/landing, campaign feedback) — removed or hidden; rename leftover `voiceiq` / NexusCall branding to MY CONNECT.
- **Current Gaps vs. CS-03 ("MY CONNECT"):**
  1. **Single-user auth only** (`users.length` lock in `authRoutes.js`) — needs **4-role RBAC** (Super Admin, Branch Admin, Team Leader, Employee) + **strict branch-level isolation**.
  2. **No ERP organization model** — needs **Branches**, **Teams/Departments**, and **Employees with auto-generated unique extensions**.
  3. **Single `.env` Twilio number & AI-only voice loop** — needs **Super Admin-only Central Telephony** with **strictly 2 virtual numbers** (1 Incoming, 1 Outgoing) shared across all branches, **human click-to-call**, **incoming call routing by extension**, **call transfers**, and **WebSockets** for real-time ringing/status.
  4. **No call recording vault or recording RBAC** — needs automatic call recording on eligible calls, blocked (`403`) for employees, and accessible only to authorized admins.
  5. **Campaign-locked contacts only** — needs a centralized **Enterprise CRM** (Customer 360 database, Excel `.xlsx` + CSV import, lead assignment/distribution/reassignment, interaction timeline, **auto-opening Disposition modal on call disconnect**, and CRM follow-ups).
  6. **Limited reporting** — needs Branch/Team/Employee, Inbound/Outbound, Answered/Missed/Failed, Duration, Conversion, and Follow-up reports exported to **CSV, Excel (`.xlsx`), and PDF**.
  7. **Web-only UI** — needs a **Mobile-first Employee PWA** for the 11 Dec web MVP, followed by a **Flutter Android/iOS app** for the 18 Dec Grand Finale.

---

## 2. CS-03 Requirements & Business Rules Compliance Matrix

### 2.1 Core Modules (A – G)
| Module | CS-03 Requirement | Planned Implementation in MY CONNECT | Target by Dec 11 MVP |
|---|---|---|---|
| **A. Super Admin Panel** | Org-wide dashboard, create/manage branches, employees & permissions, central telephony & 2 virtual numbers, extensions, global CRM, authorized recordings, consolidated reports | `/admin/*` views + Branch CRUD + Global Employee/Role Manager + Central 2-Number Telephony config + Global CRM + Recording Vault + Org Analytics | Full |
| **B. Branch Admin Panel** | Manage branch employees & teams, auto-generate unique extensions, Excel/CSV lead import, assign/distribute/reassign leads, branch call/recording monitor, branch reports & follow-ups | `/branch/*` with scoped repository layer; auto-extension allocator (`1001+`); `.xlsx`/`.csv` importer; round-robin/manual distributor; branch recording vault | Full |
| **C. Team Leader Panel** | Manage team members & assigned leads, monitor employee calling activities, track follow-ups & team performance, monitor conversions & pending tasks | `/team/*` scoped by `branchId` + `teamId`; real-time agent status board (Socket.IO); lead reassignment within team; follow-up & conversion tracker | Full |
| **D. Employee Web & Mobile** | Individual login & dashboard, manual & assigned-lead calling, incoming call notifications, customer/lead management, **auto-disposition on disconnect**, follow-ups | `/workspace/*` softphone + responsive (mobile-friendly) layout for Dec 11; **Flutter App** for Dec 18; Socket.IO incoming ring alerts; server-enforced Disposition Modal | Web full; mobile = responsive web (Flutter after MVP) |
| **E. Cloud Telephony** | Exotel/Plivo (and Twilio) integration, central incoming/outgoing calls, extension calling, auto recording, incoming routing & transfers, real-time call status | Provider abstraction: **Simulator** (live, WebRTC) + **Twilio** (live, existing code) + **Plivo** (live only if trial account is obtained) + **Exotel** (adapter coded to documented API, *not live-tested* — needs business KYC). Extension router, cold transfer, auto-recording, Socket.IO status events | Simulator full; Twilio/Plivo best-effort; Exotel adapter only |
| **F. CRM Module** | Centralized customer DB, lead creation & assignment, Excel/CSV import, interaction history, follow-up scheduling, status & conversion tracking | `leads`, `lead_interactions`, `follow_ups` SQLite tables; Customer 360 drawer; pipeline stages (`New` → `Contacted` → `Interested` → `Follow-up` → `Converted` / `Lost` / `DND`) | Full |
| **G. Reports & Analytics** | Branch-wise & employee-wise performance, incoming/outgoing, answered/missed/failed, duration & conversion, follow-up productivity, **Excel/CSV/PDF export** | Parameterized analytics API + Recharts dashboards + exporters (`xlsx`, CSV, `pdfkit`/`jspdf`) | Full |

### 2.2 The 10 Mandatory Business Rules
| # | Mandatory Rule | How We Enforce It Technically |
|---|---|---|
| **1** | Only Super Admin can manage the central telephony provider account | `/api/telephony-config/*` protected by `requireRole('super_admin')`; UI settings hidden for all other roles |
| **2** | Organisation maintains only **two central virtual numbers** (1 Incoming, 1 Outgoing) | Singleton `telephony_config` table with exactly `incoming_number` & `outgoing_number` fields; API rejects duplicate/extra number creation |
| **3** | Branches must NOT have separate telephony accounts or numbers | `branches` table has **no** telephony credential/number columns; all branch outbound calls route through the central outgoing number |
| **4** | Every employee must have an individual login and unique extension | `users` table enforces `UNIQUE(email)` and `UNIQUE(extension)`; backend auto-assigns next available extension (e.g. `1001`, `1002`...) on employee creation |
| **5** | All eligible calls must be recorded automatically | Both Simulator (`MediaRecorder` WebM/WAV upload) and PSTN adapters (`record: true` on Twilio/Exotel/Plivo) automatically save recordings on every answered call |
| **6** | Employees must NOT have access to call recordings | `/api/recordings` and `/api/recordings/:id/audio` reject `employee` **and `team_leader`** with **`403 Forbidden`** (team leaders are not "administrators"; they see call metadata + AI QA score only, never audio); UI hides audio players for both roles |
| **7** | Recording access restricted to authorized administrators | `super_admin` accesses all recordings; `branch_admin` accesses **only** recordings where `recording.branchId === req.user.branchId` |
| **8** | Call disposition must open automatically after call disconnection | On hangup the server sets the call to `awaiting_disposition` and the agent to `wrap_up`, then emits `call:ended` → non-dismissible **Auto-Disposition Modal**. Enforced server-side: on page refresh/re-login the modal re-opens for any pending call, and `POST /api/calls/dial` is rejected (`409`) until the disposition is submitted |
| **9** | Call details and follow-ups must be saved in the CRM | Submitting the Disposition Modal atomically writes to `call_logs`, `lead_interactions`, updates `leads.status`, and creates `follow_ups` (if scheduled) inside one SQLite transaction |
| **10** | Branch-level data must remain isolated and secure | Middleware cannot inject SQL, so isolation lives in a **scoped repository layer**: every data function (leads, calls, employees, teams, follow-ups, recordings, analytics) *requires* a `scope` object built from `req.user` and adds `branch_id = ?` (and `team_id` / `employee_id` for lower roles) itself — there is no unscoped variant. Cross-branch record IDs return **`404`** (not `403`) so IDs can't be probed. Automated isolation tests (e.g. Chennai admin → Bengaluru lead = 404) run in `npm test` and are shown in the demo video |

---

## 3. Tech Stack Strategy (MVP → Grand Finale → Enterprise Production)

### 3.1 Phase 1: Online MVP Stack (By 11 December 2026)
- **Why Node/Express + React + SQLite:** The problem statement lists *"Suggested Tech Stack: MERN Stack / Python"*, and our existing `d:\myconnect` codebase already runs Express + React + SQLite cleanly. Extending it avoids a risky rewrite in 8 days while delivering a rock-solid live prototype.
- **Stack Additions for MVP:**
  - **Real-Time Communication:** `socket.io` (backend) + `socket.io-client` (frontend) — powers incoming call ring popups, live agent state (`Available`, `Ringing`, `On Call`, `Wrap-up`), call transfer notifications, and instant auto-disposition triggers.
  - **Excel & PDF Exports:** `xlsx` (SheetJS) for `.xlsx` import & export, `jspdf` + `jspdf-autotable` (or `pdfkit`) for formatted PDF performance reports.
  - **Telephony Layer:** Built-in **Virtual Softphone Simulator** — a separate **"Customer Phone" page** (opened in a second tab/device) dials the central number; Socket.IO routes it to an extension and carries WebRTC signalling for real two-way audio (₹0, works for judges). Plus **Twilio** (already integrated), **Plivo** (go live if a trial account is obtained — one teammate attempts signup on Dec 7 in parallel, never blocking the build) and an **Exotel** adapter coded to its documented API (KYC makes live use unrealistic before Dec 11).
  - **Audio Recording Storage:** Local secure `/backend/storage/recordings/` served **only** through authenticated RBAC-guarded streaming routes (`/api/recordings/:id/audio`), with clean abstraction to swap in AWS S3 / R2 presigned URLs. Simulator calls are recorded in-browser with `MediaRecorder` (local + remote streams mixed) and uploaded on hangup. Seeded sample recordings are regenerated on boot because free-tier disks are ephemeral.
  - **AI Layer (Existing Superpower) — one pipeline, two features:** after each recorded call, **Groq Whisper** transcribes the audio → **one Groq LLM call** returns `{summary, suggested_disposition, next_follow_up, qa_score, qa_flags}`. This pre-fills the Disposition Modal *and* powers the AI QA Recording Vault. Live co-pilot hints and ARIA overflow move to the post-MVP phase.
  - **Auth tokens:** opaque random session tokens stored hashed in a `sessions` table, accepted from the `HttpOnly` cookie **or** `Authorization: Bearer` (needed by Flutter). No JWT needed.

### 3.2 Phase 2: Post-MVP Mobile App Stack (12 – 18 December 2026)
- **Mobile Framework:** **Flutter** (Dart) targeting Android APK (for Grand Finale live device demo) + iOS-ready codebase.
- **Realtime & Push:** `socket_io_client` (live call & disposition events) + `firebase_messaging` (FCM push notifications for incoming calls & follow-up reminders) + `just_audio` / `record` / `flutter_webrtc` (or softphone/telephony click-to-dial bridge).

### 3.3 Enterprise Production Mapping (For Pitch Deck & Architecture Slide)
When presenting future scalability to OK BOZ / the jury, show how each MVP component maps 1:1 to their enterprise specification:
- SQLite WAL → **MySQL 8 / PostgreSQL** (via clean repository/query layer)
- In-memory Presence Map → **Redis** (session cache, agent presence, round-robin counters)
- Socket.IO → **Socket.IO Redis Adapter / Laravel Reverb**
- Local Recording Vault → **Private AWS S3** with RBAC-issued short-lived signed URLs
- Express REST + WebSockets → **Containerized Microservices on AWS ECS/EC2** behind ALB

---

## 4. Detailed Implementation Plan (How We Will Build It)

### 4.1 Database Schema Additions (`backend/src/config/database.js`)
We retain `campaigns`, `sessions`, `call_logs`, and `app_records`, and introduce normalized relational tables in `voiceiq.db`:

1. **`branches`**
   - `id`, `name`, `code` (e.g. `CHN-01`, `BLR-01`), `city`, `address`, `manager_name`, `status` (`active`/`inactive`), `created_at`
2. **`teams`**
   - `id`, `branch_id` (FK), `name` (e.g. `Inbound Support`, `Outbound Sales`), `leader_id` (FK -> `users`), `created_at`
3. **`users` (Multi-Role Auth & Extensions)**
   - `id`, `name`, `email` (`UNIQUE`), `password_hash`, `salt`, `role` (`super_admin` | `branch_admin` | `team_leader` | `employee`), `branch_id` (nullable for super_admin), `team_id` (nullable), `extension` (`UNIQUE`, auto-generated 4-digit e.g. `1001`), `phone`, `agent_status` (`offline` | `available` | `ringing` | `on_call` | `wrap_up`), `is_active`, `created_at`
4. **`telephony_config` (Singleton — Super Admin Only)**
   - `id = 'central'`, `provider` (`simulator` | `twilio` | `exotel` | `plivo`), `incoming_number` (Single Central DID), `outgoing_number` (Single Central DID), `credentials_json` (masked on read), `auto_record` (`1`), `ai_overflow_enabled` (`1`), `updated_by`, `updated_at`
5. **`leads` (Central CRM)**
   - `id`, `branch_id`, `team_id`, `assigned_to` (Employee `user.id`), `campaign_id` (optional), `name`, `phone`, `email`, `company`, `source` (`excel_import` | `csv_import` | `inbound_call` | `manual`), `status` (`new` | `assigned` | `contacted` | `interested` | `follow_up` | `converted` | `lost` | `dnd`), `priority` (`hot` | `warm` | `cold`), `last_call_at`, `next_follow_up_at`, `created_at`, `updated_at`
6. **`lead_interactions` (Unified CRM Timeline)**
   - `id`, `lead_id`, `branch_id`, `employee_id`, `call_id`, `type` (`outbound_call` | `inbound_call` | `ai_call` | `note` | `follow_up` | `transfer`), `disposition`, `notes`, `sentiment`, `intent`, `created_at`
7. **`follow_ups`**
   - `id`, `lead_id`, `branch_id`, `team_id`, `employee_id`, `scheduled_at`, `purpose`, `status` (`pending` | `completed` | `missed` | `canceled`), `completed_at`, `created_at`
8. **`calls` & `call_recordings` (Unified Call Ledger)**
   - `calls`: `id`, `direction` (`inbound` | `outbound`), `mode` (`human` | `ai_overflow` | `ai_campaign`), `provider` (`simulator` | `twilio` | `exotel` | `plivo`), `central_number_used`, `customer_phone`, `lead_id`, `branch_id`, `team_id`, `employee_id`, `extension`, `status` (`ringing` | `answered` | `missed` | `failed` | `completed` | `transferred`), `disposition_status` (`not_required` | `awaiting_disposition` | `done`), `duration_sec`, `disposition`, `ai_summary`, `ai_qa_score`, `ai_qa_flags`, `transferred_from_call_id`, `started_at`, `ended_at`
9. **`sessions`** (replaces the JSON `auth_sessions` records)
   - `token_hash` (PK), `user_id`, `expires_at`, `created_at`

> Indexes on every `branch_id`, plus `leads(assigned_to)`, `calls(employee_id, started_at)`, `follow_ups(employee_id, scheduled_at)`. Foreign keys ON (`PRAGMA foreign_keys = ON`).
   - `call_recordings`: `id`, `call_id`, `branch_id`, `employee_id`, `file_path`, `mime_type`, `duration_sec`, `transcript_json`, `qa_score`, `qa_notes`, `created_at`

### 4.2 Backend Modules & API Architecture
- **Auth & RBAC Middleware (`backend/src/middleware/rbac.js`):**
  - `requireAuth`: Validates `HttpOnly` cookie **or** `Authorization: Bearer <token>` (essential so the **Flutter mobile app** can authenticate cleanly!).
  - `requireRole(...roles)`: Enforces role access.
  - `buildScope(req.user)`: returns `{role, branchId, teamId, userId}` — Super Admin may narrow by `?branchId=`, everyone else is pinned to their own branch (team leaders to their team, employees to their own leads/calls). This object is passed **into** every repository function (`backend/src/repositories/*.js`), which builds its own `WHERE` clause; repositories have no unscoped entry points. Prevents horizontal privilege escalation across branches.
- **Central Telephony Engine (`backend/src/services/telephonyHub/`):**
  - `providerAdapter.js`: Unified interface (`dialOutbound`, `handleInbound`, `transferCall`, `hangup`, `fetchRecording`) with 4 drivers:
    1. `simulatorDriver.js` (Free built-in WebRTC/Socket.IO + Browser `MediaRecorder` audio capture) — **primary MVP path, must be rock solid**
    2. `twilioDriver.js` (Wraps existing `twilioService.js` with human bridge + `<Record>`) — trial accounts can only call verified numbers
    3. `plivoDriver.js` (Plivo XML Answer/Dial/Record & Call API structure) — live if trial obtained
    4. `exotelDriver.js` (Exotel Connect/Passthru webhook & Call API structure) — coded, not live-tested; stated openly in the pitch
  - `routingEngine.js`: Handles incoming calls hitting the **1 Central Incoming Number**:
    - Option A (MVP): Caller enters an employee **extension** (IVR prompt / Customer Phone keypad) → rings that employee's WebSocket session.
    - Option B (MVP): No/invalid extension → round-robin to an `available` employee in the target branch; if none answer within `N` seconds the call is logged **missed** and an automatic follow-up is created.
    - Option C (**Post-MVP, Grand Finale**): ARIA AI overflow answers instead of logging a miss, qualifies the caller, and warm-transfers or books a follow-up.
  - Transfers: **cold transfer to an extension** in the MVP; warm transfer post-MVP.
- **Recording Security Gate (`backend/src/routes/recordingRoutes.js`):**
  - `GET /api/recordings` & `GET /api/recordings/:id/audio`:
    - `employee` → **`403 Forbidden`** (`"Recordings are restricted to authorized administrators"`)
    - `team_leader` → blocked (or metadata-only without audio, strictly honoring Rule 6 & 7)
    - `branch_admin` → only recordings matching `req.user.branchId`
    - `super_admin` → all recordings across branches
- **Lead Importer & Distributor (`backend/src/services/leadService.js`):**
  - Parse `.xlsx` (SheetJS) and `.csv` (existing `csvService.js`).
  - Bulk distribute leads to Teams or Employees via **Round-Robin**, **Least-Loaded**, or **Manual Selection**, plus **Reassign** action for Branch Admins & Team Leaders.
- **Real-Time Socket.IO Server (`backend/src/socket.js`):**
  - Rooms per `user:<id>`, `extension:<ext>`, `team:<teamId>`, `branch:<branchId>`, `org:super_admin`.
  - Events: `agent:status`, `call:incoming`, `call:accepted`, `call:transferred`, `call:ended` (triggers mandatory auto-disposition on client), `copilot:hint` (live AI battlecards during calls), `followup:reminder`.
- **Startup Auto-Seeder (`backend/src/config/seedDemo.js`):**
  - If `users` table is empty on boot, automatically creates a rich multi-branch demo dataset (e.g., **Chennai HQ** & **Bengaluru Branch**, Super Admin, 2 Branch Admins, 2 Team Leaders, 6 Employees with extensions `1001–1006`, 30+ realistic leads, call logs, follow-ups, and playable sample recordings) so the **Live Deployed URL** always works immediately even after free-tier server restarts.

### 4.3 Frontend Role-Based UI (`frontend/src/`)
Instead of one flat dashboard, the app dynamically adapts navigation and workspace views by `user.role`:
1. **Login Page (`/login`):**
   - Standard email/password sign-in + **1-Click Demo Role Switcher** (Super Admin, Chennai Branch Admin, Team Leader, Employee `ext 1001` / `ext 1002`) for instant jury testing.
2. **Super Admin Console (`/admin/*`):**
   - **Command Center:** Org-wide KPIs, Branch comparison charts, Live Call Map/Feed.
   - **Branches & Teams:** Create/edit branches, assign Branch Admins.
   - **Central Telephony Setup:** Configure Provider (`Simulator` / `Twilio` / `Exotel` / `Plivo`), enforce **exactly 2 Central Virtual Numbers**, test webhooks, view Extension Directory.
   - **Global CRM & Recording Audit Vault:** Search across all branches, listen to call recordings, inspect AI QA Compliance Scores.
   - **Consolidated Reports:** Filter by branch/date/direction + export **Excel / CSV / PDF**.
3. **Branch Admin Console (`/branch/*`):**
   - **Branch Employees & Auto-Extensions:** Add employee → auto-generates unique extension (e.g., `1007`).
   - **Lead Import & Distribution:** Upload `.xlsx`/`.csv`, preview errors, distribute Round-Robin or assign to Team Leaders/Employees.
   - **Branch Live Monitor & Recordings:** Real-time employee status (`Available` / `On Call` / `Wrap-up`), listen to **branch-only** recordings + AI QA alerts.
   - **Branch Reports & Follow-ups:** Branch analytics + Excel/CSV/PDF exports.
4. **Team Leader Console (`/team/*`):**
   - **Team Live Board:** Real-time call activity of team members, pending follow-ups, SLA alerts.
   - **Lead Reassignment & Conversion Funnel:** Rebalance leads across team reps, inspect conversions.
5. **Employee Softphone & CRM Workspace (`/workspace/*` + Mobile PWA `/m/*`):**
   - **Live Softphone Dock:** Manual keypad + Click-to-Call from Assigned Leads list (shows Caller ID = Central Outgoing Number).
   - **Real-Time Incoming Call Popup:** Rings via WebSocket when a call hits Central Incoming Number for their extension (`Accept` / `Reject` / `Transfer to Ext`).
   - **Customer 360 Card:** Displays lead details and past interaction timeline during the call (live AI objection-handling hints added post-MVP).
   - **Mandatory Auto-Disposition Modal:** Automatically pops open the instant a call ends and cannot be bypassed (re-opens after refresh; new calls blocked until submitted). Pre-filled with the AI-suggested disposition & summary when the transcript is ready, plus a quick **Schedule Follow-up** picker → saves straight to CRM.
   - **Zero Recording Access:** Employee call history shows call duration, disposition, and notes — **no audio playback button** (and backend enforces `403`).

### 4.4 Revised 4-Day MVP Sprint (Dec 7 – Dec 11)
- **Dec 7 — Foundation + first deploy**
  - New relational schema (§4.1) with foreign keys + indexes; drop Firebase/memory modes for ERP data.
  - Rewrite auth: multi-user login, `sessions` table, cookie + Bearer, `requireRole`, `buildScope`, scoped repositories.
  - `seedDemo.js` (2 branches, 4 roles, extensions `1001+`, leads, calls, follow-ups, sample recordings).
  - Isolation tests in `npm test`.
  - **Deploy the skeleton today** (single origin, see §8) so deployment problems surface early.
  - In parallel (non-blocking): one teammate attempts a Plivo trial signup.
- **Dec 8 — ERP + CRM**
  - Branch / team / employee CRUD with the unique extension allocator; Super Admin telephony config (exactly 2 numbers).
  - `.xlsx`/`.csv` lead import with row-level error preview; round-robin + manual distribution; reassignment.
  - Customer 360 lead detail + interaction timeline; follow-ups CRUD.
  - Role-based navigation and the 4 dashboard shells; one-click demo login buttons.
- **Dec 9 — Calling**
  - Socket.IO server with rooms; agent status.
  - Simulator: Customer Phone page, outbound click-to-call, inbound routing by extension + round-robin, missed-call handling, cold transfer, WebRTC audio.
  - `MediaRecorder` upload → recording vault with Rule 6/7 checks.
  - Server-enforced Auto-Disposition Modal writing calls + interactions + lead status + follow-up in one transaction.
- **Dec 10 — Reports, AI, polish**
  - Reports (branch / employee / direction / answered-missed-failed / duration / conversion / follow-ups) + CSV / Excel / PDF export.
  - AI pipeline (Groq Whisper → summary + disposition pre-fill + QA score/flags).
  - Twilio driver wired into the hub (Plivo if the account came through).
  - Mobile-friendly employee layout; dashboard polish.
- **Dec 11 — Freeze & submit**
  - **Code freeze at 12:00.** Afternoon: bug bash on the deployed URL across all 4 roles, README, demo video, submission.

### 4.5 Scope Tiers (cut from the bottom when time runs short)
- **Must have (the CS-03 "prototype should include" list):** 4 role dashboards with branch isolation · branches/teams/employees + auto extensions · 2-number telephony config (Super Admin only) · Excel/CSV import, distribution, reassignment · Customer 360 timeline · simulator outbound + inbound-by-extension + cold transfer · auto-recording + recording vault RBAC · mandatory auto-disposition · follow-ups · reports with CSV/Excel/PDF export · one-click demo logins.
- **Should have:** AI transcript → summary/disposition pre-fill + QA score · Twilio driver in the hub · mobile-friendly employee view · Plivo live (if trial obtained).
- **Post-MVP (Dec 12–18):** ARIA AI overflow · live AI co-pilot hints · warm transfer · FCM push · Flutter app.

---

## 5. Post-MVP Roadmap (12 – 18 December 2026): Building the Flutter Mobile App

Once the web MVP is submitted on **11 December**, we have **7 days before the Offline Grand Finale (18 December)** to build the native **Flutter Android/iOS Employee App** — without changing our backend! Because Express already exposes REST APIs + JWT/Bearer Auth + Socket.IO, Flutter plugs right in.

Alongside Flutter, the web platform gains the features deferred from the MVP: **ARIA AI overflow** on the central incoming number, **live AI co-pilot hints**, and **warm transfer**.

### 5.1 Flutter Architecture & Key Packages
- **Folder:** `d:\myconnect\mobile_app\` (separate Flutter project in the same monorepo)
- **Core Packages:**
  - `dio` — REST API client with Bearer token interceptor
  - `socket_io_client` — Real-time incoming call alerts, agent status sync, transfer events
  - `firebase_messaging` + `flutter_local_notifications` — FCM background push notifications for incoming calls & due follow-ups
  - `flutter_webrtc` (or `record` + `audioplayers` + `url_launcher` for native SIM/telephony bridge) — Live softphone audio & call recording capture
  - `provider` / `flutter_riverpod` — Clean state management

### 5.2 Mobile App Screens (Employee-Focused per CS-03 Module D)
1. **Login Screen:** Employee email + password → receives Bearer token + extension badge (e.g., `Ext: 1004 · Chennai Branch`).
2. **Employee Home & KPIs:** Today's calls, connected rate, pending follow-ups, Online/Available toggle.
3. **Assigned Leads & Dialer:** Tap any assigned lead → **1-tap Call** through Central Outgoing Number (or manual dialpad).
4. **Incoming Call Screen (Full-Screen Alert):** Triggered via Socket.IO / FCM when Central Incoming Number routes to their extension → Answer / Reject / Transfer.
5. **In-Call Co-Pilot & Auto-Disposition Sheet:** Live Customer 360 notes + AI talking points; when the call disconnects, the **Disposition Bottom Sheet** slides up automatically to log outcome + schedule next follow-up directly into CRM.
6. **Follow-Up Reminders Tab:** Upcoming & overdue follow-ups with 1-tap redial.

### 5.3 Post-MVP Mobile Sprint (Dec 12 – Dec 17)
- **Dec 12–13:** Flutter project setup, Bearer auth, Employee dashboard, Assigned Leads list & Customer 360 view.
- **Dec 14:** Online Pitch Deck presentation + Socket.IO real-time incoming call screen & softphone dialer.
- **Dec 15–16:** Auto-Disposition bottom sheet, Follow-ups tab, FCM push notifications + Android `.apk` build.
- **Dec 17:** Rehearse full Grand Finale live demo (Laptop Super Admin/Branch Admin + Android Phone Employee App interacting in real time!).

---

## 6. How Useful Is This Platform? (Real-World Impact for OK BOZ)

1. **Eliminates Fragmented Tools:** Replaces disconnected Excel sheets, personal WhatsApp/SIM calling, separate CRM subscriptions, and branch-level PBX bills with **one unified ERP + CRM + Cloud PBX**.
2. **Massive Telephony Cost & Compliance Control:** Using **only 2 central virtual numbers** eliminates per-branch DID/account overhead while keeping **100% centralized carrier billing** under Super Admin control.
3. **Zero Lead Leakage & Cross-Branch Data Security:** Every lead has an owner, every call auto-logs a disposition and follow-up, and strict branch isolation ensures Branch A never sees Branch B's customers or recordings.
4. **Accountability Without Micromanagement:** Employees cannot tamper with or download call recordings (`403`), while Branch Admins and Super Admins get searchable, AI-audited recordings in seconds.
5. **Actionable Leadership Visibility:** Real-time conversion funnels, missed-call alerts, and instant Excel/PDF reports tell management which branch, team, or script is actually closing deals.

---

## 7. How We Stand Unique Apart From Other Teams (Jury-Winning Differentiators)

Most hackathon teams building CS-03 will submit a basic CRUD CRM with static "Simulate Call" buttons. Because we are building on top of **NexusCall's live AI voice engine**, **MY CONNECT** delivers 5 standout innovations that directly solve real telecalling bottlenecks.

> **Delivery timing:** #3 (AI QA) and #4 (dual-mode telephony) plus AI disposition pre-fill ship in the **Dec 11 MVP**; #5 already exists in NexusCall; #1 (ARIA overflow) and the live part of #2 (co-pilot hints) are **Grand Finale (Dec 18)** features. In the Dec 11 video and Dec 14 pitch, present #1 and live co-pilot as roadmap items, not as finished.

1. **Hybrid AI + Human Seamless Overflow ("ARIA Frontline + Human Closers"):**
   - When a customer calls the **1 Central Incoming Number** and all branch employees are busy (or after business hours), calls don't drop as "Missed". **ARIA (our AI Voice Agent)** automatically answers, greets the caller, qualifies their need, and either **live-transfers** to a newly freed employee extension with a 3-line context brief on screen, or books a priority follow-up straight into the branch CRM!
2. **Real-Time AI Call Co-Pilot for Human Employees:**
   - While an employee speaks on a call, our backend feeds context from the Knowledge Base to show **live objection-handling battlecards** (e.g., pricing/discount/competitor rebuttals) and **pre-fills the Auto-Disposition summary & next follow-up date** using Groq LLM the instant the call disconnects — cutting post-call wrap-up time by ~70%.
3. **Automated AI QA & Compliance Guardrails on Restricted Recordings:**
   - Directly elevates Business Rules 5, 6, and 7: since Employees cannot access recordings, an automated **AI QA Auditor** scores every recorded call for script adherence, politeness, DND compliance, and customer frustration (`Negative` sentiment), flagging high-risk calls in the **Admin Recording Vault** so Branch Admins don't have to manually listen to 500 calls a day.
4. **Zero-Failure Dual-Mode Telephony (Virtual Softphone Simulator + Real PSTN):**
   - Judges can test **full live audio calling, extension routing, call transfer, recording playback, and auto-disposition right in the browser** on the deployed URL with zero setup/cost — **and** we retain real Twilio PSTN + Exotel/Plivo webhook adapters to prove live mobile phone ringing on stage!
5. **Cross-Branch Knowledge-Gap Loop (Already Built in NexusCall!):**
   - Whenever a customer asks a policy/pricing question that neither AI nor an employee has an approved answer for, it enters the **Knowledge-Gap Inbox**; once a Branch/Super Admin approves the official answer, every branch's AI Co-Pilot & ARIA agent immediately learns it.

---

## 8. Submission & Live Demo Checklist (Stage 03 – Dec 11)

1. **Public GitHub Repository:** Clean README explaining MY CONNECT architecture, 10 Business Rules enforcement, `.env.example`, and 1-command local start (`npm run dev`).
2. **Live Prototype URL (single origin on Render / Railway / Fly):**
   - **Single origin:** Express serves the built React app *and* `/api` + Socket.IO from one domain. Do **not** split frontend (Vercel) and backend (Render): the session cookie is `SameSite=lax` (cross-site login would silently fail) and Vercel serverless cannot host Socket.IO.
   - HTTPS is required for microphone access (WebRTC / `MediaRecorder`) — the host's TLS covers this.
   - Free tiers sleep (~50 s cold start) and wipe the disk on restart: use a keep-alive ping or a small paid instance, and **re-seed demo data + sample recordings on boot**.
   - Auto-seeded demo database on startup + **1-Click Role Login** buttons on `/login` so judges can test all 4 roles immediately.
   - Default telephony mode set to `Simulator` so any judge can place/receive real browser audio calls without needing verified Twilio/Exotel phone numbers.
   - Repo hygiene before going public: `.env`, `backend/serviceAccountKey.json` and `backend/data/` stay git-ignored; no keys in commits.
3. **3–5 Minute Demo Video Script (Flow to Record):**
   - **0:00 – 0:45:** Problem & MY CONNECT Architecture (1 Central Incoming + 1 Central Outgoing number across multi-branch ERP).
   - **0:45 – 1:30:** **Super Admin** view — Branches overview, Central 2-Number Telephony config (showing Exotel/Plivo/Twilio/Simulator), Extension directory.
   - **1:30 – 2:15:** **Branch Admin** view — Import `.xlsx`/`.csv` leads, auto-generate employee + unique extension, Round-Robin lead distribution.
   - **2:15 – 3:30:** **Employee Softphone** (split screen with the **Customer Phone** page) — Customer dials the Central Incoming Number → routes to Extension `1001` → transfer/hangup → **Auto-Disposition Modal pops up automatically** (AI-pre-filled summary) → refresh the page to show it cannot be skipped → saved to CRM Follow-ups → demonstrate **Employee blocked (`403`) from Recording**.
   - **3:30 – 4:15:** **Branch Admin / Super Admin Recording Vault & AI QA Score** — Play the exact recorded call + show AI QA compliance flags + run the **branch isolation tests** (Chennai admin → Bengaluru data = 404) + export Branch Performance Report in **Excel & PDF**.
   - **4:15 – 4:45:** Roadmap: ARIA AI overflow, live co-pilot, Flutter mobile app (Grand Finale) and the enterprise stack mapping (§3.3).
