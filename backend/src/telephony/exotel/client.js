// Exotel Voice v1 REST client. Only documented endpoints (developer.exotel.com, read 8 Dec 2026):
//   POST /v1/Accounts/{sid}/Calls/connect          Connect Two Numbers: rings From first, then To
//   GET  /v1/Accounts/{sid}/Calls/{CallSid}        Call details (?details=true adds legs)
//   GET  /v1/Accounts/{sid}/Calls                  Bulk call details (used read-only to test credentials)
//   GET  /v1/Accounts/{sid}/Calls/{CallSid}/ActiveLegs, PUT .../Legs/{LegSid} Action=hangup
// The ".json" suffix asks v1 for JSON. Auth is HTTP Basic with the API key and token.
// Rate limit: 200 requests/minute per account (429). No automatic retry on connect: a retried connect
// could ring a customer twice.

export class ExotelError extends Error {
  constructor(message, { status, code } = {}) { super(message); this.name = 'ExotelError'; this.status = status; this.code = code; }
}

const MAX_RECORDING_BYTES = 40 * 1024 * 1024;

export function createExotelClient(creds, { fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}) {
  const base = `https://${creds.subdomain}/v1/Accounts/${encodeURIComponent(creds.accountSid)}`;
  const authHeader = `Basic ${Buffer.from(`${creds.apiKey}:${creds.apiToken}`).toString('base64')}`;

  async function request(method, path, { form, query } = {}) {
    const url = new URL(base + path);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
    const init = { method, headers: { Authorization: authHeader, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) };
    if (form) {
      const body = new URLSearchParams();
      for (const [k, v] of Object.entries(form)) if (v !== undefined && v !== null && v !== '') body.append(k, String(v));
      init.body = body; init.headers['Content-Type'] = 'application/x-www-form-urlencoded';
    }
    let res;
    try { res = await fetchImpl(url, init); } catch (e) {
      throw new ExotelError(e.name === 'TimeoutError' ? 'Exotel did not respond in time' : 'Could not reach Exotel', { code: 'PROVIDER_UNREACHABLE' });
    }
    const textBody = await res.text();
    let data = null;
    try { data = textBody ? JSON.parse(textBody) : null; } catch { data = null; }
    if (!res.ok) {
      const msg = data?.RestException?.Message || data?.message || `Exotel returned HTTP ${res.status}`;
      const code = res.status === 401 || res.status === 403 ? 'PROVIDER_AUTH' : res.status === 429 ? 'PROVIDER_RATE_LIMITED' : 'PROVIDER_ERROR';
      throw new ExotelError(msg, { status: res.status, code });
    }
    if (!data) throw new ExotelError('Exotel returned a response that is not JSON', { status: res.status, code: 'PROVIDER_BAD_RESPONSE' });
    return data;
  }

  return {
    /** Connect Two Numbers. Returns the Call object (Sid, Status, ...). */
    async connect({ from, to, callerId, statusCallback, customField, timeOut, timeLimit }) {
      const form = {
        From: from, To: to, CallerId: callerId, Record: 'true',
        TimeOut: timeOut, TimeLimit: timeLimit, CustomField: customField,
        StatusCallback: statusCallback,
        StatusCallbackContentType: statusCallback ? 'application/json' : undefined,
        'StatusCallbackEvents[0]': statusCallback ? 'terminal' : undefined,
        'StatusCallbackEvents[1]': statusCallback ? 'answered' : undefined,
      };
      const data = await request('POST', '/Calls/connect.json', { form });
      if (!data.Call?.Sid) throw new ExotelError('Exotel did not return a call id', { code: 'PROVIDER_BAD_RESPONSE' });
      return data.Call;
    },
    /**
     * Connect Voice AI (AgentStream): Exotel calls `from` (the customer) and streams the call audio both ways
     * to `streamUrl` (wss://). developer.exotel.com/docs/agentstream/connect-voice-ai
     */
    async connectStream({ from, callerId, streamUrl, statusCallback, customField, timeLimit }) {
      const form = {
        From: from, CallerId: callerId, StreamUrl: streamUrl, StreamType: 'bidirectional', Record: 'true',
        TimeLimit: timeLimit, CustomField: customField,
        StatusCallback: statusCallback,
        StatusCallbackContentType: statusCallback ? 'application/json' : undefined,
        'StatusCallbackEvents[0]': statusCallback ? 'terminal' : undefined,
        'StatusCallbackEvents[1]': statusCallback ? 'answered' : undefined,
      };
      const data = await request('POST', '/Calls/connect.json', { form });
      if (!data.Call?.Sid) throw new ExotelError('Exotel did not return a call id', { code: 'PROVIDER_BAD_RESPONSE' });
      return data.Call;
    },
    async callDetails(callSid) {
      const data = await request('GET', `/Calls/${encodeURIComponent(callSid)}.json`, { query: { details: 'true' } });
      if (!data.Call) throw new ExotelError('Exotel returned no call details', { code: 'PROVIDER_BAD_RESPONSE' });
      return data.Call;
    },
    async hangup(callSid) {
      const data = await request('GET', `/Calls/${encodeURIComponent(callSid)}/ActiveLegs.json`);
      const legs = [].concat(data?.ActiveLegs || data?.Legs || data?.Call?.Legs || []).map(l => l?.Sid || l?.Leg?.Sid || l?.LegSid || l?.Id).filter(Boolean);
      for (const leg of legs) await request('PUT', `/Calls/${encodeURIComponent(callSid)}/Legs/${encodeURIComponent(leg)}.json`, { form: { Action: 'hangup' } });
      return { legs: legs.length };
    },
    /** Read-only: lists at most one recent call to prove the key, token and account SID are valid. */
    async ping() {
      await request('GET', '/Calls.json', { query: { PageSize: '1' } });
      return true;
    },
    /** Downloads a provider recording. Sends credentials only to Exotel's own hosts. */
    async downloadRecording(recordingUrl) {
      const u = new URL(recordingUrl);
      if (u.protocol !== 'https:') throw new ExotelError('Recording URL must be HTTPS', { code: 'RECORDING_URL_INVALID' });
      const headers = /(^|\.)exotel\.(com|in)$/.test(u.hostname) ? { Authorization: authHeader } : {};
      let res;
      try { res = await fetchImpl(u, { headers, signal: AbortSignal.timeout(60000) }); } catch {
        throw new ExotelError('Could not download the recording', { code: 'RECORDING_UNREACHABLE' });
      }
      if (!res.ok) throw new ExotelError(`Recording download failed (HTTP ${res.status})`, { status: res.status, code: 'RECORDING_HTTP' });
      const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length) throw new ExotelError('The recording was empty', { code: 'RECORDING_EMPTY' });
      if (buf.length > MAX_RECORDING_BYTES) throw new ExotelError('The recording is larger than 40 MB', { code: 'RECORDING_TOO_LARGE' });
      return { buffer: buf, contentType: type };
    },
  };
}
