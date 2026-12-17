# MY CONNECT: progress report

Team ATMEN, Innovex CS-03 (sponsored by OK BOZ): Enterprise Telecalling ERP & CRM Platform.
Updated 17 Dec 2026, the day before the final (18 Dec, one on one against one other team).

- Team: Rahul R (leader), Naren Krishna Perumal A, Pranav M, Sakasrajithan S
- Live site: https://myconnect-cnvl.onrender.com (customer phone at `/phone`)
- Code: https://github.com/RahulR1826/my-connect (branch `main`)
- Problem statement: `docs/PROBLEM_STATEMENT.md` is the final authority

## 1. Where things stand

| Area | Status |
|---|---|
| Web app (four roles, branches, CRM, ERP) | Built and live |
| Exotel outgoing calls (Connect Two Numbers) | Verified live on 8 Dec |
| Exotel incoming calls (dial-whom routing) | Verified live on 10 Dec |
| ARIA, the AI voice agent, as overflow | Built and tested; **not yet run on a live Exotel line** |
| Flutter employee app | Built (Android); 9 tests pass |
| Demo logins removed, security tightened | Done 16 Dec, pushed (commit 08c252e) |
| Tests | 172 backend + 116 API + frontend test, all passing |
| Teammate guide PDF and 19-slide deck | Rebuilt 16 Dec |
| Departments (named in the problem statement) | Built 17 Dec: tested, **not yet committed** |
| Notification inbox (bell in the top bar) | Built 17 Dec: tested, **not yet committed** |

## 2. Build history

| Date | Milestone |
|---|---|
| 4 Dec | Baseline project (NexusCall AI telecaller) |
| 7 Dec | MY CONNECT: calling hub, CRM, reports, AI call review, dashboard widgets |
| 8 Dec | Phase 6: AI wrap-up copilot and QA. Phase 7: lead intelligence and workload-aware distribution. Phase 8: Compliance Centre and hardening |
| 8 Dec | First live outgoing Exotel call |
| 10 Dec | Phase 9: Flutter app and mobile push code. Move to MySQL 8, Redis and S3 storage. ARIA over Twilio. Render deploy. Incoming Exotel call verified live |
| 11 Dec | UI: 3D switchboard hero, live 3D branch map, night console theme, motion polish, accessibility fixes |
| 16 Dec | New Exotel account connected; full audit; demo removed and hardening (section 4) |

## 3. What the product does

**Roles and scope.** Super Admin, Branch Admin, Team Leader and Employee. Every query is scoped to the
user's branch and team, so a Chennai admin never sees Coimbatore data.

**Telephony (problem-statement rule: two different central numbers).**
- Central incoming: +91 95138 86363. Central outgoing: +91 44 4011 4613.
- Outgoing: an employee clicks Call; Exotel rings the employee's phone, then the customer, who sees
  the central outgoing number.
- Incoming: routed in this order: dialled extension, then the lead's owner, then the longest-idle
  available person in the branch, then ARIA. Offline people are skipped.
- Only the Super Admin can change the provider and the central numbers.
- A browser simulator and customer phone (`/phone`) for training without a phone line.

**ARIA overflow.** When nobody answers during ARIA's hours (09:00 to 21:00 IST), the call goes to
ARIA, which greets the caller as MY CONNECT, talks with them, and logs the call, transcript and
outcome in the CRM against the lead. Runs over Exotel AgentStream (Voicebot applet) or Twilio.
Built on Groq (LLM and Whisper) and ElevenLabs (speech).

**CRM and ERP.** Leads, call outcomes, follow-ups, recordings, dashboards (funnel, monthly goal, going
cold, sources, workload, heatmap, mood), reports, AI call review and wrap-up, lead scoring,
workload-aware distribution, users, branches and teams.

**Compliance and security.** Do Not Call, consent records, recording retention, audit log,
parameterised SQL, origin checks, content security policy, scrypt passwords, HttpOnly sessions.
We support India's calling and data rules; we do not claim certification.

**Stack.** React 19 + Vite, Node 24 + Express, MySQL 8, Socket.IO, optional Redis and S3, Flutter.
Hosted on Render.

## 4. Done on 16 Dec (pushed, commit 08c252e)

- **Demo removed.** No one-click logins on the sign-in page; demo mode is off unless
  `DEMO_MODE=true`. Sample branches, people and calls still load with `SEED_SAMPLE_DATA=true`.
  Landing and sign-in carry no demo wording.
- **Live-call safety.** Real calls (people and ARIA) reach only numbers in `LIVE_CALL_ALLOWLIST`,
  now also with demo mode off.
- **Telephony lock.** `DEMO_ALLOW_TELEPHONY_CHANGES=false` on Render.
- **Passwords.** 8 to 128 characters with a letter and a number. New script
  `backend/scripts/set-password.js` sets passwords with a hidden prompt and signs out old sessions.
- **Sessions.** End after 24 hours idle; never last more than 7 days.
- **ARIA greeting.** For a customer calling in: no sales pitch, introduces itself for MY CONNECT.
- **Cleanup.** 18 unused old frontend files deleted.
- **Tests.** No longer read the real `.env`; the full run no longer hangs; new `hardening.test.js`.
- **Docs.** README, teammate guide PDF and slide 16 of the deck updated.
- New Exotel account connected; connection check passes; ARIA overflow ready (no missing settings).

## 4a. Done on 17 Dec (closing the problem statement's gaps)

- **Departments.** The Super Admin creates organisation-wide departments (for example Sales,
  Customer support); a Branch Admin can add departments for their own branch only. Each person
  belongs to at most one department, set when they are added or from Manage. People and every report
  except Branch comparison can be filtered by department, and exports say which department they
  cover. A department cannot be closed while people are in it. Branch isolation holds: other
  branches never see a branch's own departments, and member counts only count the viewer's branch.
- **Notification inbox.** A bell in the top bar lists, for each person only: leads assigned to them,
  follow-ups coming due (from 10 minutes before), and missed incoming calls (to the person rung, or
  the branch admins when nobody was). New ones appear live; each is added once; "Mark all as read"
  clears the count; items older than 60 days are removed.
- Both are additive: new tables (`departments`, `notifications`) and one new nullable column
  (`users.department_id`), added automatically on start. No existing rule (routing, assignment,
  follow-ups) changed. 10 new tests, including cross-branch refusals.

## 4b. Done on 17 Dec evening (ARIA fixes and customer memory; not yet pushed)

- **ARIA on calls.** Sounds like a professional telecaller (short, warm, one question at a time).
  "Can you hear me?", "repeat that" and silence get instant fixed replies with no model wait. A
  callback request no longer loops on the date. Twilio calls are recorded and the recording is
  attached to the call. A team follow-up asked for on an ARIA call becomes a follow-up plus a bell
  notification for the owner. 9 tests replay real call transcripts.
- **Customer brief (customer memory).** Every customer has a running three-line brief: what they
  want, problems they told us, what we promised. The AI writes it from the call summaries
  (recording to text with Whisper, then a summary) and the notes, after every call and every note,
  and only sends what is new. Owner, dates, outcomes and follow-ups come straight from the CRM,
  never from the AI. If the AI is unavailable the old brief stays, marked "Last call not added yet",
  and is retried every 2 minutes.
  - Shown on the lead page ("Update now" refreshes it), and in the call panel: while the phone
    rings, while dialling and during the call, so whoever answers already knows the story.
  - ARIA gets the brief too, on outbound and inbound calls. It opens with the last topic and is
    told the brief is history, not business facts, so it cannot invent promises from it.
  - Who can read a brief: whoever can see the lead, plus the person who handled a call with that
    customer in the last 12 hours (so whoever covers can read it without seeing the rest of the lead).
- **On leave, with a backup.** An employee or team leader sets "Leave" with a last day. They are
  offered no calls and cannot set themselves Available. Their customers' calls ring their team
  leader first (the browser phone and Exotel both), then the usual queue, then ARIA. Ownership does
  not change. The brief shows "<name>'s customer, on leave until <date>". Leave ends by itself after
  the last day, or with "End leave"; then a bell notification lists the customers who called meanwhile.
- **Handover.** When a manager moves a customer from one person to another, the new owner gets a
  bell notification, "<customer> is now your customer", linking to the lead and its brief.
- Additive: 7 new nullable columns (`leads.ai_brief*`, `users.leave_from`, `users.leave_until`),
  added automatically on start. The only routing change is "on leave = not routable, backup
  first". The migration lock is now per database (same safety for one database; the test suite's
  parallel databases no longer wait on each other). 10 new tests, plus on-leave routing tests in the
  browser-phone and Exotel suites.

- **Call menu ("Press 1 for Sakas").** The Super Admin sets up to 9 keys on Telephony → Call menu.
  Each key goes to one person or one department, with the words the caller hears; the greeting is
  written from the keys ("Welcome to MY CONNECT. Press 1 for Sakas. Press 2 for Sales. Or stay on
  the line…"). The chosen person, or the department's free person who has waited longest, rings
  first. If they can't pick up (busy, on a break, on leave: their backup), the call goes on as
  before: the customer's own person, anyone free in the branch, then ARIA. Pressing nothing changes
  nothing; four-digit extensions still work. The ringing panel and the call log show "Caller
  pressed 1 for Sakas", also when someone else covers.
  - Customer phone simulator: after pressing Call, the greeting is read out and shown, with the
    labelled keys and "Stay on the line" (after 20 seconds it connects as usual).
  - Exotel: paste the greeting into the IVR (Gather, 1 digit) step before Connect in the call
    flow; Exotel sends the key to MY CONNECT, which rings the right person. Tested against
    recorded Exotel requests, not yet on a live Exotel call.

## 5. To do before the final

| # | Task | Who |
|---|---|---|
| 1 | Restart the local backend so it runs the new code | Team |
| 2 | Run `set-password.js` on the local database and on the Render database | Team (types the password) |
| 3 | On Render, set `DEMO_MODE=false`, `SEED_SAMPLE_DATA=true`, `DEMO_ALLOW_TELEPHONY_CHANGES=false`; redeploy | Team |
| 4 | Commit and push the 17 Dec changes (departments, inbox, ARIA fixes, customer brief, leave) | Team |
| 5 | Exotel: verify both test phones; get a second ExoPhone on the new account for incoming | Team |
| 6 | Exotel flow on the number customers call back: Connect (dial-whom URL), Passthru, Voicebot applet with the AgentStream URL on the 302 branch. Ask Exotel support to enable Voicebot if it is missing | Team |
| 7 | Live rehearsal between 09:00 and 21:00 IST: outbound call, then customer calls back with the employee offline, ARIA answers | Team |
| 8 | Rotate the ngrok token and MySQL password shown in an earlier screenshot | Team |
| 9 | Open the Render site a minute before presenting (the free server sleeps) | Team |

Last test call (16 Dec, 21:28 IST) ended "no answer": neither leg was picked up.

## 6. Known limits (say these honestly if asked)

- ARIA has not yet answered a live Exotel call; it depends on Exotel's Voicebot applet.
- Call transfer works in the simulator only.
- Mobile push, S3, TURN and iOS are not configured; Plivo is not built.
- Single-process server state; dates stored as text; two call ledgers.
- The customer brief needs the AI key (Groq free tier: about 100 requests a day per model). A brief
  is only as good as the call summaries and notes behind it; calls with no summary or notes add nothing.
- Render free plan sleeps after inactivity.

## 7. Deliberately left until after the final

Each is new work that could break a working demo: pipeline board, notification inbox, listen-in on
live calls, MFA, date-column migration, merging the old AI engine's tables and CSS, company
settings, S3, Firebase and iOS.
