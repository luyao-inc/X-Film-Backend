import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export function sha256(input: string) {
  return createHash('sha256').update(input).digest('hex');
}

export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string) {
  const [algo, salt, hash] = stored.split('$');
  if (algo !== 'scrypt' || !salt || !hash) return false;
  const next = scryptSync(password, salt, 64).toString('hex');
  try {
    return timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(next, 'hex'));
  } catch {
    return false;
  }
}

export function mintApiKey() {
  const body = randomBytes(24).toString('base64url');
  const token = `ofk_${body}`;
  return {
    token,
    prefix: token.slice(0, 12),
    hash: sha256(token),
  };
}

export function id(prefix: string) {
  return `${prefix}_${randomBytes(10).toString('hex')}`;
}

export function now() {
  return Date.now();
}
