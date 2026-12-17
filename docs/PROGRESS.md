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
| Demo logins removed, security tightened | Done 16 Dec, **not yet committed** |
| Tests | 172 backend + 116 API + frontend test, all passing |
| Teammate guide PDF and 19-slide deck | Rebuilt 16 Dec |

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

## 4. Done on 16 Dec (uncommitted)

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

## 5. To do before the final

| # | Task | Who |
|---|---|---|
| 1 | Restart the local backend so it runs the new code | Team |
| 2 | Run `set-password.js` on the local database and on the Render database | Team (types the password) |
| 3 | On Render, set `DEMO_MODE=false`, `SEED_SAMPLE_DATA=true`, `DEMO_ALLOW_TELEPHONY_CHANGES=false`; redeploy | Team |
| 4 | Commit and push the 16 Dec changes | Team |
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
- Render free plan sleeps after inactivity.

## 7. Deliberately left until after the final

Each is new work that could break a working demo: pipeline board, notification inbox, listen-in on
live calls, MFA, date-column migration, merging the old AI engine's tables and CSS, company
settings, S3, Firebase and iOS.
