// Call recording storage: a private S3-compatible bucket in production, the local disk otherwise.
//
//   S3_BUCKET              set it to use S3 (AWS S3, MinIO, Cloudflare R2, Wasabi, DigitalOcean Spaces...)
//   S3_REGION              default ap-south-1 (Mumbai)
//   S3_ENDPOINT            for non-AWS stores, e.g. http://127.0.0.1:9000 (MinIO)
//   S3_FORCE_PATH_STYLE    'true' for MinIO and most self-hosted stores
//   S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY   optional: without them the AWS default chain is used (IAM role)
//   S3_PREFIX              key prefix inside the bucket, default 'recordings/'
//   S3_SSE                 server-side encryption: 'AES256' (default on AWS), 'aws:kms', or 'off'
//   RECORDINGS_DIR         local folder when S3 is not configured (default backend/data/recordings)
//
// The bucket is never public and no signed URLs are handed out: playback streams through the API, so the
// administrator-only check (Rules 6–7) and the audit entry happen on every play, and a link cannot be shared.
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/;

/** Storage keys are plain file names we generated; anything else is refused (no paths, no traversal). */
function checkKey(key) {
  const k = String(key || '');
  if (!KEY.test(k) || k.includes('..')) throw new Error(`Invalid recording key: ${k.slice(0, 40)}`);
  return k;
}

export const storageDriver = () => (process.env.S3_BUCKET ? 's3' : 'local');

// ── Local disk ────────────────────────────────────────────────────────────────
export function recordingsDir() {
  return process.env.RECORDINGS_DIR || path.join(here, '../../data/recordings');
}
const localFile = key => path.join(recordingsDir(), checkKey(key));

// ── S3 ────────────────────────────────────────────────────────────────────────
let s3 = null; let sdk = null; let testClient = null;
async function client() {
  if (testClient) return testClient;
  if (!s3) {
    sdk = await import('@aws-sdk/client-s3');
    const creds = process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY
      ? { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY } : undefined;
    s3 = new sdk.S3Client({
      region: process.env.S3_REGION || 'ap-south-1',
      endpoint: process.env.S3_ENDPOINT || undefined,
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
      credentials: creds,
    });
  }
  return s3;
}
async function command(name, input) {
  const c = await client();
  if (testClient) return c.send({ name, input });
  return c.send(new sdk[name](input));
}
const objectKey = key => `${process.env.S3_PREFIX ?? 'recordings/'}${checkKey(key)}`;
const bucket = () => process.env.S3_BUCKET;
function sse() {
  const v = process.env.S3_SSE || (process.env.S3_ENDPOINT ? 'off' : 'AES256');
  return v === 'off' ? {} : { ServerSideEncryption: v };
}
const notFound = e => e && (e.name === 'NoSuchKey' || e.name === 'NotFound' || e.$metadata?.httpStatusCode === 404);
async function bodyBuffer(body) {
  if (!body) return Buffer.alloc(0);
  if (typeof body.transformToByteArray === 'function') return Buffer.from(await body.transformToByteArray());
  const chunks = []; for await (const c of body) chunks.push(Buffer.from(c)); return Buffer.concat(chunks);
}

// ── API ───────────────────────────────────────────────────────────────────────
/** Saves a recording. */
export async function putRecording(key, buffer, mimeType) {
  if (storageDriver() === 's3') {
    await command('PutObjectCommand', { Bucket: bucket(), Key: objectKey(key), Body: buffer, ContentType: mimeType, ...sse() });
    return;
  }
  mkdirSync(recordingsDir(), { recursive: true });
  writeFileSync(localFile(key), buffer);
}

/** The whole file (for transcription), or null if it is not there. */
export async function getRecording(key) {
  if (storageDriver() === 's3') {
    try { return await bodyBuffer((await command('GetObjectCommand', { Bucket: bucket(), Key: objectKey(key) })).Body); }
    catch (e) { if (notFound(e)) return null; throw e; }
  }
  const f = localFile(key);
  return existsSync(f) ? readFileSync(f) : null;
}

/** Size in bytes, or null if it is not there. */
export async function recordingSize(key) {
  if (storageDriver() === 's3') {
    try { return (await command('HeadObjectCommand', { Bucket: bucket(), Key: objectKey(key) })).ContentLength ?? 0; }
    catch (e) { if (notFound(e)) return null; throw e; }
  }
  const f = localFile(key);
  return existsSync(f) ? statSync(f).size : null;
}

/** Deletes a recording. Returns the bytes removed, or null if it was already gone. */
export async function deleteRecording(key) {
  const size = await recordingSize(key);
  if (size === null) return null;
  if (storageDriver() === 's3') await command('DeleteObjectCommand', { Bucket: bucket(), Key: objectKey(key) });
  else unlinkSync(localFile(key));
  return size;
}

/** Parses one "bytes=a-b" range against a known size. Returns null for no/invalid range, false if unsatisfiable. */
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start; let end;
  if (m[1] === '') { const n = Number(m[2]); start = Math.max(0, size - n); end = size - 1; }
  else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (start > end || start >= size) return false;
  return { start, end };
}

/**
 * Streams a recording to the response, with HTTP Range support (the audio player seeks with it).
 * Throws { status: 404 } if the file is gone.
 */
export async function sendRecording(req, res, key, mimeType) {
  const size = await recordingSize(key);
  if (size === null) { const e = new Error('Recording file not found'); e.status = 404; throw e; }
  const range = parseRange(req.headers.range, size);
  res.set('Accept-Ranges', 'bytes');
  res.type(mimeType);
  if (range === false) { res.status(416).set('Content-Range', `bytes */${size}`).end(); return; }
  const { start, end } = range || { start: 0, end: size - 1 };
  if (range) res.status(206).set('Content-Range', `bytes ${start}-${end}/${size}`);
  res.set('Content-Length', String(end - start + 1));
  if (req.method === 'HEAD') { res.end(); return; }

  let stream;
  if (storageDriver() === 's3') {
    const out = await command('GetObjectCommand', { Bucket: bucket(), Key: objectKey(key), Range: `bytes=${start}-${end}` });
    stream = out.Body;
    if (typeof stream?.pipe !== 'function') { res.end(await bodyBuffer(stream)); return; }
  } else {
    stream = createReadStream(localFile(key), { start, end });
  }
  await new Promise((resolve, reject) => {
    stream.on('error', reject);
    // The listener may stop or seek before the end: release the file / S3 connection either way.
    res.on('close', () => { if (!stream.destroyed) stream.destroy(); resolve(); });
    stream.pipe(res);
  }).catch(e => { res.destroy(e); });
}

/** Tests only: replace the S3 client with a fake ({ send({ name, input }) }). */
export function _setS3ClientForTests(fake) { testClient = fake; }
