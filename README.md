# MY CONNECT

Enterprise telecalling ERP and CRM for a multi-branch business: one central telephony account with two
central numbers for every branch, an individual login and extension for every employee, automatic call
recording, a CRM that every call outcome is saved into, role-based dashboards and reports, and an
employee mobile app.

Built for **Innovex CS-03** (sponsor OK BOZ) by Team ATMEN. The official problem statement is in
[docs/PROBLEM_STATEMENT.md](docs/PROBLEM_STATEMENT.md).

## What is in it

| CS-03 module | What MY CONNECT does |
|---|---|
| **A. Super Admin panel** | Organisation dashboard; branches, teams, people, roles and extensions; **Central telephony** (provider, the two central numbers, encrypted credentials, webhook health); global CRM; recordings; consolidated reports; audit log; Compliance Centre. |
| **B. Branch Admin panel** | Branch people and teams with **auto-generated unique extensions**; **Excel/CSV lead import** with a dry run; assign, distribute (round-robin, least-loaded or workload-aware) and reassign leads; branch calls, recordings, performance, reports and follow-ups. |
| **C. Team Leader panel** | Team members and their leads, live call board and availability, follow-ups, team performance, conversions and pending work. |
| **D. Employee web and mobile** | Own login and dashboard; manual and assigned-lead calling; incoming call alerts; lead and customer management; the **outcome form opens by itself when a call ends** and cannot be skipped; follow-ups. Web app plus a **Flutter app** (`mobile/`). |
| **E. Cloud telephony** | **Exotel**: outgoing calls from the central outgoing number (the employee's mobile rings first, then the customer), incoming calls on the central incoming number routed by extension, lead owner or round robin, automatic recording, live call status over WebSockets. A built-in **simulator** (browser-to-browser voice) for demos without a phone line. |
| **F. CRM** | One customer database, lead creation and assignment, Excel/CSV import, a full interaction timeline (calls, notes, outcomes, follow-ups, status changes), follow-up scheduling, status and conversion tracking, Do Not Call and consent. |
| **G. Reports and analytics** | Branch-wise and employee-wise performance, incoming and outgoing, answered/missed/failed, duration, conversions, follow-up productivity, call quality, AI campaign results; **Excel, CSV and PDF export**, every download audited. |

**Beyond the brief (AI):**

- **Call review.** Every recording is transcribed and summarised for the CRM, then scored against a seven-point QA rubric. Our code computes the score from fixed weights, not the model.
- **Wrap-up copilot.** Suggests the call outcome and next step, quoting evidence from the call. It is advice only; the employee decides.
- **Lead intelligence.** A next-best-action suggestion for each lead.
- **ARIA**, the AI voice agent:
  - outbound campaigns to CRM leads;
  - overflow for incoming calls when no one is free;
  - handover to a human.

## The ten business rules

| # | Rule | How it is enforced |
|---|---|---|
| 1 | Only the Super Admin manages telephony | Telephony settings routes require `super_admin` |
| 2 | Only two central numbers | One incoming and one outgoing number, stored once for the organisation |
| 3 | No branch telephony | Branches have no numbers or accounts; every call uses the central pair |
| 4 | Individual login and unique extension | Unique email and extension per person, enforced by the database; extensions are generated automatically |
| 5 | Automatic recording | Every answered call is recorded (Exotel `Record=true`, or the softphone in simulator mode); there is no off switch |
| 6 | Employees get no recordings | Recording and transcript fields are removed from their API responses; a play attempt returns 403 and is audited |
| 7 | Recordings for authorised administrators only | Super Admin (all branches) and Branch Admin (own branch); every play is audited |
| 8 | Disposition opens after disconnection | The call ends in `awaiting_disposition`; a form that cannot be dismissed opens on web and mobile, and the server refuses the next call until it is saved |
| 9 | Call details and follow-ups saved in the CRM | Saving the outcome updates the call, lead status, timeline and follow-up in one transaction |
| 10 | Branch data isolated and secure | Every query goes through one scope filter that fails closed; reports, sockets, files and AI jobs use it too. A record from another branch answers 404 |

## Technology

| Layer | Used now |
|---|---|
| Web front end | React 19, Vite, React Router, Socket.IO client |
| Mobile | Flutter (Android built; iOS from the same code, needs a Mac to build) |
| Back end | Node.js 24 and Express (the problem statement's suggested MERN stack) |
| Real time | WebSockets (Socket.IO) |
| Telephony | Exotel (Plivo listed, not implemented) |
| Push notifications | Firebase Cloud Messaging (HTTP v1), off until a Firebase project is configured |
| AI | Groq (Whisper transcription, open-weight language model) |
| Database | MySQL 8 (InnoDB, utf8mb4), versioned migrations applied at start-up |
| Cache | Redis: sign-in rate limits, shared cache, Socket.IO events across servers (in-memory fallback for one server) |
| Files (recordings) | Private S3-compatible bucket (AWS S3, MinIO, R2), encrypted at rest; local disk when no bucket is set |
| Hosting | Docker; Render blueprint included (web service + Redis; MySQL and the bucket are external) |

How the pieces fit, and why: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Try it

```powershell
npm run install:all
npm run dev
```

Open http://localhost:3000. With `DEMO_MODE=true` (the default) the database is seeded with three
branches, teams, people and leads, and the sign-in page offers one-click demo logins. Every demo account
uses the password `Demo@1234` and an address `<name>@myconnect.demo`:

| Who | Sign in as | Sees |
|---|---|---|
| Super Admin | `superadmin` | All branches, central telephony, AI studio, Compliance Centre |
| Branch Admin, Chennai | `chennai.admin` | Chennai only, including recordings |
| Team Leader, Chennai sales | `chennai.tl` | Own team |
| Employee, Chennai | `priya` (ext 1009) | Own leads, calls and follow-ups |

**Calling without a phone line:** open **/phone** in a second browser window. It is a customer handset.
Give it a number, then either dial a central number (optionally with an extension) to call in, or wait
for an employee to call it.

**Real phone calls:** a Super Admin switches **Central telephony** to **Exotel**. See
[docs/telephony/EXOTEL_SETUP.md](docs/telephony/EXOTEL_SETUP.md). Outgoing calls and recordings were
verified on an Exotel trial account on 8 December 2026. Incoming calls were verified on 10 December 2026:
a call to the central incoming number, routed by extension, rang the employee's mobile.

**Mobile app:** see [docs/MOBILE.md](docs/MOBILE.md).

## Honest limits

- **Simulator mode:** the calling hub uses no phone network. The customer is the `/phone` web page.
- **Transfers:** these work in simulator mode. Exotel's click-to-call API has no live transfer, so the app refuses a transfer on Exotel calls rather than faking one.
- **Mobile calling:** the app calls through Exotel only. In simulator mode it sends employees to the web app, because the simulator needs browser audio.
- **Push notifications:** these need a Firebase project. Without one, the app updates only while it is open.
- **ARIA:** campaigns and inbound overflow (over the Exotel Voicebot or ARIA's Twilio number) are tested with simulated providers. They have not yet been run on a live line.
- **Plivo** is not implemented.

The full requirement-by-requirement status is in
[docs/IMPLEMENTATION_AUDIT.md](docs/IMPLEMENTATION_AUDIT.md).

## Configuration

Copy `backend/.env.example` to `backend/.env`. Everything works without keys except the AI features and
push notifications:

- `LLM_API_KEY` (Groq) switches on call summaries, QA scoring, the copilot and ARIA.
- `DEMO_MODE=false` disables the seed data and demo logins.
- `TELEPHONY_ENCRYPTION_KEY` encrypts the Exotel credentials saved in the app.
- `FCM_SERVICE_ACCOUNT_FILE` switches on push notifications to the mobile app.

Never commit `.env`, `serviceAccountKey.json`, a Firebase service account or anything under `backend/data/`.

## Deploy

In production, the back end serves the built web app. The app, the API and the WebSocket therefore share
one origin and one HTTPS certificate.

```powershell
npm run build
cd backend
npm start
```

You can also use the `Dockerfile` or the `render.yaml` blueprint. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)
and [docs/OPERATIONS.md](docs/OPERATIONS.md) for backups. Simulator calls between different networks need a
TURN relay (`TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`).

## Security

The security measures are described in [docs/SECURITY.md](docs/SECURITY.md):

- **Passwords and sessions:** passwords are hashed with scrypt. Sessions are hashed, and the cookie is HttpOnly and SameSite. The mobile app uses a bearer token.
- **Request protection:** CSRF origin checks, security headers with a content security policy, and rate limits on sign-in.
- **Provider webhooks:** each webhook carries a secret token.
- **Credentials:** provider credentials are encrypted.
- **Data protection:**
  - one branch scope filter on every query;
  - recording access limited and audited;
  - Do Not Call enforced before every outbound call;
  - retention controls.

## Tests

```powershell
npm test
```

There are 147 back-end tests, 116 API tests and 9 mobile app tests (`cd mobile; flutter test`). They run
on temporary databases with simulated providers, and never read `.env`, spend API credits or place calls.
