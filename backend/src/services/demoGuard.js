// Public-demo safety. With DEMO_MODE on, anyone can sign in with the shared demo accounts, so:
//  - demo accounts cannot change or reset passwords (one visitor could lock everyone else out);
//  - demo accounts cannot change central telephony unless DEMO_ALLOW_TELEPHONY_CHANGES=true;
//  - real carrier calls are placed only between numbers on LIVE_CALL_ALLOWLIST, so a visitor cannot
//    make the organisation's provider account ring strangers or spend credit.
import { DEMO_DOMAIN, demoModeEnabled } from '../db/seed.js';
import { httpError } from '../utils/httpError.js';
import { normalizeNumber } from './twilioService.js';

export const isDemoAccount = email => demoModeEnabled() && String(email || '').toLowerCase().endsWith(`@${DEMO_DOMAIN}`);

export function assertNotDemoAccount(email, what) {
  if (isDemoAccount(email)) throw httpError(403, `${what} is switched off for shared demo accounts`, 'DEMO_RESTRICTED');
}

export function assertTelephonyEditable(user) {
  if (isDemoAccount(user?.email) && process.env.DEMO_ALLOW_TELEPHONY_CHANGES !== 'true') {
    throw httpError(403, 'Central telephony is locked in the public demo. Set it from the server environment or with a non-demo Super Admin.', 'DEMO_RESTRICTED');
  }
}

const allowlist = () => new Set(String(process.env.LIVE_CALL_ALLOWLIST || '').split(',').map(n => normalizeNumber(n.trim())).filter(Boolean));

/** In demo mode a real-carrier call may only connect numbers that the operator has approved for testing. */
// LIVE_CALL_ALLOWLIST is also honoured outside demo mode: while it is set, the sample organisation's
// made-up customer numbers (which may belong to real strangers) can never be dialled by mistake.
export function assertLiveCallAllowed(...numbers) {
  const ok = allowlist();
  if (!demoModeEnabled() && !ok.size) return;
  if (!ok.size) throw httpError(403, 'Real phone calls are switched off in the public demo. The operator can allow test numbers with LIVE_CALL_ALLOWLIST.', 'DEMO_LIVE_CALLS_OFF');
  const blocked = numbers.filter(n => !ok.has(normalizeNumber(String(n || ''))));
  if (blocked.length) throw httpError(403, demoModeEnabled() ? 'In the public demo, real calls can only connect approved test numbers' : 'This number is not on the approved list for live calls (LIVE_CALL_ALLOWLIST)', 'DEMO_NUMBER_NOT_ALLOWED');
}
