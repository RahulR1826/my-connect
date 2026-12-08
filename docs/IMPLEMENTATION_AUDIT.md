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
| AI call review | DONE when `LLM_API_KEY` is set | Extended in Phase 6, see below |
| Smart lead intelligence and workload-aware distribution (Phase 7) | DONE IN CODE (tested, `tests/lead-intelligence.test.js`) | **Suggestions:** every open lead gets a suggested priority, an urgency, a next action and the reasons behind them, each with its points. The rules cover the last call outcome, unanswered calls in a row, customer mood on recent reviewed calls, overdue or due follow-ups, lead freshness, inbound source and deal size. The rules are in `ai/leadIntelligence.js` (`lead-rules-v1`). The score is a points total, labelled as not a probability of buying; no ML model was trained and no accuracy is claimed. Confidence says how much history there is. Nothing changes until someone accepts the suggestion, or keeps their own priority with a reason. Every decision goes to `lead_priority_decisions`, the lead timeline and the audit log. A stats endpoint shows how often suggestions are accepted and how each suggested band turned out over 90 days (that is how they get measured). The lead page shows the card, and the Leads page has a Priority suggestions list. **Distribution:** a new optional `workload` strategy sits next to round-robin and least-loaded, which are unchanged. It weighs open leads, overdue and soon-due follow-ups, hot leads held, live status (working now, on a break or offline) and earlier conversations with the customer. Fairness limits are a most-open-leads cap and a cap on how far above an even share one batch can go, both set per run. It covers active employees only, in the admin's branch, and only the team leader's own team. Admins see a preview with the reason for each assignment and the before and after workload range before anything is assigned. Writes are conditional on the lead's owner not having changed (no double assignment), the current owner is kept when re-running, and the audit entry records the workload balance. Not implemented: language or skill tags (MY CONNECT does not record them yet), saved per-branch fairness settings (they are set per run), and a live race test between two server processes (the conditional write is tested directly) |
| AI call wrap-up copilot and advanced QA (Phase 6) | DONE IN CODE (tested with a stubbed model, `tests/copilot-qa.test.js`); live quality depends on the LLM key | **Copilot:** after a human call's recording is reviewed, the disposition form shows the AI's suggested outcome, the lead status that would follow (worked out by the CRM rule, not the model), intent, objections, next step, a follow-up time and supporting quotes. It also shows the model's own confidence, labelled as an estimate. The employee can use, change or dismiss it. Nothing reaches the call or lead until the employee saves, and the normal disposition rules still apply (a callback still needs a time). How each suggestion was handled is logged on the server (`call_copilot.decision`), compared with what was actually saved. If the model fails, is off or returns invalid output, the form says so in one line and works as before. **QA:** each of the seven checks keeps result, explanation, an evidence quote (checked against the transcript and marked if it is not found) and the model's confidence. The scorer version (`qa-v2/<model>`) and the time scored are also kept. The weights and the compliance cap at 40 are unchanged. Calls the AI could not score are shown as not scored, never zero. **Review:** Super Admin and Branch Admin (own branch) can confirm or change any check. A change needs a reason, and the server recomputes the score. The AI's original score is kept, and every review goes to `qa_score_changes` and the audit log. **ARIA QA:** answered ARIA calls are scored from ARIA's own speaker-labelled transcript (a transcript-only row: no audio, so nothing to play). If Exotel's recording arrives later, it is attached to the same row. **Reports:** the new Call quality page shows people or ARIA: average score, check pass rates, people sorted lowest average first, how many AI suggestions were kept, and calls that need a look. These are compliance misses, low scores, unclear ARIA outcomes and do-not-call requests. **Access:** evidence quotes and transcripts are for administrators only. Employees and team leaders see scores and explanations. The copilot is only for the employee who took the call (and administrators). Not yet checked against real calls: suggestion accuracy and confidence calibration need real calls with the LLM key on |
| ARIA / NexusCall voice agent inside the CRM | PARTIAL | Phase 3 CRM link DONE (tested): every finished ARIA call is written once into MY CONNECT calls, the matching lead, timeline, follow-ups and the central DND list (`aria/crmBridge.js`). ARIA over Exotel AgentStream DONE IN CODE (fake-provider tests); live use waits for Exotel to enable AgentStream on the account. Phase 4 campaigns DONE IN CODE (tested, `tests/campaign-crm.test.js`), see below. Phase 5 inbound overflow DONE IN CODE (tested, `tests/aria-overflow.test.js`), see below |
| ARIA outbound campaigns from CRM leads (Phase 4) | DONE IN CODE, live run pending | Audience picked from CRM leads by branch and status with a dry-run preview; closed, DND, invalid, duplicate and already-queued leads are left out; each contact keeps its lead id. Before every dial: kill switch, calling hours (default 09:00 to 21:00 in the campaign time zone), DND re-check, lead still open, daily limit. Busy and no-answer retried up to the campaign's attempt limit with a gap; answered and failed calls never. Interested outcome becomes a follow-up for the lead owner due within the hour, with ARIA's summary (Exotel Connect cannot live-transfer). Outcome tiles come from the CRM call ledger. Global kill switch pauses all campaigns and hangs up ARIA calls in progress. Campaigns stay Super Admin only. Not yet run as a live controlled campaign: needs AgentStream enabled |
| ARIA inbound overflow (Phase 5) | DONE IN CODE, live run pending | Human routing first (dialled extension, lead owner, available branch employees). Only when nobody answered, the Passthru webhook answers 302 and the Exotel flow sends the caller to the Voicebot (AgentStream) applet, which streams to ARIA. ARIA takes the call only when overflow is on, inside its hours, the kill switch is off, ARIA is ready and under its concurrent-call cap. The ARIA call is linked to the unanswered human call (`calls.parent_call_id`) and the same lead; unknown callers become an `inbound_call` lead in that branch. Unclear outcomes and callers who hang up get one call-back follow-up. If ARIA never connects within 60 s, the normal missed call and follow-up are created. Callers who hang up while ringing are not sent to ARIA. Super Admin turns it on in Central telephony. Not yet tested live: needs AgentStream enabled and the inbound flow built in Exotel (Connect → Passthru → 302 branch Voicebot with the URL shown on the page) |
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
