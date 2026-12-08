# MY CONNECT: complete project brief for an outside reviewer

This document gives an outside reviewer (for example ChatGPT) everything needed to judge the project. It covers:

- what the company asked for;
- what we built and how it works;
- what is real and what is simulated;
- what is finished, partly done or not done;
- the open decisions.

It was written from the actual code on 8 December 2026, not from plans. Where the code and our earlier plan disagree, the code wins, and the difference is called out.

> **Reviewer, please answer at the end:** the questions in section 17.

---

## 1. Context

| | |
|---|---|
| Event | Innovex hackathon, challenge **CS-03: Enterprise Telecalling ERP & CRM Platform ("MY CONNECT")** |
| Sponsor | OK BOZ |
| Team | ATMEN, leader Rahul R |
| Stage 03: MVP submission (online) | **11 Dec 2026**: public GitHub repo URL, live prototype URL, demo video URL |
| Stage 04: online pitch deck | 14 Dec 2026 |
| Stage 05: Grand Finale (offline, Sri Eshwar College of Engineering) | 18 Dec 2026 |
| Repo | https://github.com/RahulR1826/my-connect (branch `main`) |
| Live URL | Not deployed yet. Planned on Render (Docker and a persistent disk). |
| Starting point | An earlier team project, **NexusCall** (an AI voice telecaller using Twilio and Groq). About 80% of MY CONNECT is new code on top of it. |

---

## 2. The problem statement (what the company asked for)

> Source: our requirement matrix, which restates the CS-03 brief. The original PDF is not in the repo; if you have it, paste it as well and treat it as the authority.

**Goal:** an enterprise telecalling platform for a multi-branch company:

- one central telephony account and two central numbers for the whole organisation;
- every employee on their own login and extension;
- a CRM that every call outcome is saved into;
- role-based panels and reports.

**Suggested tech stack in the brief:** MERN stack or Python.

### 2.1 Required modules (A to G)

| Module | What the brief asks for |
|---|---|
| **A. Super Admin panel** | Organisation-wide dashboard; create and manage branches, employees and permissions; central telephony and the 2 virtual numbers; extensions; global CRM; authorised recordings; consolidated reports |
| **B. Branch Admin panel** | Manage branch employees and teams; auto-generate unique extensions; import leads from Excel/CSV; assign, distribute and reassign leads; monitor branch calls and recordings; branch reports and follow-ups |
| **C. Team Leader panel** | Manage team members and their leads; monitor employees' calling; track follow-ups and team performance; monitor conversions and pending tasks |
| **D. Employee web and mobile** | Own login and dashboard; manual and assigned-lead calling; incoming call notifications; customer and lead management; **disposition opens automatically on disconnect**; follow-ups |
| **E. Cloud telephony** | **Exotel / Plivo (and Twilio) integration**; central incoming and outgoing calls; extension calling; automatic recording; incoming routing and transfers; real-time call status |
| **F. CRM** | Central customer database; lead creation and assignment; Excel/CSV import; interaction history; follow-up scheduling; status and conversion tracking |
| **G. Reports and analytics** | Branch-wise and employee-wise performance; incoming/outgoing; answered/missed/failed; duration and conversion; follow-up productivity; **Excel / CSV / PDF export** |

### 2.2 The 10 mandatory business rules

1. Only the Super Admin can manage the central telephony provider account.
2. The organisation keeps only **two central virtual numbers**: one incoming, one outgoing.
3. Branches must NOT have separate telephony accounts or numbers.
4. Every employee must have an individual login and a unique extension.
5. All eligible calls must be recorded automatically.
6. Employees must NOT have access to call recordings.
7. Recording access is restricted to authorised administrators.
8. The call disposition must open automatically after the call disconnects.
9. Call details and follow-ups must be saved in the CRM.
10. Branch-level data must stay isolated and secure.

---

## 3. Our solution in one paragraph

MY CONNECT is a single web application (React front end, Node/Express back end, SQLite database, Socket.IO for real time).

- **Organisation and access:** it models the organisation (branches → teams → people with extensions) and gives each of four roles its own scoped view. A server-side scope filter applies the branch, team or person boundary to every query.
- **Calling hub:** inside the app there is an in-browser softphone for employees and a "customer phone" web page. Calls between them are live, two-way voice (WebRTC); the server routes them through the two central numbers and extensions.
- **After every call:** it is recorded automatically, ends in a mandatory outcome form, and writes the outcome, the timeline entry and any follow-up into the CRM.
- **AI review:** answered calls are transcribed and scored by AI for QA.
- **Reports and dashboards:** reports export as CSV, Excel and PDF, and each role gets its own live dashboard.
- **AI voice agent:** the older NexusCall agent (which calls real phones through Twilio) remains as a Super Admin "AI studio".

---

## 4. Tech stack and architecture

| Layer | Technology |
|---|---|
| Front end | React 19, Vite 6, React Router 7, Recharts (charts), Framer Motion (animation), lucide-react (icons), Axios, socket.io-client. MY CONNECT screens live in `frontend/src/mc/`. |
| Back end | Node.js 24 (ES modules), Express 4, Socket.IO, better-sqlite3, ExcelJS (Excel import and export), PDFKit (PDF reports), multer (recording uploads) |
| Database | SQLite in WAL mode, relational tables with foreign keys and indexes. The schema is applied on every boot with `CREATE TABLE IF NOT EXISTS`; there is no migration tool. |
| Real time | Socket.IO rooms per user, team, branch and organisation. It carries call signalling (ring, accept, hang up), agent presence and live dashboard events. |
| Voice (calling hub) | WebRTC peer-to-peer audio between two browsers. STUN by default; a TURN relay is optional through `TURN_URLS`, `TURN_USERNAME` and `TURN_CREDENTIAL`. |
| Recording | The agent's browser mixes both voices with Web Audio and `MediaRecorder`, then uploads the file to the server after hang-up. Files are stored on disk and streamed only through an authorised route. |
| AI | Groq (OpenAI-compatible API): Whisper `whisper-large-v3-turbo` for transcription and `openai/gpt-oss-20b` as the language model. ElevenLabs is an optional speech-to-text and voice provider. |
| Telephony (AI studio only) | Twilio REST and TwiML `<Gather>` with signature-verified webhooks. An Asterisk ARI stub exists but is not used. |
| Deployment | One Docker container: Express serves the built React app, `/api` and Socket.IO from **one origin**, so cookies and WebSockets work. The `render.yaml` blueprint uses a 1 GB persistent disk at `/data` for the database and recordings, with health check `/api/health`. |
| Tests | Node's built-in test runner: 64 MY CONNECT tests, 116 legacy API tests and one voice test, all passing. They run on temporary databases with simulated providers. |

**Size:** about 6,700 lines of back end and 6,700 lines of front end (hand-written JavaScript/JSX), plus CSS.

```
 Browser (React SPA)  ── HTTPS /api (cookie session) ──►  Express
        │                                                   │
        └── Socket.IO (signalling, presence, live events) ──┤
                                                            ├─ auth/ (sessions, roles, scope filter)
 Agent softphone ◄════ WebRTC audio (peer-to-peer) ════►    ├─ telephony/ (routing, live calls, hub)
 Customer phone page                                        ├─ repositories/ (all SQL, all scoped)
                                                            ├─ reports/ (catalogue, CSV/XLSX/PDF)
                                                            ├─ ai/ (transcribe and QA scoring)
                                                            └─ SQLite file + recordings folder (/data)
```

---

## 5. Roles and what each one sees

| Capability | Super Admin | Branch Admin | Team Leader | Employee |
|---|---|---|---|---|
| Scope of data | All branches (can filter to one) | Own branch | Own team, plus leads they own | Own leads, calls and follow-ups |
| Branches, central telephony | ✔ | ✘ | ✘ | ✘ |
| People and extensions | All | Own branch, plus teams | View own team | ✘ |
| Import and distribute leads | ✔ | ✔ | ✘ | ✘ |
| Assign or reassign leads | ✔ | ✔ | Within team | ✘ |
| Listen to recordings | All | Own branch | ✘ (sees QA score only) | ✘ (403, audited) |
| Reports and exports | All | Branch | Team | Own |
| Audit log | ✔ | Branch | ✘ | ✘ |
| AI studio (voice agent, AI campaigns) | ✔ | ✘ | ✘ | ✘ |

A cross-branch record ID returns **404, not 403**, so records in other branches can't be discovered by guessing IDs.

---

## 6. How a call works (step by step)

### 6.1 Set-up
- The Super Admin sets the provider (currently **"simulator"**), the central incoming and outgoing numbers, and the ring timeout.
- Each person has a unique extension (1001, 1002, …).
- An agent can receive calls only when **all** of these are true:
  - they are marked **Available**;
  - the softphone is open (socket connected);
  - they are not already on a call.

### 6.2 Outbound (click-to-call)
1. The employee opens a lead and presses Call. The server first checks:
   - the lead is in their scope;
   - the lead is not "Do not call";
   - their softphone is online;
   - they have **no pending disposition from an earlier call**. If they do, the call is refused with 409 until it's filled in.
2. The server creates the call row: outbound, using the **central outgoing number**, status ringing.
3. The customer's handset rings, if a `/phone` page is registered with that number. Caller ID shows the central outgoing number.
4. The customer answers. The browsers exchange WebRTC offer and answer through Socket.IO, then audio flows directly between them.
5. Recording starts automatically on the agent's side (both voices mixed).
6. Either side hangs up, or the call times out unanswered and becomes "no answer". The call moves to `awaiting_disposition` and the agent to `wrap_up`.
7. The **disposition form opens automatically and can't be dismissed** (Rule 8). Reloading the page reopens it, and new calls stay blocked until it's saved.
8. Saving the form updates, **in one transaction** (Rule 9): the call, the lead status, the lead timeline, and a follow-up if one was scheduled ("Callback requested" books one; "Do not call again" marks the lead DND).
9. The recording uploads. AI review then runs in the background (section 8.1).

### 6.3 Inbound (customer calls the central incoming number)
1. On `/phone`, the customer dials the central incoming number, optionally followed by an extension.
2. Routing order:
   1. the dialled extension, if that person is routable;
   2. otherwise the **lead's owner** ("sticky agent"), if the caller is a known customer;
   3. otherwise **round-robin**: the available agent in that branch who was offered a call longest ago. Unknown callers go to the whole organisation.
3. The chosen agent's softphone rings (Socket.IO `call:incoming`). If they reject it, the next agent is tried.
4. If nobody answers before the ring timeout, the call is logged **missed** and an **automatic call-back follow-up** is created.
5. Answered calls follow steps 4–9 of the outbound flow.

### 6.4 Transfer
A **cold transfer** to another extension in the same branch is supported. A warm transfer (introducing the caller first) is not.

### 6.5 Supervisors
A live board shows each agent's status (available, ringing, on call, wrap-up, break, offline), and dashboards update live as calls and follow-ups happen.

---

## 7. What is real and what is simulated (important)

| | Real? | Detail |
|---|---|---|
| Two people talking | **Real** | Live two-way voice between two browsers (laptop and phone): real microphones, real speakers. |
| The conversation recording | **Real** | Both voices recorded and stored; admins can play it back. |
| Routing, extensions, transfer, missed calls, outcomes, CRM updates | **Real** | Server logic, covered by tests. |
| The phone network | **Simulated** | No carrier is involved. The customer uses the **`/phone` web page** as their handset, not the dialler on a real phone. |
| Central numbers (+91 44 4000 1000 / 2000) | **Simulated** | Display numbers stored on every call. Dialling them from a real phone reaches nothing. |
| Twilio / Exotel / Plivo in the hub | **Not built** | They appear in the provider dropdown, but choosing one makes calls fail with "not switched on in this build". |
| 5 recordings in the demo data | Sample audio | Prepared WAV files. Calls made on the live site produce real recordings. |
| Across different networks | Needs TURN | Without a TURN relay, some network pairs (for example office Wi-Fi and mobile data) can't connect audio. On the same Wi-Fi it works. |

**Not yet verified by hand:** a full live call with audio on the deployed site. Our test browser had no microphone. Routing and the disposition gate are covered by automated tests; the WebRTC audio path is not.

---

## 8. The AI parts

There are **two separate AI features**. Keep them apart when judging.

### 8.1 AI call review (part of MY CONNECT, automatic after each recorded call)
1. The recording is transcribed by Groq Whisper (`whisper-large-v3-turbo`, temperature 0). Transcripts under 6 words are treated as "no conversation", because Whisper invents "Thank you." on silence.
2. One LLM call (`openai/gpt-oss-20b`, JSON mode, temperature 0.2) returns:
   - a CRM summary;
   - customer sentiment (positive, neutral or negative);
   - a pass, fail or not-applicable verdict on a **7-point QA rubric**:
     - greeting, 10;
     - understood the need, 20;
     - explained clearly, 20;
     - handled objections, 15;
     - agreed a next step, 20;
     - polite close, 5;
     - compliance (no false promises, pressure or ignored opt-outs), 10.
3. **The score is computed by our code from fixed weights, not by the model.** "Not applicable" checks are dropped and the remaining weights rescaled. A compliance failure **caps the score at 40**.
4. Results are role-dependent. The summary and QA feedback are CRM data. The **transcript counts as recording content**, so only admins see it.
5. Without an API key, recordings are kept and marked "Not scored".

**Not done:** the plan said AI would **pre-fill the disposition form** for answered calls. In the code, the suggested outcome is rule-based and only covers unanswered calls (rejected → "Busy", timeout → "No answer"). AI review runs after the recording uploads, which is after the form, so it doesn't pre-fill.

### 8.2 AI voice agent "ARIA" (inherited from NexusCall; Super Admin "AI studio")
This is a different product: an **AI that phones customers by itself** on real phone lines through Twilio (AI campaigns), plus a browser test page (`/ai/voice`).

How a turn works:
1. Twilio calls the customer, and the agent speaks a greeting. Text-to-speech is Twilio `<Say>` with Amazon Polly `Kajal-Neural`, en-IN.
2. Twilio `<Gather input="speech" speechTimeout="auto">` listens and converts the customer's speech to text.
3. Our server sends the conversation, campaign facts and a knowledge base to the LLM. The LLM must return strict JSON: reply, intent, sentiment, stage, objection, next action, callback request, should-end-call and confidence.
4. **Guardrails** reject and retry a reply that:
   - claims something was "sent", "booked" or "scheduled" (the AI can't do those things);
   - pushes a sale when only permission was asked;
   - ends the call while the customer still has a question.

   Retries go to fallback models. If everything fails, a safe fallback line is used.
5. Unknown questions go to a **knowledge-gap inbox**. When an admin approves an answer, the agent uses it from then on.
6. Requested call-backs are validated, read back and scheduled. "Do not call" is respected.

**Does it reply well?** It's a **turn-based** design, not streaming. Each turn waits for Twilio to detect the end of speech and then for the LLM (8-second timeout), so expect a pause of roughly **1–3 seconds** before each reply. Customers can't interrupt it mid-sentence. The guardrails make it **safe** (it won't invent promises), but the quality hasn't been formally measured; earlier live tests were informal. Limits:

- free-tier Groq rate limits (HTTP 429) can cause fallback replies under load;
- a Twilio trial only calls verified numbers and plays a trial notice first;
- it speaks English (en-IN) only.

**Not connected to MY CONNECT:** ARIA doesn't answer the central incoming number, and its campaign contacts are **separate from the MY CONNECT CRM leads**. The planned "ARIA overflow" (AI answers when every agent is busy) and the "live co-pilot hints" for agents were **not built**.

---

## 9. CRM (Module F)

- **Leads:** name, phone, email, company, source (Excel import, CSV import, inbound call, manual), priority (hot, warm or cold), owner, team, branch.
  - **Status pipeline:** New → Contacted → Interested → Follow-up → Converted / Lost / Do-not-call.
  - Status changes are audited.
- **Import:** Excel (.xlsx) or CSV, with a downloadable template.
  - **A dry run shows every problem row before anything is saved:** missing or invalid phone numbers, duplicates.
  - Optional distribution happens during the import.
- **Distribution:** **round-robin** (starting with whoever holds the fewest open leads), **least-loaded**, or manual assignment. Reassignment is available too. The dashboard adds **Auto-assign** for the unassigned queue.
- **Lead detail ("Customer 360"):** details, the full interaction timeline (calls with outcomes, notes, follow-ups, status changes) and a call button.
- **Follow-ups:** scheduled with a purpose. They are pending, completed, missed or cancelled; they're created automatically from missed inbound calls and "Callback requested"; overdue ones are tracked. Views cover today and this week.
- **Do-not-call:** a DND lead can't be dialled (409).
- **Leads board:** kanban by status, with drag-and-drop or a "Move to…" menu.

## 10. ERP (organisation)

- **Branches:** name, code (CHN-01) and city. They hold **no telephony fields**, which is Rule 3 by design.
- **Teams** inside branches, each with a team leader.
- **People:** create users with a role, branch and team. Emails and extensions are unique in the database (Rule 4). Admins can deactivate users and reset passwords.
- **Central telephony (Super Admin only):** a single record with the provider, exactly one incoming and one outgoing number, masked credentials and the ring timeout (Rules 1–2).
- **Audit log:**
  - sign-ins, password changes and resets;
  - branch, team, user and telephony-setting changes;
  - lead creation, assignment, distribution, import and status changes;
  - target changes and report exports;
  - recording plays, blocked recording attempts and transcript views;
  - who, what, when and branch for each.
- **Agent presence:** available, on break or offline, plus automatic states (ringing, on call, wrap-up).

## 11. Dashboards and reports (Module G)

- **Dashboards per role.** All of these are branch-scoped:
  - KPI tiles (calls, answer rate, missed, talk time, conversions, QA average), each compared with the previous period;
  - the call trend by days, weeks or months;
  - target meters and a monthly conversion goal that admins can set;
  - the lead funnel (30 days, 90 days or this year);
  - "going cold" leads, lead sources, this week's follow-ups;
  - team workload with assign and auto-assign;
  - a calls-per-hour heatmap and customer mood;
  - a leaderboard with average QA, a live activity feed, the branch comparison (Super Admin) and the leads board.
- **Reports** (on-screen preview plus **CSV / Excel / PDF** download; every export audited):
  - agent performance, call log, call outcomes, lead pipeline;
  - follow-ups, call quality, branch comparison.
- **CSV formula injection** (cells starting with `=`, `+`, `-`, `@`) is neutralised and covered by a test.

---

## 12. Security and data integrity

**In place**
- **Passwords:** scrypt with a random salt; compared in constant time.
- **Sessions:**
  - a random 32-byte token, stored **only as a SHA-256 hash** in the database;
  - an HttpOnly, SameSite=Lax cookie, marked Secure behind HTTPS;
  - sign-out revokes the session.
- **Sign-in rate limit:** per IP and email (HTTP 429, 15-minute lockout).
- **Authorisation:**
  - every `/api` route needs a session, except health and the **signature-verified** Twilio callbacks;
  - role checks on admin routes;
  - **one scope filter** applied in the data layer to every query (leads, calls, follow-ups, recordings, reports, sockets). It fails closed, and there is no unscoped query function.
- **Recordings:**
  - streamed only after the role and branch checks;
  - employees and team leaders get 403, and the attempt is audited;
  - recording and transcript fields are removed from employee API responses.
- **Disposition gate:** enforced on the server, not just in the UI.
- **Input validation:** whitelisted keys, typed and range-checked values, parameterised SQL throughout.
- **Telephony credentials:** masked when read.
- **Repo hygiene:** `.env`, the database and recordings are git-ignored and Docker-ignored.
- **Tests** cover branch isolation for every role, recording access, the disposition gate and export injection.

**Known weaknesses (honest list)**
- **CORS** also allows any `*.vercel.app` and `*.ngrok` origin with credentials. This is left over from development. SameSite=Lax limits the damage, but it should be narrowed to the app's own origin.
- **No security-headers middleware** (helmet or a content security policy).
- **JSON body limit** of 50 MB, left over from the legacy audio feature.
- **In-memory state:** the rate limiter and live-call state are in memory, which is fine for one instance but not for scaling out (that would need Redis).
- **Storage:** SQLite and a local disk suit a demo and a single server. Production would move to PostgreSQL or MySQL and S3 with signed URLs.
- **No CSRF token.** It relies on SameSite=Lax and JSON content types.
- **No migration tool:** schema changes rely on `CREATE TABLE IF NOT EXISTS`.

---

## 13. Testing and verification status

- `npm test`: **64/64 MY CONNECT tests, 116/116 legacy API tests and the voice test pass.** Areas covered:
  - isolation for every role;
  - outbound flow and the disposition gate;
  - inbound routing, reject fallback, transfer, missed call → follow-up;
  - reload mid-call;
  - DND and softphone guards;
  - recordings access;
  - reports and exports;
  - dashboard widgets and target permissions;
  - the AI scoring pipeline (with mocked providers).
- A production build was run locally on one port with a fresh database. As four roles, all 32 pages loaded without errors, and recordings stream for admins and are blocked for employees.
- **Not verified:**
  - building the Docker image (no Docker on the dev machine);
  - the Render deploy itself;
  - real two-device voice calls across networks;
  - live dashboard updates during a real call;
  - the ARIA agent's live call quality in this session.

---

## 14. Status against the brief

| Requirement | Status | Notes |
|---|---|---|
| A. Super Admin panel | ✅ Done | |
| B. Branch Admin panel | ✅ Done | Includes Excel/CSV import with preview, distribution and auto-assign |
| C. Team Leader panel | ✅ Done | |
| D. Employee **web** | ✅ Done | Softphone, assigned leads, incoming popup, auto-disposition, follow-ups |
| D. Employee **mobile** | ⚠️ Partial | Responsive web works on phones. **No native app; the planned Flutter app isn't started. No PWA manifest or push notifications.** |
| E. Central incoming/outgoing, extensions, routing, transfer, real-time status, auto-recording | ✅ Done (simulated network) | Real voice between browsers; no real carrier |
| E. **Exotel / Plivo / Twilio integration in the hub** | ❌ Not done | Listed in settings but not working. **This is the biggest gap against the brief's wording.** |
| F. CRM | ✅ Done | |
| G. Reports and analytics, CSV/Excel/PDF | ✅ Done | |
| Rules 1–10 | ✅ Enforced on the server and tested | Rule 2 is simulated numbers |
| AI call review (our addition) | ✅ Done | Needs `LLM_API_KEY` |
| AI disposition pre-fill (planned) | ❌ Not done | Rule-based suggestion only, for unanswered calls |
| ARIA overflow, live co-pilot, warm transfer (planned extras) | ❌ Not done | Roadmap |
| Live URL, demo video (submission items) | ⏳ Pending | Due 11 Dec |

---

## 15. The open decision: should we connect Twilio to the calling hub?

**Why the hub is simulated today:**
- the jury can test it free from any browser without verifying numbers;
- a Twilio trial only calls verified numbers, plays a trial notice and includes **one** number (the brief needs two);
- Indian numbers need KYC that takes days;
- Exotel and Plivo need business KYC.

The hub keeps provider-specific code separate from routing, recording and CRM, so a provider can be added later.

**What connecting Twilio would take (about a day):**
- the agent softphone uses the Twilio Voice JavaScript SDK, with short-lived access tokens per extension;
- inbound: the Twilio number's webhook → our routing engine → `<Dial><Client>` to the agent;
- outbound: click-to-call bridges the agent to the customer's real phone, showing the central number;
- recording and status callbacks write into the same tables, so AI review, the disposition gate and reports stay as they are;
- it's chosen in Central telephony; the simulator stays the default.

**Trade-offs:**
- **For:** a real phone rings on stage, and it answers the brief's "cloud telephony integration" wording directly.
- **Against:**
  - about a day taken from the demo video and deck before 11 Dec;
  - trial limits (verified numbers only, trial notice, one number, US caller ID until KYC);
  - a new risk to a working demo;
  - costs per minute.

**Our current leaning:** keep the simulator as the default, which is always demo-able, and add Twilio as a switchable "real phone" option if time allows. Otherwise, present it as the immediate next step with the architecture shown.

---

## 16. Risks before the submission

1. **Deploy not done yet.** Render's starter plan is needed for the persistent disk; on the free plan, data resets on every deploy. Keys must be entered in the dashboard: `LLM_API_KEY`, optionally `ELEVEN_API_KEY`, `TWILIO_*` and `TURN_*`.
2. **The cross-network call demo** needs a TURN relay, otherwise use the same Wi-Fi.
3. **Free LLM rate limits** during the demo.
4. **"Exotel/Plivo integration" wording in the brief** against our simulated network. This needs a clear explanation in the video and pitch.
5. **No mobile app.** The brief says "Employee Web & Mobile"; we have responsive web only.

---

## 17. Questions for the reviewer

1. Against sections 2.1 and 2.2, **did we build what the company actually asked for?** What would a judge mark as missing or weak?
2. Is a **WebRTC simulator plus a customer-phone page** an acceptable answer to "cloud telephony integration" for a hackathon MVP, or is a real provider (Twilio, Exotel or Plivo) essentially required? Should we spend about a day connecting Twilio before 11 Dec?
3. Is the **mobile** requirement met well enough by a responsive web app, or should we build a PWA or a Flutter app before the finale?
4. Do you see **logic or integrity holes**? Consider the disposition gate, routing, scope filter and transaction boundaries.
5. Which **security weaknesses** in section 12 must be fixed before going public?
6. Is the **AI call review** design (model judges, code scores, compliance cap) sound? Is the AI voice agent's turn-based design good enough to show, or should it stay out of the demo?
7. What should the **3–5 minute demo video** and the **pitch deck** emphasise or avoid?
8. What are the **top 5 things to do in the remaining days**, in order?
