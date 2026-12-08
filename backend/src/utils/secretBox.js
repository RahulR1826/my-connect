// Encrypts provider secrets before they are stored in the database (AES-256-GCM).
// The key comes from TELEPHONY_ENCRYPTION_KEY (any long random string) and never leaves the server.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const PREFIX = 'enc:v1:';
const key = () => {
  const raw = process.env.TELEPHONY_ENCRYPTION_KEY || '';
  return raw.length >= 16 ? createHash('sha256').update(raw).digest() : null;
};

export const encryptionAvailable = () => Boolean(key());
export const isEncrypted = v => typeof v === 'string' && v.startsWith(PREFIX);

export function seal(plain) {
  const k = key();
  if (!k) throw Object.assign(new Error('TELEPHONY_ENCRYPTION_KEY is not set'), { code: 'ENCRYPTION_KEY_MISSING' });
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', k, iv);
  const body = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

/** Returns the plain text, or '' when the value cannot be decrypted (wrong or missing key). */
export function open(value) {
  if (!isEncrypted(value)) return value || '';
  const k = key();
  if (!k) return '';
  try {
    const buf = Buffer.from(value.slice(PREFIX.length), 'base64');
    const d = createDecipheriv('aes-256-gcm', k, buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
  } catch { return ''; }
}
