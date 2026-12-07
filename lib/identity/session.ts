import { z } from 'zod';
import { seal, unseal } from '../security';
import type { AuthorizedPrincipal } from './installation';

export const APP_SESSION_COOKIE = 'bp_session';
export const APP_SESSION_SECONDS = 60 * 60 * 24 * 30;

const appSessionSchema = z.object({
  userId: z.string().min(1).max(128),
  workspaceId: z.string().min(1).max(128),
  displayName: z.string().min(1).max(64),
  role: z.enum(['owner', 'member', 'viewer']),
  authMethod: z.enum(['local', 'x_oauth', 'oidc']),
  xUserId: z.string().min(1).max(64).optional(),
  xUsername: z.string().min(1).max(64).optional(),
  issuedAt: z.number().finite(),
  expiresAt: z.number().finite(),
});

export type AppSession = z.infer<typeof appSessionSchema>;

export function appSessionKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.BOOKMARK_PILOT_SESSION_KEY || env.TOKEN_ENCRYPTION_KEY;
}

export function encodeAppSession(
  principal: AuthorizedPrincipal,
  key: string,
  now = Date.now(),
): string {
  const payload: AppSession = {
    userId: principal.userId,
    workspaceId: principal.workspaceId,
    displayName: principal.displayName,
    role: principal.role,
    authMethod: principal.authMethod,
    ...(principal.xUserId ? { xUserId: principal.xUserId } : {}),
    ...(principal.xUsername ? { xUsername: principal.xUsername } : {}),
    issuedAt: now,
    expiresAt: now + APP_SESSION_SECONDS * 1000,
  };
  return seal(payload, key, 'bookmark-pilot:app-session');
}

export function decodeAppSession(
  raw: string,
  key: string,
  now = Date.now(),
): AppSession {
  const session = appSessionSchema.parse(unseal(raw, key, 'bookmark-pilot:app-session'));
  if (
    session.issuedAt > now + 60_000 ||
    session.expiresAt <= now ||
    session.expiresAt <= session.issuedAt ||
    session.expiresAt - session.issuedAt > APP_SESSION_SECONDS * 1000
  ) {
    throw new Error('APP_SESSION_EXPIRED');
  }
  return session;
}

export function appSessionToPrincipal(session: AppSession): AuthorizedPrincipal {
  return {
    userId: session.userId,
    workspaceId: session.workspaceId,
    displayName: session.displayName,
    role: session.role,
    authMethod: session.authMethod,
    xUserId: session.xUserId,
    xUsername: session.xUsername,
  };
}
