// ICE servers for the browser audio link. STUN is enough on one network; across networks
// (a judge's phone on mobile data, the softphone on office Wi-Fi) a TURN relay is needed.
//   TURN_URLS=turn:relay.example.com:3478,turns:relay.example.com:5349
//   TURN_USERNAME=...   TURN_CREDENTIAL=...
// or ICE_SERVERS='[{"urls":"stun:..."},{"urls":"turn:...","username":"...","credential":"..."}]'
// The browser must hold these credentials to use the relay, so use a TURN account meant for
// browser clients (short-lived or quota-limited), never a credential that grants anything else.
import { logger } from '../utils/logger.js';

const list = s => String(s || '').split(',').map(x => x.trim()).filter(Boolean);
let cached;

export function iceServers() {
  if (cached) return cached;
  if (process.env.ICE_SERVERS) {
    try {
      const parsed = JSON.parse(process.env.ICE_SERVERS);
      if (Array.isArray(parsed) && parsed.every(s => s && s.urls)) return (cached = parsed);
      logger.warn('ICE_SERVERS must be a JSON array of { urls, username?, credential? }; using defaults');
    } catch { logger.warn('ICE_SERVERS is not valid JSON; using defaults'); }
  }
  const servers = [{ urls: list(process.env.STUN_URLS).length ? list(process.env.STUN_URLS) : ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  const turn = list(process.env.TURN_URLS);
  if (turn.length) servers.push({ urls: turn, username: process.env.TURN_USERNAME || '', credential: process.env.TURN_CREDENTIAL || '' });
  return (cached = servers);
}

export const hasTurn = () => iceServers().some(s => [].concat(s.urls).some(u => /^turns?:/.test(u)));
export function _resetIce() { cached = undefined; }
