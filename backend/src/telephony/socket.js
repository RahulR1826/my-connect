// Socket.IO server.
//   "/"          signed-in staff (session cookie or bearer token): ringing, call state, presence, WebRTC signalling.
//   "/customer"  the Customer phone simulator page (no sign-in; it plays the public caller).
import { Server } from 'socket.io';
import { tokenFromCookieHeader, userFromToken } from '../auth/index.js';
import { allowedOrigin } from '../middleware/security.js';
import { logger } from '../utils/logger.js';
import * as hub from './hub.js';
import * as calls from './callService.js';
import { hasTurn, iceServers } from './ice.js';

const OFFLINE_GRACE_MS = Number(process.env.PRESENCE_GRACE_MS) || 15000;
const offlineTimers = new Map();

/** Reject cross-site WebSocket handshakes (the cookie would otherwise authenticate them). Same rule as HTTP. */
const originAllowed = req => allowedOrigin(req.headers.origin, req.headers.host);

const ack = (cb, payload) => { if (typeof cb === 'function') cb(payload); };
const guard = (cb, fn) => {
  try { ack(cb, fn() ?? { ok: true }); } catch (e) { ack(cb, { ok: false, message: e.status ? e.message : 'Something went wrong', code: e.code }); if (!e.status) logger.error(`[socket] ${e.stack || e.message}`); }
};

export function attachRealtime(httpServer) {
  const io = new Server(httpServer, {
    path: '/socket.io',
    maxHttpBufferSize: 64 * 1024,
    allowRequest: (req, cb) => cb(null, originAllowed(req)),
    serveClient: false,
  });
  hub.setIo(io);

  // ── Staff ──
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token || tokenFromCookieHeader(socket.handshake.headers.cookie);
    const user = userFromToken(token);
    if (!user) return next(new Error('UNAUTHENTICATED'));
    socket.data.user = user;
    next();
  });

  io.on('connection', socket => {
    const user = socket.data.user;
    socket.join(`user:${user.id}`);
    if (user.role === 'super_admin') socket.join('org');
    if (user.role === 'branch_admin' && user.branchId) socket.join(`branch:${user.branchId}`);
    if (user.role === 'team_leader' && user.teamId) socket.join(`team:${user.teamId}`);
    // Phase 9: the mobile app listens for events only. It has no browser audio, so it must not count as a softphone
    // (the simulator would ring a device that cannot answer), and closing the app must not mark the person offline.
    if (socket.handshake.auth?.client === 'mobile') {
      socket.emit('hello', { socketId: socket.id, live: calls.softphoneState(user.id), mobile: true });
      return;
    }
    clearTimeout(offlineTimers.get(user.id));
    offlineTimers.delete(user.id);
    hub.addAgentSocket(user.id, socket.id);
    socket.emit('hello', { socketId: socket.id, live: calls.softphoneState(user.id), iceServers: iceServers() });

    socket.on('call:accept', ({ callId } = {}, cb) => guard(cb, () => calls.agentAccept(user, socket.id, callId)));
    socket.on('call:reject', ({ callId } = {}, cb) => guard(cb, () => calls.agentReject(user, callId)));
    socket.on('call:hangup', ({ callId } = {}, cb) => guard(cb, () => calls.agentHangup(user, callId)));
    socket.on('rtc:signal', msg => { try { calls.relayFromAgent(user, socket.id, msg || {}); } catch { /* ignore malformed */ } });

    socket.on('disconnect', () => {
      const left = hub.removeAgentSocket(user.id, socket.id);
      calls.agentSocketGone(user.id, socket.id, { stillConnected: left > 0 });
      if (!left) {
        offlineTimers.set(user.id, setTimeout(() => {
          offlineTimers.delete(user.id);
          if (!hub.isConnected(user.id)) calls.agentWentOffline(user.id);
        }, OFFLINE_GRACE_MS).unref());
      }
    });
  });

  // ── Customer phone simulator ──
  const customers = io.of('/customer');
  customers.on('connection', socket => {
    socket.emit('rtc:config', { iceServers: iceServers() });
    socket.on('handset:register', (msg = {}, cb) => guard(cb, () => ({ ok: true, handset: calls.registerHandset(socket.id, msg) })));
    socket.on('customer:dial', (msg = {}, cb) => guard(cb, () => ({ ok: true, ...calls.customerDial(socket.id, msg) })));
    socket.on('customer:answer', ({ callId } = {}, cb) => guard(cb, () => calls.customerAnswer(socket.id, callId)));
    socket.on('customer:hangup', ({ callId } = {}, cb) => guard(cb, () => { calls.customerHangup(socket.id, callId); return { ok: true }; }));
    socket.on('rtc:signal', msg => { try { calls.relayFromCustomer(socket.id, msg || {}); } catch { /* ignore malformed */ } });
    socket.on('disconnect', () => calls.handsetGone(socket.id));
  });

  logger.info(`Real-time calling ready (Socket.IO, ${hasTurn() ? 'TURN relay configured' : 'STUN only: calls across different networks may need TURN_URLS'})`);
  return io;
}
