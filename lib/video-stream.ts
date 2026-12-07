import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';

const TTL_SECONDS = 6 * 60 * 60;

function key() {
  const value = process.env.TOKEN_ENCRYPTION_KEY;
  if (!value) throw new Error('TOKEN_ENCRYPTION_KEY_REQUIRED');
  return value;
}

function signature(id: string, expires: number) {
  return createHmac('sha256', key())
    .update(id + ':' + expires)
    .digest('base64url');
}

export function createVideoStreamToken(id: string, now = Date.now()) {
  const expires = Math.floor(now / 1000) + TTL_SECONDS;
  return expires + '.' + signature(id, expires);
}

export function verifyVideoStreamToken(
  id: string,
  token: string | null,
  now = Date.now(),
) {
  if (!token) return false;
  const [rawExpires, supplied] = token.split('.');
  const expires = Number(rawExpires);
  if (!Number.isInteger(expires) || expires < Math.floor(now / 1000)) return false;
  const expected = signature(id, expires);
  const left = Buffer.from(supplied || '');
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}
