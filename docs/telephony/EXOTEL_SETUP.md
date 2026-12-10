# Exotel setup

Switches MY CONNECT from the built-in simulator to real phone calls over Exotel. Nothing below can be done without a real Exotel account.

## What you need from Exotel

1. A business account with **KYC completed** (Exotel will not place calls before that).
2. **Two ExoPhones** (virtual numbers): one for incoming, one for outgoing caller ID.
3. The **Account SID**, **API key** and **API token** (Exotel dashboard, API settings).
4. Your **region**: Singapore (`api.exotel.com`) or Mumbai (`api.in.exotel.com`).
5. Enough balance for test calls.

## Server settings

| Variable | Purpose |
|---|---|
| `PUBLIC_URL` | The public `https://` address of the app. Webhook URLs are built from it. On Render `RENDER_EXTERNAL_URL` is used if empty. |
| `TELEPHONY_ENCRYPTION_KEY` | 16+ random characters. Needed to save Exotel secrets from the settings page (stored AES-256-GCM encrypted). |
| `EXOTEL_ACCOUNT_SID`, `EXOTEL_API_KEY`, `EXOTEL_API_TOKEN`, `EXOTEL_SUBDOMAIN` | Optional: give the account through the environment instead of the settings page. |
| `EXOTEL_WEBHOOK_TOKEN` | Optional fixed secret for webhook URLs. Generated and stored if empty. |
| `EXOTEL_ALLOWED_IPS` | Optional source-IP allowlist for webhooks. |
| `EXOTEL_DIAL_WHOM_FORMAT` | `text` (default) or `json`. See the capability review. |
| `EXOTEL_MAX_ROUTE_ATTEMPTS` | Employees tried per inbound call (default 3). |
| `LIVE_CALL_ALLOWLIST` | With `DEMO_MODE=true`, live calls only to/from these numbers. Empty = no live calls in demo mode. |
| `DEMO_ALLOW_TELEPHONY_CHANGES` | With `DEMO_MODE=true`, demo accounts can only change telephony when this is `true`. |

## In the app (Super Admin)

1. **Central telephony** page: choose **Exotel (live)**, enter the two ExoPhones as incoming and outgoing numbers, Account SID, API key, API token and region, then **Save**. The switch is refused if the account details are incomplete.
2. Press **Test connection**. It calls Exotel's API with your credentials and reports the answer.
3. Every employee who takes calls must have a **mobile number** (Account page, or People for admins). Exotel rings that phone for every call. Dialling is refused without it (`AGENT_PHONE_MISSING`).
4. The top bar shows **Live: Real calls via Exotel**. In simulator mode it shows **Simulator: No real phone calls**.

## Outbound (click to call)

No Exotel dashboard work is needed. Each call sends its own status callback URL. Flow:

1. The employee clicks Call on a lead.
2. Exotel rings the employee's mobile. The dock says "Your mobile is ringing".
3. The employee answers; Exotel rings the customer, showing the central outgoing ExoPhone.
4. Exotel reports `answered` and `terminal` events to `/api/telephony/exotel/status`.
5. After the call, the recording is downloaded and the mandatory disposition opens.

If the employee does not answer their own phone, the customer is never called, and no disposition is required.

## Inbound (unverified, see capability review)

Create a flow (App) in Exotel and attach it to the incoming ExoPhone:

1. **Greeting** (optional), then **Gather** (optional) to ask for an extension.
2. **Connect** applet: choose a *dynamic URL* and paste the **Connect applet, dynamic "dial whom" URL** from the settings page. Turn recording on.
3. **Passthru** applet after Connect: paste the **Passthru** URL.
4. **Hangup**.

MY CONNECT picks who to ring: the dialled extension, then the lead's owner, then the available employee who has waited longest. An unanswered call creates exactly one call-back follow-up.

## Webhook URLs

They appear on the settings page once `PUBLIC_URL` (or `RENDER_EXTERNAL_URL`) is set. Each contains a secret `?t=` token: do not share them.

```
{PUBLIC_URL}/api/telephony/exotel/status?t=...
{PUBLIC_URL}/api/telephony/exotel/dial-whom?t=...
{PUBLIC_URL}/api/telephony/exotel/passthru?t=...
```

## Going back to the simulator

Choose **Built-in simulator** and save. Saved Exotel details are kept (encrypted) for later.

## ARIA over Twilio (when your Exotel plan has no Voicebot / AgentStream)

People keep calling over Exotel; ARIA uses Twilio. Both write to the same CRM. Super Admin → Central telephony →
"ARIA answers missed calls":

- **ARIA's own calls go out through: Twilio.** AI campaigns and test calls are placed from `TWILIO_PHONE_NUMBER`.
  A Twilio trial account only calls numbers verified in the Twilio console.
- **Missed calls reach ARIA through: ARIA's Twilio number.** No Voicebot applet is needed. When nobody can take an
  inbound call, the Connect applet's dial-whom URL answers with ARIA's Twilio number (the last attempt).
  1. In the Twilio console, set that number's "A call comes in" webhook to the URL shown on the page
     (`https://<your app>/api/twilio/voice`, HTTP POST). Requests are checked with Twilio's signature.
  2. Use `EXOTEL_DIAL_WHOM_FORMAT=json` and keep "If nobody answers" → Passthru in the flow.
  3. On an Exotel trial, Exotel may only dial numbers verified on the Exotel account: verify ARIA's Twilio number.
     A non-Indian Twilio number is an international call for Exotel and may be refused on trial or by plan.
- ARIA's call is linked to the unanswered human call (`parent_call_id`) and the same lead. If ARIA's number does not
  answer either, the caller gets the normal missed call and one call-back follow-up.
