import { NextRequest, NextResponse } from 'next/server';
import { decodeSession, requireXConfig, xConfig } from './x-session';
import { isExpectedOwner } from './x-oauth';
import {
  APP_SESSION_COOKIE,
  appSessionKey,
  decodeAppSession,
  appSessionToPrincipal,
} from './identity/session';
import { getAppUrl, type AuthorizedPrincipal } from './identity/installation';

export function requireOwnerApi(request: NextRequest) {
  const key = appSessionKey();
  const appUrl = getAppUrl();
  const expectedOrigin = new URL(appUrl).origin;

  // Support generalized standalone / Instagram-only / multi-tenant session without requiring X OAuth config
  const rawAppSession = request.cookies.get(APP_SESSION_COOKIE)?.value;
  if (rawAppSession && key) {
    if (request.method !== 'GET' && request.headers.get('origin') !== expectedOrigin) {
      return { response: NextResponse.json({ error: 'invalid-origin' }, { status: 403 }) };
    }
    try {
      const appSession = decodeAppSession(rawAppSession, key);
      const principal: AuthorizedPrincipal = appSessionToPrincipal(appSession);
      if (principal.role !== 'owner') {
        return { response: NextResponse.json({ error: 'owner-required' }, { status: 403 }) };
      }
      const cfg = xConfig();
      return {
        config: {
          clientId: cfg.clientId ?? '',
          clientSecret: cfg.clientSecret ?? '',
          key,
          appUrl,
          owner: cfg.owner ?? principal.displayName,
          ready: true as const,
        },
        session: {
          accessToken: '',
          expiresAt: appSession.expiresAt,
          scope: `workspace:${principal.role}`,
          userId: appSession.xUserId ?? appSession.userId,
          username: appSession.xUsername ?? appSession.displayName,
        },
        principal,
      };
    } catch {
      return { response: NextResponse.json({ error: 'invalid-session' }, { status: 401 }) };
    }
  }

  let config;
  try {
    config = requireXConfig();
  } catch {
    return { response: NextResponse.json({ error: 'not-configured' }, { status: 503 }) };
  }

  const xExpectedOrigin = new URL(config.appUrl).origin;
  if (request.method !== 'GET' && request.headers.get('origin') !== xExpectedOrigin) {
    return { response: NextResponse.json({ error: 'invalid-origin' }, { status: 403 }) };
  }

  const raw = request.cookies.get('bp_x_session')?.value;
  if (!raw) {
    return { response: NextResponse.json({ error: 'not-connected' }, { status: 401 }) };
  }

  try {
    const session = decodeSession(raw, config.key);
    const isOwner = session.username.trim().toLowerCase() === config.owner.trim().toLowerCase();
    if (!isOwner) {
      return { response: NextResponse.json({ error: 'owner-required' }, { status: 403 }) };
    }
    const principal: AuthorizedPrincipal = {
      userId: session.userId,
      workspaceId: `ws_x_${session.userId}`,
      displayName: session.username,
      role: 'owner',
      authMethod: 'x_oauth',
      xUserId: session.userId,
      xUsername: session.username,
    };
    return { config, session, principal };
  } catch {
    return { response: NextResponse.json({ error: 'invalid-session' }, { status: 401 }) };
  }
}

// Collections contain personal topics, saved sources and agent observations.
// Enforce the authenticated workspace owner before storage or privileged grant operations;
// the database owner/workspace check remains an independent defense.
export function requireCollectionOwnerApi(request: NextRequest): ReturnType<typeof requireOwnerApi> {
  const auth = requireOwnerApi(request);
  const deny = (status: number, error: string) => ({
    response: NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization' } }),
  });
  if (auth.response) {
    auth.response.headers.set('Cache-Control', 'private, no-store');
    auth.response.headers.set('Vary', 'Cookie, Authorization');
    return auth;
  }
  if (auth.principal && auth.principal.authMethod !== 'x_oauth') {
    if (auth.principal.role !== 'owner') return deny(403, 'owner-required');
    return auth;
  }
  if (!isExpectedOwner(auth.session.username, auth.config.owner)) return deny(403, 'owner-required');
  return auth;
}
