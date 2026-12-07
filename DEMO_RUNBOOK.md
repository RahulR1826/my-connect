# NexusCall local demo

## Start

In PowerShell:

```powershell
cd D:\myconnect
npm run dev
```

Open http://localhost:3000. On the first run, click Log in and create your workspace owner account with your own email and password. Setup must be done from localhost on this computer. Later, sign in with the same credentials. Keep the terminal and laptop running. No Railway or Vercel deployment is needed. LLM, speech, Twilio and ngrok still require internet.

Set real values in `backend/.env`: LLM_API_KEY, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER, and NGROK_AUTHTOKEN (or a public HTTPS PUBLIC_URL). Use the purchased Twilio number as the caller, not your personal number. Existing ngrok agent configuration is also supported. Restart the backend after changing this file. Never show the credentials to the judges.

`GET http://localhost:5000/api/health` reports configuration; `GET /api/twilio/status` reports ready when credentials and a public URL are configured. These are configuration checks, not proof that a provider accepted the credentials. A successful call verifies the complete connection. Trial recipients must be verified in Twilio.

## Five-minute presentation

1. Dashboard: explain that ARIA qualifies leads and logs outcomes; show the service indicators.
2. Phone Calls: enter your verified phone number, name and company. Click Call now. Answer and wait for the Twilio trial announcement. Use your phone for speaking; the laptop shows the transcript.
3. Try: “What do you do?”, “That's too expensive”, “Are you an AI?”, then “Can your team follow up tomorrow?” ARIA should react briefly and ask one question at a time.
4. End call and wait for the summary. Show sentiment, intent and LLM latency. Latency shown is LLM processing time, not total speech recognition/network/playback latency. The turn-based Twilio Gather pipeline cannot guarantee a 1.5-second end-to-end response.
5. Campaigns: create a draft, import a CSV containing only your own verified test number, review the saved contacts, then click Start calling. Show status changes and the View link to the live call. Pause prevents new calls; Stop also requests hangup.
6. Analytics: show real completed/failed call data and Export CSV. Feedback: save a review and refresh to show persistence.

CSV format (replace the number with your verified test number):

```csv
name,phone,company,role
Your Name,+91XXXXXXXXXX,Demo Company,Founder
```

Quotes, commas within quoted values, CRLF and UTF-8 BOM are supported. Duplicate numbers within a campaign are skipped; invalid rows are reported. The queue calls one contact at a time per campaign, respects the start date/timezone and daily limit, pauses after a dialing error, and never automatically retries a failed recipient. Import additional contacts to continue. Do Not Call requests block future dialing to that number.

After a backend restart, sessions and transcripts are restored from SQLite, campaigns are paused, and live Twilio status is reconciled. Review any interrupted dialing attempt in Twilio before starting another call. The ngrok URL can change after restart; avoid restarting during the demonstration because Twilio's existing webhook URLs do not change.

## Fallbacks

- Twilio unavailable: use Browser Voice Demo at `/live` in Chrome. It uses browser speech recognition and synthesis by default; no ElevenLabs key is required. Allow the microphone. If speech recognition is unsupported or unavailable, type into the chat. Browser speech recognition may still require internet. Set BROWSER_VOICE_ENGINE=elevenlabs only if you choose the optional ElevenLabs path and have a valid key.
- Groq unavailable: deterministic fallback replies cover busy, pricing, existing vendor, information requests, interest and Do Not Call. The indicator reports missing LLM configuration. Fallback summary labels interest as unknown.
- No tunnel: configure ngrok or PUBLIC_URL, restart, and check Tunnel status. Browser demo works without a tunnel.
- Trial error: check the recipient verification, calling permissions and account credit in Twilio. The UI shows the provider error; campaigns pause rather than skip through the entire list.
- Port already in use: stop the older NexusCall terminal with Ctrl+C before starting another copy. Do not kill unrelated processes.

## Validation

```powershell
cd D:\myconnect
npm test
npm run build
```

Tests start their own API on an unused port with a temporary SQLite database and simulated providers. They never place real calls or use `.env` credentials. A real phone/microphone check is separate.

## Scope

Campaign settings, contacts, sessions, call results and reviews are stored locally in `backend/data/voiceiq.db`. Back up this database separately before moving machines. Code backups are in `.backups`. No secrets or existing call records are replaced by the rebuild.

Callback and meeting requests are recorded for the sales team; no calendar event, WhatsApp message or email is sent automatically. Asterisk remains basic dialing control, not an implemented AI media bridge. The primary demo is local and intended for a trusted machine; it has no multi-user account system.

The optional deployed frontend can use `VITE_API_BASE_URL=https://YOUR-TUNNEL/api` at build time. Local Vite remains the primary supported setup.


## Compact knowledge-gap inbox

The source includes the inbox. An older running backend keeps the prior ARIA version until restarted. Do not restart during a live call or presentation. When ready, press Ctrl+C in the backend terminal, then run:

    cd D:\myconnect\backend
    node --env-file=.env src/server.js

Refresh the frontend. Open Campaigns and select your campaign. Questions needing answers captures missing business facts from new campaign-linked Browser Studio or Twilio calls. General demo calls without a campaign are not captured.

Demo: give a campaign product details but no refund policy. Start a new Browser Studio conversation with that campaign and ask about refunds. ARIA should acknowledge the missing fact and flag a question. Enter the correct answer in the campaign inbox and click Approve for future calls. Start another new call with the same campaign and ask again. Existing calls retain their original context.

Only approved answers are supplied to new calls. Edit an approved answer to correct it, or Reopen question to stop supplying it to future calls. Dismissed questions can be reopened. No external messages or calendar bookings are performed by this feature.

Verification: 75 isolated backend checks plus browser voice checks passed. The live LLM before/after approval check and UI approval check passed. Test data is under .tmp, separate from the real database. Source backups are under .backups/knowledge-inbox-1794973049499.


## Automatic callbacks

Restart the backend when there is no live call to activate this feature. The prior running backend is deliberately left untouched during development.

On a real phone call or Browser Studio session with a valid customer number, say: Call me in two minutes. ARIA reads the full date, time and timezone. Say Yes, please to save it. Without this separate confirmation, no callback is scheduled. A browser confirmation also schedules a real phone call. Use only the intended customer's number.

Phone calls now includes Automatic callbacks. You can view the time, cancel it or choose a new exact date/time and timezone. Scheduled callbacks persist after restart, run independently of paused campaign queues and use the latest saved campaign knowledge. Due callbacks are checked every 1.5 seconds. They wait while that number has an active call. The backend and public HTTPS tunnel must remain running; Twilio must be ready and the recipient must be callable by your account.

Vague requests (tomorrow afternoon; tomorrow at three without AM/PM) require clarification. Relative times and tomorrow/weekday dates are resolved on the server in the selected timezone. Missing/ambiguous daylight-saving times require a different time.

The worker respects Do Not Call. Calls more than 15 minutes overdue are marked missed rather than called unexpectedly. Failed or uncertain dispatches require manual review; there are no automatic retries that might double-call a customer. A callback greeting recalls the requested topic. Completion is recorded from signed Twilio callbacks.

Validation: isolated regression suite, browser voice checks, frontend build and live LLM callback interpretation with a fake Twilio transport. No new real phone calls were placed during development. Pre-change source is backed up under .backups/automatic-callbacks-1794974070627.


## Model recovery and human follow-ups

Restart your manually launched backend to load the latest fixes. Full transcripts remain in SQLite, while a smaller selection of recent messages and relevant older statements is sent to the model to reduce token use. Normal replies stay LLM-generated, with up to three configured Groq models within one turn deadline. Account rate limits can still affect service.

A missing business fact enters the knowledge-gap inbox and ARIA offers to record a callback request from a team member. On customer consent, a request appears under Phone calls > Team follow-up requests. ARIA collects and confirms a preferred time, but human availability must be confirmed by the team. These requests never create automatic AI calls. Mark contacted after your team handles the request.

A provider outage offers the same human-request option rather than asking the customer to repeat indefinitely. Yes Aria / Yes Arya are recognized locally for pending callback confirmations even when the model is unavailable.

DEMO_STOCK_EXAMPLE.txt contains fictional quantities for a presentation. They are not verified live inventory and were not inserted into the live campaign. Replace with confirmed stock before real customer calls.
