import { NextRequest, NextResponse } from 'next/server';
import { decodeOwnerSession, expectedOwner, OWNER_COOKIE } from '../../../../lib/agent-x/owner-session';
import { getStoredConnection } from '../../../../lib/store';
import { authorizeUrl, pkce, safeNext } from '../../../../lib/security';
import {
  encodeIntent,
  intentCookie,
  requireXConfig,
} from '../../../../lib/x-session';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  let config;
  try {
    config = requireXConfig();
  } catch {
    return NextResponse.redirect(
      new URL('/settings?x=config-required', request.url),
    );
  }

  const appOrigin = new URL(config.appUrl).origin;
  const requestUrl = new URL(request.url);
  const next = safeNext(requestUrl.searchParams.get('next'));
  const mode=requestUrl.searchParams.get('mode') === 'additional' ? 'additional' : 'owner';
  if (mode === 'additional') {
    // Only the original, authenticated owner can link a second X identity.
    // A random unauthenticated visitor must not be able to attach their X data.
    const rawOwner=request.cookies.get(OWNER_COOKIE)?.value;
    if (!rawOwner) return NextResponse.redirect(new URL('/settings?x=owner-sign-in-required',appOrigin));
    try {
      const owner=decodeOwnerSession(rawOwner,config.key);
      const primary=await getStoredConnection();
      if (!primary || owner.userId!==primary.userId ||
          !expectedOwner(owner.username,config.owner)) {
        return NextResponse.redirect(new URL('/settings?x=owner-verification-failed',appOrigin));
      }
    } catch {
      return NextResponse.redirect(new URL('/settings?x=owner-session-expired',appOrigin));
    }
  }
  const { state, verifier, challenge } = pkce();
  const intent = encodeIntent({
    state,
    verifier,
    next,
    createdAt: Date.now(),
    mode,
  }, config.key);

  const response = NextResponse.redirect(
    authorizeUrl(config.clientId, appOrigin, state, challenge),
  );
  response.cookies.set('bp_x_oauth', intent, {
    ...intentCookie,
    secure: process.env.NODE_ENV === 'production',
  });
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
