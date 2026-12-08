# Testing

```powershell
npm test
```

Runs on temporary databases. Never reads `.env`, never spends credits, never places a real call.

| File | Tests | Covers |
|---|---|---|
| `backend/tests/erp.test.js` | MY CONNECT ERP | Branch isolation, Rules 1–3, users, encrypted and masked provider secrets |
| `backend/tests/calling.test.js` | Simulator engine | Dial, answer, transfer, missed calls, dispositions, recordings |
| `backend/tests/reports.test.js` | Reports | Catalogue, scoping, exports |
| `backend/tests/ai.test.js` | Call intelligence | Analysis queue with a fake LLM |
| `backend/tests/exotel.test.js` | Exotel + Phase 0 | See below |
| `backend/tests/api.test.js` | Legacy AI studio | 116 checks |
| `frontend/tests/voice.test.mjs` | Voice helpers | |

Last run (8 Dec 2026): 83 node:test tests pass, 116 legacy checks pass, voice test passes.

## Exotel tests (fake Exotel server)

A fake `fetch` answers exactly as the Exotel docs describe. Verified:

- Switching to Exotel needs complete credentials; secrets are never returned; webhook URLs and the connection test.
- Webhook token required; wrong token refused.
- Outbound: employee mobile required; demo allowlist; the exact Connect request (From, To, CallerId, CustomField, callbacks).
- Status callbacks: answered, terminal, duplicates ignored, out-of-order events safe.
- Outcomes: completed, busy, no answer, employee did not answer (no disposition owed), API 429, hang-up, reconciliation of a lost callback.
- Recordings: download, retry with backoff, failure after 6 attempts, admin-only playback, URL never exposed.
- Inbound: dialled extension, sticky owner, atomic reservation, next employee on retry, completed, missed creates one follow-up.
- Security: headers, CSRF, 413 body limit, audio magic bytes, demo restrictions.

## Manual live checklist (needs a real Exotel account)

First live run: 8 Dec 2026 on an Exotel trial account (Singapore region), local backend through an ngrok tunnel.

1. [x] Test connection on the settings page says Exotel accepted the account. **Verified 8 Dec 2026.**
2. [x] Outbound: employee mobile rings, then the customer; customer sees the outgoing ExoPhone. **Verified 8 Dec 2026.**
3. [x] Dock shows ringing → connected → ended; disposition opens. **Verified 8 Dec 2026.**
4. [ ] Employee rejects their own phone: customer never rings; no disposition owed.
5. [ ] Customer busy / no answer: correct status and disposition suggestion.
6. [ ] Hang up from the dock ends both legs.
7. [x] Recording appears under the call within a few minutes and plays for an admin. **Download, transcription and QA verified 8 Dec 2026; admin playback not yet checked by hand.**
8. [ ] Inbound: call the incoming ExoPhone; the right employee's mobile rings (extension via Gather).
9. [ ] Inbound unanswered: next employee rung; after the last, one follow-up created.
10. [x] Settings page shows "Last webhook" updating. **Verified 8 Dec 2026.**
11. [ ] Turn off the server mid-call, restart: reconciliation closes the call correctly.
