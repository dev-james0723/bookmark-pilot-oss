import 'server-only';
import { z } from 'zod';
import { seal, unseal } from '../security';

export const OWNER_COOKIE = 'bp_owner_session';
export const OWNER_SESSION_SECONDS = 60 * 60 * 24 * 30;
const schema = z.object({ userId: z.string().min(1), username: z.string().min(1), issuedAt: z.number().finite(), expiresAt: z.number().finite() });
export function encodeOwnerSession(user: { id: string; username: string }, key: string, now = Date.now()) {
  return seal({ userId: user.id, username: user.username, issuedAt: now, expiresAt: now + OWNER_SESSION_SECONDS * 1000 }, key, 'bookmark-pilot:owner-session');
}
export function decodeOwnerSession(raw: string, key: string, now = Date.now()) {
  const session = schema.parse(unseal(raw, key, 'bookmark-pilot:owner-session'));
  if (session.issuedAt > now + 60000 || session.expiresAt <= now || session.expiresAt <= session.issuedAt || session.expiresAt - session.issuedAt > OWNER_SESSION_SECONDS * 1000) throw new Error('OWNER_SESSION_EXPIRED');
  return session;
}
export function expectedOwner(actual: string, expected: string) {
  return actual.trim().replace(/^@/, '').toLowerCase() === expected.trim().replace(/^@/, '').toLowerCase();
}
