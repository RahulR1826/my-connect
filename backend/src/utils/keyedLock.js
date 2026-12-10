// Per-key mutual exclusion for async code in this process.
//
// With synchronous SQLite, "check the agent is free, then mark them ringing" could not be interrupted. With an
// async database, two requests can interleave between the check and the write. withLock(key, fn) runs fn only
// after every earlier fn for the same key has settled, so a check and the write that depends on it stay together.
//
// Scope: one Node process. Live simulator calls are held in this process's memory anyway; carrier (Exotel) state
// lives in MySQL and its webhooks are idempotent on CallSid.
const tails = new Map();

/**
 * @template T
 * @param {string} key
 * @param {() => Promise<T> | T} fn
 * @returns {Promise<T>}
 */
export function withLock(key, fn) {
  const prev = tails.get(key) || Promise.resolve();
  const run = prev.then(() => fn());
  const tail = run.then(() => {}, () => {});
  tails.set(key, tail);
  void tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
  return run;
}

/** Test hook: how many keys are currently held or queued. */
export const _lockCount = () => tails.size;
