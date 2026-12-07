# NexusCall project consolidation

The active project is `D:\myconnect`, containing `frontend` and `backend`. Start it from this root with `npm run dev`.

The original `D:\ai-telecaller-frontend` and `D:\ai-telecaller-backend` folders are preserved unchanged as backups. They are not required to run the active app.

Useful parts integrated:

- Campaign business name, product/service, offer and follow-up contact fields from the separate backend. These persist alongside campaigns and feed ARIA's campaign context and greeting.
- The older product's landing-to-workspace flow, rebuilt as a new responsive landing page and real local owner login.
- Existing React pages, charts and API flows retained where useful, with a new design system and workspace navigation.

The working Twilio engine, signature-validated webhooks, SQLite records, campaign worker, browser voice mode, transcripts, summaries and CSV export remain the active implementation. No old mock metrics or hard-coded contact counts were imported.

Gemini and Supabase code remains in the original backend backup. It has not been activated in the main project because the current working app uses Groq and SQLite. Existing cloud data was not downloaded, modified or migrated. No old `.env`, Git directory, downloaded bundle, dependencies, or CSV contacts were blindly copied over the active app.

## Sign in

The first visit to `/login` offers workspace owner setup. Choose your name, workspace name, email and password. Subsequent visits use the same email and password. Passwords are salted and hashed with scrypt; session cookies are HttpOnly and expire after seven days. Signing out revokes the session. This is one local workspace, not a multi-tenant service or an email identity provider. There is no fake password recovery link.

Back up `backend/data/voiceiq.db` to preserve the owner account along with campaigns and call records. There is no default password and no owner account is seeded in the real database by the test suite.

Public Twilio voice/gather/status callbacks retain signature validation and do not need browser login. Browser call controls and workspace data require the authenticated session.

## Checks

`npm test` uses a temporary database and simulated providers. Browser QA uses a separate temporary API on port 5055 and frontend on port 3002, leaving real accounts and records untouched. The real app uses ports 3000 and 5000.
