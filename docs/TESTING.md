# Testing

```powershell
npm test
```

Runs against MySQL 8: each test file creates its own throwaway database (`myconnect_test_<file>_<pid>_<random>`)
and drops it at the end; leftovers from a crashed run are removed before and after the suite. The server comes
from `MYSQL_TEST_URL` (a URL with no database name, for an account allowed to create and drop
`myconnect_test_*` databases), read from the environment or from that single line of `backend/.env`; nothing
else in `.env` is read, so tests never spend credits or place a real call.

One-time setup on a local MySQL (as root):

```sql
CREATE USER 'myconnect_test'@'localhost' IDENTIFIED BY 'CHANGE_ME';
GRANT ALL PRIVILEGES ON `myconnect\_test\_%`.* TO 'myconnect_test'@'localhost';
```

| File | Tests | Covers |
|---|---|---|
| `backend/tests/erp.test.js` | MY CONNECT ERP | Branch isolation, Rules 1–3, users, encrypted and masked provider secrets |
| `backend/tests/calling.test.js` | Simulator engine | Dial, answer, transfer, missed calls, dispositions, recordings |
| `backend/tests/reports.test.js` | Reports | Catalogue, scoping, exports |
| `backend/tests/ai.test.js` | Call intelligence | Analysis queue with a fake LLM |
| `backend/tests/exotel.test.js` | Exotel + Phase 0 | See below |
| `backend/tests/aria*.test.js`, `campaign-crm`, `copilot-qa`, `lead-intelligence`, `compliance`, `mobile` | Phases 5–9 | ARIA, AI copilot and QA, lead intelligence, Compliance Centre, mobile API and push |
| `backend/tests/storage.test.js` | Recording storage | Local disk and S3 (in-memory fake S3): save, read, HTTP Range seeking, delete, key validation, encryption and no public ACL |
| `backend/tests/cache.test.js` | Cache and rate limits | Expiry, read-through cache, counters (memory mode; a real Redis when `REDIS_URL` is set) |
| `backend/tests/api.test.js` | Legacy AI studio | 116 checks |
| `frontend/tests/voice.test.mjs` | Voice helpers | |

Last run (10 Dec 2026, MySQL 8.0.42): 155 node:test tests pass, 116 legacy checks pass, voice test passes.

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
