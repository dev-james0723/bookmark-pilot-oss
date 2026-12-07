import { NextRequest, NextResponse } from 'next/server';
import { validState } from '../../../../lib/security';
import { encodeOwnerSession,decodeOwnerSession,expectedOwner,OWNER_COOKIE } from '../../../../lib/agent-x/owner-session';
import { getStoredConnection,saveStoredConnection,saveStoredXAccount } from '../../../../lib/store';
import {
  decodeIntent,
  encodeSession,
  requireXConfig,
  sessionCookie,
  sessionFromToken,
} from '../../../../lib/x-session';
import {
  exchangeCode,
  fetchXMe,
  isExpectedOwner,
} from '../../../../lib/x-oauth';

export const runtime = 'nodejs';

function settingsError(request: Request, code: string) {
  const response = NextResponse.redirect(
    new URL(`/settings?x=${encodeURIComponent(code)}`, request.url),
  );
  response.cookies.delete('bp_x_oauth');
  return response;
}

export async function GET(request: NextRequest) {
  const error = request.nextUrl.searchParams.get('error');
  if (error) return settingsError(request, 'denied');

  const code = request.nextUrl.searchParams.get('code');
  const state = request.nextUrl.searchParams.get('state');
  const rawIntent = request.cookies.get('bp_x_oauth')?.value;
  if (!code || !state || !rawIntent) {
    return settingsError(request, 'missing-callback-state');
  }

  try {
    const config = requireXConfig();
    const intent = decodeIntent(rawIntent, config.key);
    if (
      !validState(state, intent.state) ||
      Date.now() - intent.createdAt > 10 * 60 * 1000
    ) {
      return settingsError(request, 'invalid-state');
    }

    const appOrigin = new URL(config.appUrl).origin;
    const token = await exchangeCode(
      code,
      intent.verifier,
      appOrigin + '/api/x/callback',
      config.clientId,
      config.clientSecret,
    );
    const user = await fetchXMe(token.accessToken);
    const mode=intent.mode ?? 'owner';
    if (mode==='additional') {
      const original=request.cookies.get(OWNER_COOKIE)?.value;
      if (!original) return settingsError(request,'owner-sign-in-required');
      const verified=decodeOwnerSession(original,config.key);
      const primary=await getStoredConnection();
      if (!primary || verified.userId!==primary.userId ||
          !expectedOwner(verified.username,config.owner) ||
          user.id===verified.userId) {
        return settingsError(request,'second-account-must-be-different');
      }
    } else if (!isExpectedOwner(user.username, config.owner)) {
      return settingsError(request, 'wrong-account');
    }

    // Durable server-side persistence before declaring the OAuth grant complete.
    // X credentials are encrypted with the existing Bookmark Pilot secret.
    const connection={
      userId:user.id,
      username:user.username,
      token,
    };
    await saveStoredXAccount(connection);
    if (mode==='owner') await saveStoredConnection(connection);

    const session = encodeSession(
      sessionFromToken(token, user),
      config.key,
    );
    const destination = new URL(intent.next, appOrigin);
    destination.searchParams.set('x', mode==='additional'?'second-account-linked':'connected');
    const response = NextResponse.redirect(destination);
    if (mode==='owner') {
      response.cookies.set('bp_x_session', session, {
        ...sessionCookie,
        secure: process.env.NODE_ENV === 'production',
      });
      response.cookies.set(OWNER_COOKIE, encodeOwnerSession(user, config.key), {
        ...sessionCookie, secure: process.env.NODE_ENV === 'production',
      });
    }
    // Additional-account flow deliberately preserves original owner cookies.
    response.cookies.delete('bp_x_oauth');
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch {
    return settingsError(request, 'callback-failed');
  }
}
