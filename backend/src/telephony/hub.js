// Real-time delivery: which agents are connected, and how to reach them.
// Holds the Socket.IO server once attached; every emit is a no-op before that,
// so repositories and tests can run without a socket server.

let io = null;
const agentSockets = new Map(); // userId -> Set<socketId>

export function setIo(server) { io = server; }
export function getIo() { return io; }

export function addAgentSocket(userId, socketId) {
  if (!agentSockets.has(userId)) agentSockets.set(userId, new Set());
  agentSockets.get(userId).add(socketId);
}

/** Returns how many sockets the user still has open. */
export function removeAgentSocket(userId, socketId) {
  const set = agentSockets.get(userId);
  if (!set) return 0;
  set.delete(socketId);
  if (!set.size) agentSockets.delete(userId);
  return set.size;
}

export const isConnected = userId => (agentSockets.get(userId)?.size || 0) > 0;
export const ownsSocket = (userId, socketId) => Boolean(socketId && agentSockets.get(userId)?.has(socketId));

let userEventListener = null;
/** Phase 9: the push service listens here, so a call that rings a user's screen also reaches their phone. */
export function setUserEventListener(fn) { userEventListener = fn; }
export function toUser(userId, event, data) {
  if (io && userId) io.to(`user:${userId}`).emit(event, data);
  if (userEventListener && userId) { try { userEventListener(userId, event, data); } catch { /* push must never break a call */ } }
}
export function toSocket(socketId, event, data) { if (io && socketId) io.to(socketId).emit(event, data); }
export function toCustomer(socketId, event, data) { if (io && socketId) io.of('/customer').to(socketId).emit(event, data); }

/** Tell the agent's own tabs and everyone supervising them that their status changed. */
export function presence(user) {
  if (!io || !user) return;
  const payload = { userId: user.id, agentStatus: user.agent_status ?? user.agentStatus, branchId: user.branch_id ?? user.branchId ?? null, teamId: user.team_id ?? user.teamId ?? null };
  let target = io.to(`user:${payload.userId}`).to('org');
  if (payload.branchId) target = target.to(`branch:${payload.branchId}`);
  if (payload.teamId) target = target.to(`team:${payload.teamId}`);
  target.emit('presence:update', payload);
}

/** Supervisors get call activity for their scope: super admin (org), branch admin (branch), team leader (team). */
export function callActivity(call) {
  if (!io || !call) return;
  let target = io.to('org');
  if (call.branchId) target = target.to(`branch:${call.branchId}`);
  if (call.teamId) target = target.to(`team:${call.teamId}`);
  target.emit('call:activity', call);
}

/** The AI finished with a call: tell whoever can see it (supervisors and the employee) to refresh. */
export function callAnalysed(call) {
  if (!io || !call) return;
  let target = io.to('org');
  if (call.branchId) target = target.to(`branch:${call.branchId}`);
  if (call.teamId) target = target.to(`team:${call.teamId}`);
  if (call.employeeId) target = target.to(`user:${call.employeeId}`);
  target.emit('call:analysed', { callId: call.id });
}
