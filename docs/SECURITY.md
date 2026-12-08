# Security

## Sessions and access

- Cookie sessions (HttpOnly). Roles: Super Admin, Branch Admin, Team Leader, Employee.
- Every data query goes through one branch scope filter that fails closed (Rule 10).
- Telephony settings and recordings: Super Admin only (recordings: admins).

## HTTP hardening (`backend/src/middleware/security.js`)

| Control | Setting |
|---|---|
| CORS | Exact origins only: same host, `FRONTEND_URL`, `PUBLIC_APP_URL`, `ALLOWED_ORIGINS`; localhost dev ports outside production |
| CSRF | State-changing requests must come from an allowed `Origin`, or `Sec-Fetch-Site: same-origin`. Exempt: provider webhooks (they authenticate by token) |
| CSP | `default-src 'self'`; scripts self only; `connect-src` self + the app's websocket; `frame-ancestors 'none'` |
| Headers | X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy (microphone self only), COOP, HSTS on HTTPS |
| Body size | JSON 200 kB (12 MB only under `/api/voice/`), forms 64 kB |
| Uploads | Audio recordings checked by magic bytes (WebM, Ogg, MP4, WAV, MP3) |

## Provider secrets

- Saved from the settings page: encrypted with AES-256-GCM, key derived from `TELEPHONY_ENCRYPTION_KEY`. Without the key the server refuses to store secrets.
- Or supplied as `EXOTEL_*` environment variables (never written to the database).
- The API returns only masked values (`••••1234`). Exotel recording URLs are never sent to the browser.
- Webhook URLs carry a random token; compared in constant time. Optional IP allowlist (`EXOTEL_ALLOWED_IPS`).

## Demo mode protections

- Demo accounts cannot change or reset passwords.
- Demo accounts cannot change telephony unless `DEMO_ALLOW_TELEPHONY_CHANGES=true`.
- With `DEMO_MODE=true`, live calls are refused unless both numbers are in `LIVE_CALL_ALLOWLIST`. This stops visitors to a public demo from spending the call balance.

## Audit

Telephony changes, connection tests, user changes and password resets are written to the audit log.
So are recording plays and refusals, transcript views, report and audit exports, QA score changes, and every
Compliance Centre action (Do Not Call additions and removals, consent records, policy changes, retention runs,
alert acknowledgements, ARIA call reviews). Calls stopped by the Do Not Call list are logged with the number masked.
Administrators see their branch's sensitive-access log and can export the audit log as CSV (Compliance → Access log).

## Compliance controls

Do Not Call, consent, recording notice, retention and alerts are described in [OPERATIONS.md](OPERATIONS.md#compliance-controls).

## Never commit

`backend/.env`, `serviceAccountKey.json`, `backend/data/` (database and recordings).
