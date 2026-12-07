import { NextRequest, NextResponse } from 'next/server';
import { decodeSession, requireXConfig } from './lib/x-session';
import { isExpectedOwner } from './lib/x-oauth';
import { APP_SESSION_COOKIE, appSessionKey, decodeAppSession } from './lib/identity/session';

/**
 * Protect server-rendered, workspace-scoped pages BEFORE Next renders them.
 * Supports:
 *   1. Generalized standalone / multi-tenant `bp_session` cookie (no X account required).
 *   2. Legacy X OAuth owner `bp_x_session` cookie when X OAuth is configured.
 * Client-only or layout-only checks are insufficient: the RSC response can
 * contain bookmark data even when UI elements are hidden.
 */
const PRIVATE_PAGE = /^\/(?:today|library|review|projects|graph|offline|settings|notifications|collections)(?:\/|$)/;

export function proxy(request: NextRequest) {
  if (!PRIVATE_PAGE.test(request.nextUrl.pathname)) return NextResponse.next();

  // 1. Generalized standalone / multi-tenant session (decoupled from X identity)
  const sealedAppSession = request.cookies.get(APP_SESSION_COOKIE)?.value;
  const sessionKey = appSessionKey();
  if (sealedAppSession && sessionKey) {
    try {
      const appSession = decodeAppSession(sealedAppSession, sessionKey);
      if (appSession.userId && appSession.workspaceId) {
        const response = NextResponse.next();
        response.headers.set('Cache-Control', 'private, no-store');
        return response;
      }
    } catch {
      // Invalid/expired app session; fall through to X session check or redirect.
    }
  }

  // 2. Legacy X OAuth owner session (backward-compatible private overlay mode)
  const sealedSession = request.cookies.get('bp_x_session')?.value;
  if (sealedSession) {
    try {
      const config = requireXConfig();
      const session = decodeSession(sealedSession, config.key);
      if (isExpectedOwner(session.username, config.owner)) {
        const response = NextResponse.next();
        response.headers.set('Cache-Control', 'private, no-store');
        return response;
      }
    } catch {
      // Missing/invalid/forged session; do not render private server components.
    }
  }

  const destination = new URL('/signin', request.url);
  destination.searchParams.set('next', request.nextUrl.pathname + request.nextUrl.search);
  const response = NextResponse.redirect(destination);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export const config = {
  matcher: [
    '/today/:path*', '/library/:path*', '/review/:path*',
    '/projects/:path*', '/graph/:path*', '/offline/:path*',
    '/settings/:path*', '/notifications/:path*', '/collections/:path*',
  ],
};
