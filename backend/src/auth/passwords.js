import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'crypto';
import { promisify } from 'util';

const scrypt = promisify(scryptCb);
const KEYLEN = 64;

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, KEYLEN);
  return { salt, hash: key.toString('hex') };
}

/** Constant-time check. Always runs scrypt so unknown emails take as long as wrong passwords. */
export async function verifyPassword(password, salt, hash) {
  const key = await scrypt(String(password), salt || 'myconnect-invalid-user', KEYLEN);
  if (!hash) return false;
  const expected = Buffer.from(hash, 'hex');
  return expected.length === key.length && timingSafeEqual(key, expected);
}

export function validatePassword(password) {
  return typeof password === 'string' && password.length >= 8 && password.length <= 128;
}
