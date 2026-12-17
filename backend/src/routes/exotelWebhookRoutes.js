// Exotel → MY CONNECT webhooks. Exotel does not sign its requests (developer.exotel.com, "Authentication":
// no signature scheme is documented; it recommends HTTPS and source-IP checks). So every URL carries a
// long random token (?t=…) compared in constant time, and EXOTEL_ALLOWED_IPS can restrict the source IPs.
// These routes need no session: Exotel cannot sign in. Bodies are small (global 200 kB limit).
import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { exotelWebhookToken } from '../repositories/telephonyConfigRepository.js';
import * as exotel from '../telephony/exotel/service.js';
import { handleAriaStatus, overflowReady } from '../aria/exotelTransport.js';
import { getOverflowSettings, overflowDecision } from '../aria/overflow.js';
import { getKillSwitch } from '../aria/campaignCrm.js';
import { recordWebhookReceived } from '../repositories/telephonyConfigRepository.js';
import { publicCallMenu } from '../services/callMenuService.js';
import { logger } from '../utils/logger.js';

const router = Router();

async function tokenOk(given) {
  const expected = (await exotelWebhookToken());
  if (!expected || typeof given !== 'string') return false;
  const a = Buffer.from(given); const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function verify(req, res, next) {
  const ips = String(process.env.EXOTEL_ALLOWED_IPS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (ips.length && !ips.includes(req.ip)) { logger.warn('Exotel webhook refused: source IP not allowed'); return res.status(403).type('text/plain').send('Forbidden'); }
  if (!(await tokenOk(req.query.t))) { logger.warn(`Exotel webhook refused: bad token on ${req.path}`); return res.status(403).type('text/plain').send('Forbidden'); }
  next();
}

// Query and body both carry parameters (GET applets send a query string; status callbacks send JSON).
const params = req => {
  const out = { ...(req.body && typeof req.body === 'object' ? req.body : {}), ...req.query };
  delete out.t;
  for (const [k, v] of Object.entries(out)) if (typeof v === 'string') out[k] = v.replace(/^"(.*)"$/, '$1').slice(0, 2000);
  return out;
};

const safely = fn => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    logger.error(`Exotel webhook ${req.path} failed: ${e.message}`);
    // 200 with no action for bad input we already logged; 500 makes Exotel retry transient failures.
    if (e.status && e.status < 500) res.status(200).type('text/plain').send('');
    else res.status(500).type('text/plain').send('');
  }
};

router.post('/status', verify, async (req, res, next) => {
  const p = params(req);
  if (!String(p.CustomField || '').startsWith('aria:')) return next();
  // ARIA (AI) call placed through AgentStream: the conversation session owns it, not the human call ledger.
  try { (await recordWebhookReceived()); await handleAriaStatus(p); res.status(200).json({ ok: true, aria: true }); }
  catch (e) { res.status(500).type('text/plain').send(''); }
}, safely(async (req, res) => {
  const r = (await exotel.handleStatusCallback(params(req)));
  res.status(200).json({ ok: true, ...r });
}));

/** The overflow rule for this moment: { settings, decide() } or null if it cannot be worked out (fallback: missed call). */
async function overflowCheck() {
  try {
    const [settings, kill] = await Promise.all([getOverflowSettings(), getKillSwitch()]);
    const ready = (await overflowReady(settings.via));
    return { settings, ready, decide: () => overflowDecision({ settings, killOn: kill.on, ready }) };
  } catch (e) { logger.warn(`ARIA overflow check failed, using the missed-call fallback: ${e.message}`); return null; }
}

// Connect applet "dial whom" URL: answers with the employee phone number to ring next. With overflow through
// ARIA's Twilio number, once nobody can take the call it answers with that number instead (no Voicebot needed).
router.all('/dial-whom', verify, safely(async (req, res) => {
  const check = (await overflowCheck());
  const ariaNumber = check?.settings.via === 'twilio_number' && check.ready.number
    ? () => { const d = check.decide(); return d.aria ? check.ready.number : null; } : null;
  const r = (await exotel.dialWhom(params(req), { ariaNumber }));
  if (process.env.EXOTEL_DIAL_WHOM_FORMAT === 'json') {
    // ARIA's number is the last attempt: if it does not answer, the flow goes on to the Passthru (missed call).
    return res.status(200).json(r.number
      ? { fetch_after_attempt: !r.aria, destination: { numbers: [r.number] }, record: true }
      : { fetch_after_attempt: false, destination: { numbers: [] } });
  }
  res.status(200).type('text/plain').send(r.number || '');
}));

// Gather applet (call menu), "configure parameters dynamically by providing a URL": Exotel GETs this at the start of
// the flow and speaks the greeting; the key pressed reaches the Connect applet's dial-whom URL as `digits`.
// Built from the menu saved on Telephony, so a change there applies to the next call. Always a valid reply
// (Exotel allows 5 seconds and needs JSON with gather_prompt): menu off or any error → "please stay on the line".
router.get('/gather', verify, async (req, res) => {
  (await recordWebhookReceived().catch(() => {}));
  let menu = null;
  try { menu = (await publicCallMenu()); } catch (e) { logger.warn(`Call menu unavailable for Exotel: ${e.message}`); }
  if (menu?.enabled) {
    return res.status(200).json({ gather_prompt: { text: menu.greeting }, max_input_digits: 1, finish_on_key: '', input_timeout: 5, repeat_menu: 1 });
  }
  res.status(200).json({ gather_prompt: { text: 'Welcome to MY CONNECT. Please stay on the line while we connect you.' }, max_input_digits: 1, finish_on_key: '', input_timeout: 1, repeat_menu: 0 });
});

// Passthru applet placed after Connect: reports what happened. 200 for a person answered or a missed call
// (flow goes to Hangup or a "we will call you back" greeting); 302 when ARIA takes the call (flow goes to the
// Voicebot / AgentStream applet that streams to /api/telephony/exotel/stream).
router.all('/passthru', verify, async (req, res) => {
  const check = (await overflowCheck());
  // The 302 → Voicebot branch is only for the AgentStream route; the Twilio route was handled in dial-whom.
  const overflow = check && check.settings.via !== 'twilio_number' ? check.decide : null;
  (await safely(async (rq, rs) => {
    const r = (await exotel.passthru(params(rq), { overflow }));
    if (r.outcome === 'overflow') rs.status(302).type('text/plain').send('ARIA');
    else rs.status(200).type('text/plain').send('OK');
  })(req, res));
});

export default router;
