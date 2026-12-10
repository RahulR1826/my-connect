// Recording storage: local disk and S3-compatible (a fake in-memory S3 that behaves like the real API).
// Run: node --test tests/storage.test.js
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

process.env.RECORDINGS_DIR = mkdtempSync(path.join(os.tmpdir(), 'myconnect-storage-'));
const store = await import('../src/storage/recordings.js');

// ── a fake S3: enough of GetObject / PutObject / HeadObject / DeleteObject, with Range ──
const objects = new Map();
const calls = [];
const missing = () => Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } });
store._setS3ClientForTests({
  async send({ name, input }) {
    calls.push({ name, input });
    const o = objects.get(`${input.Bucket}/${input.Key}`);
    if (name === 'PutObjectCommand') { objects.set(`${input.Bucket}/${input.Key}`, { body: Buffer.from(input.Body), type: input.ContentType }); return {}; }
    if (!o) throw missing();
    if (name === 'HeadObjectCommand') return { ContentLength: o.body.length };
    if (name === 'DeleteObjectCommand') { objects.delete(`${input.Bucket}/${input.Key}`); return {}; }
    if (name === 'GetObjectCommand') {
      const m = /^bytes=(\d+)-(\d+)$/.exec(input.Range || '');
      const body = m ? o.body.subarray(Number(m[1]), Number(m[2]) + 1) : o.body;
      return { Body: { transformToByteArray: async () => new Uint8Array(body) } };
    }
    throw new Error(`unexpected ${name}`);
  },
});

const audio = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));

async function serve() {
  const app = express();
  app.get('/r/:key', async (req, res) => {
    try { await store.sendRecording(req, res, req.params.key, 'audio/wav'); } catch (e) { res.status(e.status || 500).end(); }
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  after(() => server.close());
  return `http://127.0.0.1:${server.address().port}/r/`;
}

test('range parsing follows HTTP: open-ended, suffix, out of range', () => {
  assert.deepEqual(store.parseRange('bytes=0-', 1000), { start: 0, end: 999 });
  assert.deepEqual(store.parseRange('bytes=100-199', 1000), { start: 100, end: 199 });
  assert.deepEqual(store.parseRange('bytes=-100', 1000), { start: 900, end: 999 });
  assert.deepEqual(store.parseRange('bytes=900-5000', 1000), { start: 900, end: 999 });
  assert.equal(store.parseRange('bytes=1000-', 1000), false);
  assert.equal(store.parseRange(undefined, 1000), null);
  assert.equal(store.parseRange('items=1-2', 1000), null);
});

test('keys must be plain file names: no paths or traversal', async () => {
  for (const bad of ['../secret.wav', 'a/b.wav', '..', '', '.hidden']) {
    await assert.rejects(() => store.putRecording(bad, audio, 'audio/wav'), /Invalid recording key/, bad);
  }
});

for (const driver of ['local', 's3']) {
  test(`${driver}: save, read, seek and delete a recording`, async () => {
    if (driver === 's3') { process.env.S3_BUCKET = 'rec-bucket'; delete process.env.S3_ENDPOINT; } else delete process.env.S3_BUCKET;
    assert.equal(store.storageDriver(), driver);
    const key = `call-${driver}.wav`;
    await store.putRecording(key, audio, 'audio/wav');
    assert.equal(await store.recordingSize(key), 1000);
    assert.deepEqual(await store.getRecording(key), audio);

    const base = await serve();
    const whole = await fetch(base + key);
    assert.equal(whole.status, 200);
    assert.equal(whole.headers.get('accept-ranges'), 'bytes');
    assert.deepEqual(Buffer.from(await whole.arrayBuffer()), audio);

    const part = await fetch(base + key, { headers: { Range: 'bytes=100-199' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), 'bytes 100-199/1000');
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), audio.subarray(100, 200));

    assert.equal((await fetch(base + key, { headers: { Range: 'bytes=5000-' } })).status, 416);
    assert.equal((await fetch(base + 'nothing-here.wav')).status, 404);

    assert.equal(await store.deleteRecording(key), 1000);
    assert.equal(await store.recordingSize(key), null);
    assert.equal(await store.getRecording(key), null);
    assert.equal(await store.deleteRecording(key), null, 'deleting twice reports it was already gone');
  });
}

test('s3: objects go under the prefix, encrypted at rest on AWS, never public', async () => {
  process.env.S3_BUCKET = 'rec-bucket'; delete process.env.S3_ENDPOINT; delete process.env.S3_SSE;
  calls.length = 0;
  await store.putRecording('enc.wav', audio, 'audio/wav');
  const put = calls.find(c => c.name === 'PutObjectCommand').input;
  assert.equal(put.Key, 'recordings/enc.wav');
  assert.equal(put.ServerSideEncryption, 'AES256');
  assert.equal(put.ACL, undefined, 'no public ACL');

  process.env.S3_ENDPOINT = 'http://127.0.0.1:9000'; // MinIO: no SSE unless asked for
  calls.length = 0;
  await store.putRecording('minio.wav', audio, 'audio/wav');
  assert.equal(calls.find(c => c.name === 'PutObjectCommand').input.ServerSideEncryption, undefined);
  delete process.env.S3_ENDPOINT; delete process.env.S3_BUCKET;
});
