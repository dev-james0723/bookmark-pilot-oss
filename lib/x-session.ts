import { z } from 'zod';
import { seal, unseal } from './security';
import type { XTokenBundle } from './x-oauth';

const intentSchema = z.object({
  state: z.string().min(1),
  verifier: z.string().min(43),
  next: z.string().startsWith('/'),
  createdAt: z.number(),
  mode: z.enum(['owner','additional']).optional(),
});

const sessionSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).optional(),
  expiresAt: z.number(),
  scope: z.string(),
  userId: z.string().min(1),
  username: z.string().min(1),
});

export type XIntent = z.infer<typeof intentSchema>;
export type XSession = z.infer<typeof sessionSchema>;

export function xConfig() {
  const clientId = process.env.X_CLIENT_ID;
  const clientSecret = process.env.X_CLIENT_SECRET;
  const key = process.env.TOKEN_ENCRYPTION_KEY;
  const appUrl = process.env.APP_URL;
  const owner = process.env.X_OWNER_USERNAME;
  return {
    clientId,
    clientSecret,
    key,
    appUrl,
    owner,
    ready: !!(clientId && clientSecret && key && appUrl && owner),
  };
}

export function requireXConfig() {
  const config = xConfig();
  if (!config.ready) throw new Error('X_CONFIG_REQUIRED');
  return config as {
    clientId: string;
    clientSecret: string;
    key: string;
    appUrl: string;
    owner: string;
    ready: true;
  };
}

export function encodeIntent(value: XIntent, key: string) {
  return seal(value, key, 'bookmark-pilot:x-oauth-intent');
}

export function decodeIntent(value: string, key: string): XIntent {
  return intentSchema.parse(
    unseal(value, key, 'bookmark-pilot:x-oauth-intent'),
  );
}

export function encodeSession(value: XSession, key: string) {
  return seal(value, key, 'bookmark-pilot:x-session');
}
export function decodeSession(value: string, key: string): XSession {
  return sessionSchema.parse(
    unseal(value, key, 'bookmark-pilot:x-session'),
  );
}

export function sessionFromToken(
  token: XTokenBundle,
  user: { id: string; username: string },
): XSession {
  return {
    accessToken: token.accessToken,
    refreshToken: token.refreshToken,
    expiresAt: token.expiresAt,
    scope: token.scope,
    userId: user.id,
    username: user.username,
  };
}

export const sessionCookie = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax' as const,
  path: '/',
  maxAge: 60 * 60 * 24 * 30,
};

export const intentCookie = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax' as const,
  path: '/',
  maxAge: 60 * 10,
};
