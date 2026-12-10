// Redis: shared cache, shared counters (rate limits) and the Socket.IO adapter for running several API servers.
//
//   REDIS_URL   e.g. redis://127.0.0.1:6379 or rediss://user:pass@host:6380 (TLS). Unset: in-process memory,
//               which is correct for a single server (the demo and the tests).
//   REDIS_PREFIX  key prefix, default 'myconnect:'
//
// Redis is an accelerator, never the source of truth: MySQL holds every record. If Redis is unreachable at
// start-up the app logs it and carries on in memory mode; if it drops later, cache reads miss and fall back to
// MySQL, and rate-limit counters fail open for that request (logged) rather than locking everyone out.
import { logger } from '../utils/logger.js';

const prefix = () => process.env.REDIS_PREFIX || 'myconnect:';
let client = null;
let mode = 'memory';

// ── memory fallback ──
const mem = new Map(); // key -> { value, until }
const memGet = k => { const e = mem.get(k); if (!e) return undefined; if (e.until && e.until < Date.now()) { mem.delete(k); return undefined; } return e.value; };
const memSet = (k, value, ttlSec) => mem.set(k, { value, until: ttlSec ? Date.now() + ttlSec * 1000 : 0 });
const sweep = setInterval(() => { const now = Date.now(); for (const [k, e] of mem) if (e.until && e.until < now) mem.delete(k); }, 60000);
sweep.unref?.();

/** Connects when REDIS_URL is set. Safe to call more than once. */
export async function initRedis() {
  if (client || !process.env.REDIS_URL) return mode;
  try {
    const { createClient } = await import('redis');
    const c = createClient({ url: process.env.REDIS_URL, socket: { reconnectStrategy: n => Math.min(n * 200, 5000), connectTimeout: 5000 } });
    c.on('error', e => logger.warn(`Redis: ${e.message}`));
    await c.connect();
    client = c; mode = 'redis';
    logger.info('Redis connected: shared cache, rate limits and real-time events across servers');
  } catch (e) {
    logger.warn(`Redis unavailable (${e.message}); using in-process memory instead`);
  }
  return mode;
}

export const cacheMode = () => mode;
const live = () => client && client.isReady;

// ── cache ──
export async function cacheGet(key) {
  const k = prefix() + key;
  if (!live()) return memGet(k);
  try { const v = await client.get(k); return v == null ? undefined : JSON.parse(v); }
  catch (e) { logger.warn(`Redis get failed: ${e.message}`); return undefined; }
}

export async function cacheSet(key, value, ttlSec = 60) {
  const k = prefix() + key;
  if (!live()) { memSet(k, value, ttlSec); return; }
  try { await client.set(k, JSON.stringify(value), { EX: ttlSec }); } catch (e) { logger.warn(`Redis set failed: ${e.message}`); }
}

export async function cacheDel(key) {
  const k = prefix() + key;
  mem.delete(k);
  if (!live()) return;
  try { await client.del(k); } catch (e) { logger.warn(`Redis del failed: ${e.message}`); }
}

/** Read-through cache: the value under `key`, or `load()`'s result stored for ttlSec. `undefined` is not cached. */
export async function cached(key, ttlSec, load) {
  const hit = await cacheGet(key);
  if (hit !== undefined) return hit;
  const value = await load();
  if (value !== undefined) await cacheSet(key, value, ttlSec);
  return value;
}

// ── counters (rate limits) ──
/** Adds one to a counter that resets windowSec after its first hit. Returns the new count. */
export async function hit(key, windowSec) {
  const k = prefix() + 'rl:' + key;
  if (live()) {
    try {
      const n = await client.incr(k);
      if (n === 1) await client.expire(k, windowSec);
      return n;
    } catch (e) { logger.warn(`Redis rate-limit counter failed (allowing the request): ${e.message}`); return 0; }
  }
  const n = (memGet(k) || 0) + 1;
  const e = mem.get(k);
  mem.set(k, { value: n, until: e && e.until > Date.now() ? e.until : Date.now() + windowSec * 1000 });
  return n;
}

/** The counter's current value (0 when absent). */
export async function hits(key) {
  const k = prefix() + 'rl:' + key;
  if (live()) { try { return Number(await client.get(k)) || 0; } catch { return 0; } }
  return memGet(k) || 0;
}

export async function resetHits(key) {
  const k = prefix() + 'rl:' + key;
  mem.delete(k);
  if (live()) { try { await client.del(k); } catch { /* expires anyway */ } }
}

// ── Socket.IO ──
/** With Redis, events emitted on one server reach sockets connected to every server. */
export async function attachSocketAdapter(io) {
  if (!live()) return false;
  try {
    const { createAdapter } = await import('@socket.io/redis-adapter');
    const pub = client.duplicate(); const sub = client.duplicate();
    pub.on('error', e => logger.warn(`Redis pub: ${e.message}`)); sub.on('error', e => logger.warn(`Redis sub: ${e.message}`));
    await Promise.all([pub.connect(), sub.connect()]);
    io.adapter(createAdapter(pub, sub, { key: prefix() + 'socket.io' }));
    logger.info('Socket.IO events shared across servers through Redis');
    return true;
  } catch (e) {
    logger.warn(`Socket.IO Redis adapter not attached (${e.message}); events stay on this server`);
    return false;
  }
}

export async function closeRedis() {
  const c = client; client = null; mode = 'memory';
  if (c) { try { await c.quit(); } catch { /* closing anyway */ } }
}

/** Tests only. */
export function _resetMemory() { mem.clear(); }
