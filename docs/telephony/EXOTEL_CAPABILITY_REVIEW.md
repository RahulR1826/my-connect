# Exotel capability review

What MY CONNECT uses from Exotel, where each fact comes from, and what is **not** publicly documented and must be confirmed on a live account or with Exotel support (hello@exotel.com).

Sources were read on 8 Dec 2026 from developer.exotel.com.

## Used and documented

| Capability | How MY CONNECT uses it | Source |
|---|---|---|
| Authentication | HTTP Basic with API key : API token, over HTTPS | https://developer.exotel.com/docs/references/authentication |
| Regions | `api.exotel.com` (Singapore) and `api.in.exotel.com` (Mumbai); chosen as "Region" in settings | https://developer.exotel.com/docs/voice-api/getting-started/authentication |
| Connect two numbers | `POST /v1/Accounts/{sid}/Calls/connect.json`. `From` (the employee's mobile) is rung first; when answered, `To` (the customer) is rung. `CallerId` = central outgoing ExoPhone. Sends `Record=true`, `TimeOut`, `TimeLimit`, `CustomField` (our call id, max 128 chars), `StatusCallback`, `StatusCallbackEvents[0]=terminal`, `[1]=answered`, `StatusCallbackContentType=application/json` | https://developer.exotel.com/docs/voice-v1/api-reference/connect-two-numbers |
| Status callback | Fields used: `CallSid`, `Status` (completed / failed / busy / no-answer), `EventType` (answered / terminal), `ConversationDuration`, `Legs[].Status`, `Legs[].OnCallDuration`, `CustomField`, `RecordingUrl` | https://developer.exotel.com/docs/voice-v1/api-reference/status-callback |
| Call details | `GET /Calls/{sid}.json?details=true` for reconciliation (missed callbacks) and to find a late `RecordingUrl` | https://developer.exotel.com/docs/voice-v1/api-reference/call-details |
| Hang-up | `GET /Calls/{sid}/ActiveLegs`, then `PUT /Calls/{sid}/Legs/{leg}` with `Action=hangup` for each leg | https://developer.exotel.com/api/ (voice v1 legs) |
| Recording download | `RecordingUrl` downloaded server-side with Basic auth, stored on the server disk, played only to admins through our API. The Exotel URL is never sent to the browser | status-callback and call-details pages above |
| Rate limit | 200 requests per minute; HTTP 429 is shown to the employee as "Exotel is busy, try again" | https://developer.exotel.com/api/ |
| Inbound flow applets | Connect applet with a dynamic URL ("dial whom"), followed by a Passthru applet | https://developer.exotel.com/docs/voice-v1/applets/connect, https://developer.exotel.com/docs/voice-v1/applets/passthru |
| Passthru semantics | Passthru branches on the HTTP status of our answer (200 vs 302). We always return 200 | https://developer.exotel.com/docs/voice-v1/applets/passthru |

## Not publicly documented (unverified)

These are implemented as best guesses with switches, and **must be verified on a live account** before claiming inbound works:

1. **Webhook signatures.** Exotel documents no signing scheme. We protect every webhook with a long random token in the URL (compared in constant time) and an optional source-IP allowlist (`EXOTEL_ALLOWED_IPS`).
2. **Connect applet dynamic URL response format.** We answer with the bare phone number as `text/plain` by default. `EXOTEL_DIAL_WHOM_FORMAT=json` switches to a JSON shape (`destination.numbers`, `fetch_after_attempt`). Which one your account's applet accepts must be confirmed.
3. **Re-fetch after a failed attempt** (`fetch_after_attempt`). Our "dial whom" handler is written to be called again after an unanswered attempt and then offers the next employee (up to `EXOTEL_MAX_ROUTE_ATTEMPTS`). If Exotel does not call it again, inbound gets only one attempt.
4. **Passthru parameter names** after Connect. We read `CallSid`, `DialCallStatus` (falling back to `Status`), `DialWhomNumber` and `DialCallDuration` (falling back to `ConversationDuration`). On the dial-whom request we read `CallSid`, `CallFrom` (or `From`) and `digits` (or `Digits`). These names come from Exotel examples, not a formal schema.
5. **Extension (IVR digits) parameter.** We read `digits` from a Gather applet placed before Connect. Name to be confirmed.

## Not used / not supported with Exotel in this build

| Feature | Status |
|---|---|
| Live call transfer between employees | Not supported with Connect two numbers. The API returns 409 `PROVIDER_CAPABILITY`; the button is hidden on Exotel calls |
| Mute from the web app | Not possible: audio is on the employee's mobile, not in the browser |
| Browser (WebRTC) calling through Exotel | Exotel has an IP-PSTN/WebRTC product (https://developer.exotel.com/docs/ip-pstn-webrtc/overview); not integrated |
| AgentStream (raw audio to an AI voice bot) | Documented (https://developer.exotel.com/docs/agentstream/overview: linear16 PCM, 8/16/24 kHz, events connected/start/media/dtmf/mark/stop/clear). Not integrated yet; this is the path for ARIA on real calls (Phase 3+) |
| SMS, campaigns API, number purchase | Not used |
