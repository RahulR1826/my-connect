# Implementation audit

State of MY CONNECT against CS-03 as of 8 Dec 2026, after Phase 0 (hardening) and Phase 1 (real cloud telephony).

Labels: **DONE** (working and tested here) · **DONE IN CODE, provider verification pending** (built and tested against a fake provider; never run against the real service) · **PARTIAL** · **SIMULATED ONLY** · **NOT STARTED** · **BLOCKED**.

## What was reused, not rewritten

| Existing part | Reused for |
|---|---|
| `telephony/callService.js` (simulator engine, Rules 4–8) | Still the single entry point: `dial()` now sends to the simulator or to Exotel by provider; shared helpers (`prepareOutbound`, `setStatus`, `missCall`, `publish`) are used by both |
| `telephony/hub.js` + Socket.IO | Pushes Exotel call state to the dock (`call:provider`, `call:incoming` with `viaPhone`, `call:connected`, `call:ended`) |
| `calls`, `call_recordings`, `followups`, disposition flow | Exotel calls land in the same tables, the same disposition gate and the same reports |
| `ai/` call intelligence (Groq Whisper + LLM) | Runs on downloaded Exotel recordings through the same `queueAnalysis` |
| `auth` scope filter (Rule 10) | Webhook-created calls get the branch of the agent; all reads stay scoped |
| `telephony_config` (two central numbers, Rules 1–3) | Now also holds encrypted Exotel credentials and webhook health |

## Requirement status

| CS-03 requirement | Status | Notes |
|---|---|---|
| Two central numbers, Super Admin only | DONE | Unchanged; enforced in API and tests |
| Cloud telephony (Exotel / Plivo), outbound | DONE (verified on an Exotel trial account, 8 Dec 2026) | Exotel only. Employee mobile rang first, customer saw the 044 ExoPhone, answered and terminal callbacks applied, 35 s MP3 recording downloaded, transcribed and QA-scored, disposition filed |
| Inbound routing by extension / owner / round robin over Exotel | DONE IN CODE, provider verification pending (formats unverified) | Dial-whom and Passthru formats are not publicly documented; see `telephony/EXOTEL_CAPABILITY_REVIEW.md` |
| Simulator calling (browser to browser) | SIMULATED ONLY | Real voice over WebRTC, no phone network. Labelled "Simulator" in the top bar and settings |
| Call recording | DONE (simulator and Exotel, verified 8 Dec 2026) | Exotel recordings downloaded server-side with retries |
| Mandatory disposition after every call | DONE | Applies to Exotel calls too; not owed when the employee's own phone was not answered |
| Missed call → one follow-up | DONE | Exotel inbound misses go through the same `missCall` |
| Live transfer | DONE (simulator); NOT SUPPORTED (Exotel) | Connect two numbers has no transfer; API returns 409 |
| Branch isolation | DONE | Unchanged |
| Reports and exports | DONE | Exotel calls included |
| AI call review | DONE when `LLM_API_KEY` is set | |
| ARIA / NexusCall voice agent inside the CRM | PARTIAL | Phase 3 CRM link DONE (tested): every finished ARIA call (Twilio phone or browser) is written once into MY CONNECT calls, the matching lead (or a new ai_campaign lead), the lead timeline, follow-ups (confirmed callbacks) and the central DND list (`backend/src/aria/crmBridge.js`, `tests/aria.test.js`). Still separate: ARIA places calls through Twilio, not Exotel; campaign contacts are not yet picked from CRM leads (Phase 4); no inbound overflow (Phase 5) |
| Plivo | NOT STARTED | Shown as "Not implemented"; refused by the API |
| Twilio in the MY CONNECT engine | NOT STARTED | Twilio is only used by the legacy AI studio |
| Flutter mobile apps, FCM push | NOT STARTED | Web app is responsive; employees use their own mobile for live calls |
| S3 storage, MySQL / Redis | NOT STARTED | SQLite + disk (persistent disk on Render). Deliberate: no unrelated technology |

## Phase 0 hardening (DONE)

- Exact-origin CORS; wildcard `*.vercel.app` / ngrok origins removed.
- CSP and security headers; CSRF check on Origin / Sec-Fetch-Site.
- Body limits: 200 kB JSON (12 MB only for voice upload), 64 kB forms; 413 above.
- Uploaded audio must match its declared type by magic bytes.
- Demo accounts cannot change passwords; telephony is locked for them unless `DEMO_ALLOW_TELEPHONY_CHANGES=true`; live calls in demo mode only to `LIVE_CALL_ALLOWLIST`.
- Versioned migrations (`schema_migrations`).
- Provider secrets encrypted at rest (AES-256-GCM) and always masked in the API.

## Known gaps

- One real outbound Exotel call has been verified (trial account). Busy / no-answer / employee-unanswered / hang-up / reconciliation are tested only against the fake Exotel server so far.
- Inbound flow formats need confirmation on a live account.
- Webhooks are authenticated by URL token (Exotel does not sign requests).
- A single server process runs the 60 s reconciliation and recording sweeps; running two instances would duplicate work (safe due to de-duplication, but wasteful).
