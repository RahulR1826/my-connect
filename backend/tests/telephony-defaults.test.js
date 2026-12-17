// The organisation's own numbers and Exotel account come from the server, so nobody retypes them.
// Run: node --test tests/telephony-defaults.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDb.js';

useTestDatabase('tel_defaults');
Object.assign(process.env, {
  FIREBASE_ENABLED: 'false', NGROK_ENABLED: 'false', LLM_API_KEY: '', ELEVEN_API_KEY: '', DEMO_MODE: 'true',
  TELEPHONY_ENCRYPTION_KEY: 'test-key-0123456789abcdef',
  EXOTEL_ACCOUNT_SID: 'acct-envtest', EXOTEL_API_KEY: 'key-env-1234', EXOTEL_API_TOKEN: 'token-env-5678', EXOTEL_SUBDOMAIN: 'api.in.exotel.com',
  EXOTEL_INCOMING_NUMBER: '+91 80000 00001', EXOTEL_OUTGOING_NUMBER: '+918000000002',
});
const { bootstrap } = await import('../src/app.js');
const { getDb } = await import('../src/db/index.js');
const { CENTRAL_NUMBERS } = await import('../src/db/seed.js');
const tel = await import('../src/repositories/telephonyConfigRepository.js');

let server;
const OWN = ['+918000000001', '+918000000002'];
const numbers = async () => { const n = await tel.getCentralNumbers(); return [n.incomingNumber, n.outgoingNumber]; };
const store = (a, b) => getDb().prepare("UPDATE telephony_config SET incoming_number = ?, outgoing_number = ? WHERE id = 'central'").run(a, b);
before(async () => { server = (await bootstrap()).server; });
after(() => { server?.close?.(); setTimeout(() => process.exit(), 300).unref(); });

test('a new database starts with the numbers from the environment', async () => assert.deepEqual(await numbers(), OWN));

test('a database still on the demo numbers moves to the environment numbers', async () => {
  await store(CENTRAL_NUMBERS.incomingNumber, CENTRAL_NUMBERS.outgoingNumber);
  await tel.ensureTelephonyConfig(CENTRAL_NUMBERS);
  assert.deepEqual(await numbers(), OWN);
});

test('numbers saved in the app are never overwritten at start', async () => {
  await store('+918000000011', '+918000000012');
  await tel.ensureTelephonyConfig(CENTRAL_NUMBERS);
  assert.deepEqual(await numbers(), ['+918000000011', '+918000000012']);
});

test('invalid or half-set environment numbers are ignored', () => {
  const keep = process.env.EXOTEL_OUTGOING_NUMBER;
  for (const bad of ['', '12345', process.env.EXOTEL_INCOMING_NUMBER]) { process.env.EXOTEL_OUTGOING_NUMBER = bad; assert.equal(tel.environmentNumbers(), null, bad); }
  process.env.EXOTEL_OUTGOING_NUMBER = keep;
});

test('the form gets the server account masked, and saving it back keeps the account working', async () => {
  const c = (await tel.getTelephonyConfig()).exotel.credentials;
  assert.deepEqual(c, { accountSid: '••••test', apiKey: '••••1234', apiToken: '••••5678', subdomain: 'api.in.exotel.com' });
  const saved = await tel.updateTelephonyConfig(null, { provider: 'exotel', credentials: c });
  assert.equal(saved.provider, 'exotel'); assert.equal(saved.credentialsComplete, true);
  assert.deepEqual(saved.credentials, c);
  const real = await tel.exotelCredentials();
  assert.deepEqual([real.accountSid, real.apiKey, real.apiToken, real.source], ['acct-envtest', 'key-env-1234', 'token-env-5678', 'environment']);
});
