// Cache and rate-limit counters. Runs in memory mode; with REDIS_URL set it exercises a real Redis instead.
// Run: node --test tests/cache.test.js
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.REDIS_PREFIX = `myconnect_test_${process.pid}:`;
const cache = await import('../src/cache/redis.js');
await cache.initRedis();
after(() => cache.closeRedis());

test('cache: set, get, delete, and values expire', async () => {
  await cache.cacheSet('a', { n: 1 }, 60);
  assert.deepEqual(await cache.cacheGet('a'), { n: 1 });
  await cache.cacheDel('a');
  assert.equal(await cache.cacheGet('a'), undefined);
  await cache.cacheSet('short', 'x', 1);
  await new Promise(r => setTimeout(r, 1100));
  assert.equal(await cache.cacheGet('short'), undefined);
});

test('cached(): loads once, then serves the stored value; undefined is not cached', async () => {
  let loads = 0;
  const load = async () => { loads++; return { at: loads }; };
  assert.deepEqual(await cache.cached('k', 60, load), { at: 1 });
  assert.deepEqual(await cache.cached('k', 60, load), { at: 1 });
  assert.equal(loads, 1);
  let misses = 0;
  await cache.cached('none', 60, async () => { misses++; return undefined; });
  await cache.cached('none', 60, async () => { misses++; return undefined; });
  assert.equal(misses, 2);
});

test('counters count within the window, reset on demand and after the window', async () => {
  assert.equal(await cache.hit('login|x', 60), 1);
  assert.equal(await cache.hit('login|x', 60), 2);
  assert.equal(await cache.hits('login|x'), 2);
  await cache.resetHits('login|x');
  assert.equal(await cache.hits('login|x'), 0);
  await cache.hit('w', 1);
  await new Promise(r => setTimeout(r, 1100));
  assert.equal(await cache.hit('w', 1), 1, 'a new window starts after expiry');
});
