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

/** Why a new password is not acceptable, or null when it is. 8–128 characters with at least one letter and one number. */
export function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) return 'The password must be 8–128 characters.';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'The password must contain at least one letter and one number.';
  return null;
}

export function validatePassword(password) {
  return passwordProblem(password) === null;
}
