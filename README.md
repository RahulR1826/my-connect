# MY CONNECT

Enterprise telecalling ERP and CRM for a multi-branch business. Two central phone numbers serve every
branch; each employee has their own login and extension; every answered call is recorded, summarised
and quality-scored by AI; and nothing an employee does on a call gets lost, because the outcome must be
saved to the CRM before the next call.

Built for Innovex CS-03 (sponsor OK BOZ) by Team ATMEN.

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
| Super Admin | `superadmin` | All branches, central telephony, AI studio |
| Branch Admin, Chennai | `chennai.admin` | Chennai only, including recordings |
| Team Leader, Chennai sales | `chennai.tl` | Own team |
| Employee, Chennai | `priya` (ext 1009) | Own leads, calls and follow-ups |

To make a call without a real phone line, open **/phone** in a second browser window. It is a
customer handset: give it a number, then dial a central number (and optionally an extension) to call in,
or wait for an employee to call it.

## What it does

- **Calling hub.** Click-to-call from any lead, an in-browser softphone (WebRTC audio, Socket.IO
  signalling), incoming call routing (dialled extension, then the lead's owner, then the longest-idle
  person in the branch), cold transfer within a branch, missed-call follow-ups, and a live board for
  supervisors.
- **CRM.** Leads imported from Excel or CSV, assignment, status pipeline, timeline, follow-ups with
  overdue tracking, Do Not Call.
- **ERP.** Branches, teams, people and extensions, central telephony settings, and an audit log of
  every sensitive action.
- **Reports.** Agent performance, call log, outcomes, lead pipeline, follow-ups, call quality and branch
  comparison, previewed on screen and downloaded as CSV, Excel or PDF. Every download is audited.
- **AI call review.** Each recording is transcribed (Groq Whisper) and the language model writes a CRM
  summary, judges the customer's mood and checks the call against a seven-point rubric. The score is
  computed from fixed weights, not by the model, and a compliance miss caps it at 40.

## The ten CS-03 rules

| # | Rule | How it is enforced |
|---|---|---|
| 1 | Only the Super Admin manages telephony | `/api/telephony-config` writes require `super_admin` |
| 2 | Exactly two central numbers | One incoming and one outgoing number, stored once for the organisation |
| 3 | No branch telephony | Branches have no numbers; every call uses the central pair |
| 4 | Unique login and extension | Unique email and extension per person, checked in the database |
| 5 | Automatic recording | The softphone records every answered call and uploads it; there is no off switch |
| 6 | Employees get no recordings | Recording and transcript fields are stripped from their responses; a play attempt returns 403 and is audited |
| 7 | Recordings for administrators only | Super Admin (all) and Branch Admin (own branch); every play is audited |
| 8 | Disposition after hangup | The call ends in `awaiting_disposition`; a form that cannot be dismissed opens and blocks the next call |
| 9 | Call details and follow-ups in the CRM | The disposition updates the lead status, timeline and follow-ups in one transaction |
| 10 | Branch isolation | Every query goes through one scope filter that fails closed; reports and sockets use it too |

## Configuration

Copy `backend/.env.example` to `backend/.env`. Everything works without keys except the AI features:

- `LLM_API_KEY` (Groq) turns on call summaries, QA scoring and the AI studio. Without it, recordings are
  kept and marked "Not scored".
- `DEMO_MODE=false` disables the seed data and demo logins.
- `DATABASE_PATH` and `RECORDINGS_DIR` default to `backend/data/`.
- `NGROK_ENABLED=true` (or `PUBLIC_URL`) is only needed for the Twilio-based AI campaigns.

### Live calls (Exotel)

The calling hub runs in **Simulator** mode by default: real voice between two browsers, no phone network.
To place real phone calls, a Super Admin switches **Central telephony** to **Exotel (live)**; Exotel then
rings the employee's own mobile and connects the customer. This is built and tested against a fake
Exotel server but has not yet been run against a real Exotel account. See
[docs/telephony/EXOTEL_SETUP.md](docs/telephony/EXOTEL_SETUP.md) and
[docs/IMPLEMENTATION_AUDIT.md](docs/IMPLEMENTATION_AUDIT.md) for exactly what works.

Never commit `.env`, `serviceAccountKey.json` or anything under `backend/data/`.

## Deploy

In production the backend serves the built web app, so the app, the API and the real-time socket share
one origin and one HTTPS certificate.

```powershell
npm run build
cd backend
npm start
```

Or use the `Dockerfile` (one container, data in `/data`), or the `render.yaml` blueprint on Render
(Docker runtime with a persistent disk for the database and recordings; add `LLM_API_KEY` in the
dashboard). Call audio between two browsers on different networks (for example a phone on mobile data) needs
a TURN relay: set `TURN_URLS`, `TURN_USERNAME` and `TURN_CREDENTIAL`, and both ends of a call receive
them when they connect. On one network, or on one machine, STUN alone works.

## Architecture

- **Frontend:** React 19, Vite, React Router, socket.io-client, lucide icons. The MY CONNECT screens are
  in `frontend/src/mc/`.
- **Backend:** Node 24, Express, better-sqlite3, Socket.IO, ExcelJS and PDFKit.
  - `backend/src/auth/`: sessions and the branch scope.
  - `backend/src/telephony/`: the live call engine, routing and signalling.
  - `backend/src/repositories/`: data access.
  - `backend/src/reports/`: the report catalogue and exporters.
  - `backend/src/ai/`: call intelligence.
- **AI studio** (Super Admin, under `/ai`): the earlier NexusCall voice agent and Twilio AI campaigns. See
  [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md).

## Tests

```powershell
npm test
```

The suite runs on temporary databases with simulated providers; it never reads `.env`, spends API
credits or places calls. Areas covered:

- Branch isolation for every role.
- The disposition gate.
- Recording access.
- Inbound routing, transfer and missed calls.
- Reports and exports, including CSV formula injection.
- The AI scoring pipeline.
