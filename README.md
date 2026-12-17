<div align="center">

# MY CONNECT

**One switchboard for a multi-branch business.** Two central numbers, every employee on their own
extension, every call recorded, and every outcome saved to the CRM before the next call starts.

[![Live demo](https://img.shields.io/badge/Live_demo-myconnect--cnvl.onrender.com-3949d6?style=for-the-badge)](https://myconnect-cnvl.onrender.com)

![Node.js 24](https://img.shields.io/badge/Node.js-24-339933?logo=nodedotjs&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white)
![MySQL 8](https://img.shields.io/badge/MySQL-8-4479a1?logo=mysql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-cache-dc382d?logo=redis&logoColor=white)
![Socket.IO](https://img.shields.io/badge/Socket.IO-live-010101?logo=socketdotio&logoColor=white)
![Flutter](https://img.shields.io/badge/Flutter-app-02569b?logo=flutter&logoColor=white)
![Exotel](https://img.shields.io/badge/Telephony-Exotel-f0a30a)

Built for **Innovex CS-03** (sponsor OK BOZ) by **Team ATMEN**

[Live demo](https://myconnect-cnvl.onrender.com) ·
[Test and demo guide (PDF)](docs/demo/MY_CONNECT_Test_and_Demo_Guide.pdf) ·
[Problem statement](docs/PROBLEM_STATEMENT.md) ·
[Architecture](docs/ARCHITECTURE.md)

<img src="docs/screenshots/landing.png" alt="MY CONNECT home page: the switchboard routes a customer's call from the central number to Priya's extension in Chennai and saves the outcome to the CRM" width="100%">

</div>

## See it move

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/switchboard.gif" alt="The switchboard: a call travels from a central number to an extension, the extension rings, goes live, and the outcome is saved to the CRM" width="100%">
<p><b>The switchboard.</b> A call travels from a central number to an extension, the lamp rings, the call goes live, and the outcome lands in the CRM. The panel leans toward your mouse.</p>
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/live-call.gif" alt="A live call flies from the central lines to the Chennai branch on the 3D map of India and ripples when it lands" width="100%">
<p><b>Live calls on the map.</b> Every real call flies from the central lines to the branch that takes it, and the branch ripples when it lands. The total counts up as it happens.</p>
</td>
</tr>
</table>

> [!TIP]
> **Try it in two tabs.** Sign in on the [live demo](https://myconnect-cnvl.onrender.com/login) as **Arvind Kumar**
> (Super Admin), then open [the customer phone](https://myconnect-cnvl.onrender.com/phone) in a second tab and call
> **+91 44 4000 1000**. Watch the call arrive on the dashboard map. The free server sleeps when idle, so the first
> load can take about a minute.

## What happens on every call

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    participant N as Central number<br/>+91 44 4000 1000
    participant M as MY CONNECT
    actor E as Employee (own extension)
    participant CRM as CRM

    C->>N: Calls the one central number
    N->>M: Provider webhook (Exotel)
    M->>M: Finds the caller, picks the owner,<br/>the extension dialled, or the next free person
    M->>E: Rings the employee (web, mobile app or phone)
    E-->>C: Talks, and the call is recorded automatically
    E->>M: Hangs up
    M->>E: The outcome form opens and cannot be skipped
    E->>M: Outcome, notes and next follow-up
    M->>CRM: Call, lead status, timeline and follow-up<br/>saved in one transaction
    Note over M,CRM: The next call is refused until the outcome is saved
```

Outbound calls work the same way in reverse: the employee clicks **Call**, the customer sees the central
outgoing number **+91 44 4000 2000**, never a branch or personal number.

## Screens

<table>
<tr>
<td width="50%"><img src="docs/screenshots/dashboard.png" alt="Organisation overview dashboard"><br><b>Overview.</b> Key numbers roll into place, the call trend, branch targets, the lead funnel.</td>
<td width="50%"><img src="docs/screenshots/night-dashboard.png" alt="The same dashboard in the night console theme"><br><b>Night console.</b> One switch in the top bar turns the whole app dark, remembered per device.</td>
</tr>
<tr>
<td><img src="docs/screenshots/branch-map.png" alt="3D map of India with the branches sized by calls"><br><b>Branches across India.</b> Tilted 3D map, branches sized by calls, leads, revenue or conversion.</td>
<td><img src="docs/screenshots/leads.png" alt="Leads list"><br><b>Leads.</b> One customer database for every branch, with owner, extension, status and the next follow-up.</td>
</tr>
<tr>
<td><img src="docs/screenshots/lead.png" alt="A lead's page with its interaction history"><br><b>A lead.</b> Every call, note and change on one timeline, and a suggested next step with its reasons.</td>
<td><img src="docs/screenshots/calls.png" alt="Calls list"><br><b>Calls.</b> Every call on the two central numbers, live calls on top, each with its saved outcome.</td>
</tr>
<tr>
<td><img src="docs/screenshots/reports.png" alt="Reports"><br><b>Reports.</b> Branch and employee performance, exported to Excel, CSV or PDF, every download audited.</td>
<td><img src="docs/screenshots/telephony.png" alt="Central telephony settings"><br><b>Central telephony.</b> Only the Super Admin sets the provider and the two central numbers.</td>
</tr>
<tr>
<td><img src="docs/screenshots/signin.png" alt="Sign-in page"><br><b>Sign in.</b> Each person has their own login, created by an administrator.</td>
<td><img src="docs/screenshots/customer-phone.png" alt="The customer phone page"><br><b>Customer phone.</b> A handset in the browser, so anyone can call in without a phone line.</td>
</tr>
</table>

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
- **ARIA**, the AI voice agent: outbound campaigns to CRM leads, overflow for incoming calls when no one is free, and handover to a human.

## Who sees what

```mermaid
flowchart TD
    SA["Super Admin<br/>all branches, telephony, recordings, AI studio"]
    BA["Branch Admin<br/>own branch, its recordings"]
    TL["Team Leader<br/>own team"]
    EM["Employee<br/>own leads, calls and follow-ups<br/>no recordings"]
    SA --> BA --> TL --> EM
```

Every query goes through one branch scope filter that fails closed. A record from another branch answers 404.

<details>
<summary><b>The ten business rules, and how each is enforced</b></summary>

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

</details>

## How it is built

```mermaid
flowchart LR
    subgraph Clients
        W["Web app<br/>React 19 + Vite"]
        P["Flutter app"]
        H["Customer phone<br/>/phone"]
    end
    subgraph Server["Node.js 24 + Express"]
        API["REST API<br/>branch scope on every query"]
        WS["Socket.IO<br/>live calls and presence"]
        AI["AI jobs<br/>transcribe, summarise, QA, ARIA"]
    end
    X["Exotel<br/>two central numbers"]
    DB[("MySQL 8")]
    R[("Redis")]
    S[("S3 bucket<br/>recordings")]
    W & P & H <--> API
    W & H <--> WS
    X <-- webhooks --> API
    API --> DB
    API --> R
    WS --> R
    API --> S
    AI --> DB
```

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

**Online:** [myconnect-cnvl.onrender.com](https://myconnect-cnvl.onrender.com). The step-by-step
[test and demo guide](docs/demo/MY_CONNECT_Test_and_Demo_Guide.pdf) walks through every feature.

**On your machine:**

```powershell
npm run install:all
npm run dev
```

Open http://localhost:3000. With `SEED_SAMPLE_DATA=true` an empty database is seeded with three
branches, teams, people and leads. Every sample account has an address `<name>@myconnect.demo` and starts
with the password `Demo@1234`; change it straight away with
`node --env-file-if-exists=.env scripts/set-password.js` (in `backend/`). `DEMO_MODE=true` additionally
puts one-click logins on the sign-in page for a public demo; it is off unless set, and must stay off in
production.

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

<details>
<summary><b>Honest limits</b></summary>

- **Simulator mode:** the calling hub uses no phone network. The customer is the `/phone` web page.
- **Transfers:** these work in simulator mode. Exotel's click-to-call API has no live transfer, so the app refuses a transfer on Exotel calls rather than faking one.
- **Mobile calling:** the app calls through Exotel only. In simulator mode it sends employees to the web app, because the simulator needs browser audio.
- **Push notifications:** these need a Firebase project. Without one, the app updates only while it is open.
- **ARIA:** campaigns and inbound overflow (over the Exotel Voicebot or ARIA's Twilio number) are tested with simulated providers. They have not yet been run on a live line.
- **Plivo** is not implemented.

The full requirement-by-requirement status is in
[docs/IMPLEMENTATION_AUDIT.md](docs/IMPLEMENTATION_AUDIT.md).

</details>

<details>
<summary><b>Configuration</b></summary>

Copy `backend/.env.example` to `backend/.env`. Everything works without keys except the AI features and
push notifications:

- `LLM_API_KEY` (Groq) switches on call summaries, QA scoring, the copilot and ARIA.
- `DEMO_MODE=false` disables the seed data and demo logins.
- `TELEPHONY_ENCRYPTION_KEY` encrypts the Exotel credentials saved in the app.
- `FCM_SERVICE_ACCOUNT_FILE` switches on push notifications to the mobile app.

Never commit `.env`, `serviceAccountKey.json`, a Firebase service account or anything under `backend/data/`.

</details>

<details>
<summary><b>Deploy</b></summary>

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

</details>

<details>
<summary><b>Security</b></summary>

The security measures are described in [docs/SECURITY.md](docs/SECURITY.md):

- **Passwords and sessions:** passwords are hashed with scrypt. Sessions are hashed, and the cookie is HttpOnly and SameSite. The mobile app uses a bearer token.
- **Request protection:** CSRF origin checks, security headers with a content security policy, and rate limits on sign-in.
- **Provider webhooks:** each webhook carries a secret token.
- **Credentials:** provider credentials are encrypted.
- **Data protection:** one branch scope filter on every query; recording access limited and audited; Do Not Call enforced before every outbound call; retention controls.

</details>

<details>
<summary><b>Tests</b></summary>

```powershell
npm test
```

There are 163 back-end tests, 116 API tests and 9 mobile app tests (`cd mobile; flutter test`). They run
on temporary databases with simulated providers, and never read `.env`, spend API credits or place calls.

</details>

---

<div align="center">

Made by **Team ATMEN** for Innovex CS-03.

</div>
