import { NextRequest, NextResponse } from 'next/server';
import { normalizePage } from '../../../../lib/domain';
import {
  decodeSession,
  encodeSession,
  requireXConfig,
  sessionCookie,
} from '../../../../lib/x-session';
import {
  fetchBookmarksPage,
  refreshAccessToken,
} from '../../../../lib/x-oauth';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  if (process.env.X_MANUAL_IMPORT_ENABLED !== 'true') {
    return NextResponse.json(
      { error: 'manual-import-disabled' },
      { status: 403 },
    );
  }

  let config;
  try {
    config = requireXConfig();
  } catch {
    return NextResponse.json({ error: 'x-not-configured' }, { status: 503 });
  }
  const expectedOrigin = new URL(config.appUrl).origin;
  if (request.headers.get('origin') !== expectedOrigin) {
    return NextResponse.json({ error: 'invalid-origin' }, { status: 403 });
  }

  const raw = request.cookies.get('bp_x_session')?.value;
  if (!raw) {
    return NextResponse.json({ error: 'not-connected' }, { status: 401 });
  }

  try {
    let session = decodeSession(raw, config.key);
    let refreshed = false;
    if (session.expiresAt <= Date.now() + 60_000) {
      if (!session.refreshToken) {
        return NextResponse.json({ error: 'reconnect-required' }, { status: 401 });
      }
      const nextToken = await refreshAccessToken(
        session.refreshToken,
        config.clientId,
        config.clientSecret,
      );
      session = {
        ...session,
        accessToken: nextToken.accessToken,
        refreshToken: nextToken.refreshToken,
        expiresAt: nextToken.expiresAt,
        scope: nextToken.scope,
      };
      refreshed = true;
    }

    const payload = await fetchBookmarksPage(
      session.accessToken,
      session.userId,
    );
    const normalized = normalizePage(payload, new Date().toISOString());
    const response = NextResponse.json({
      count: normalized.items.length,
      coverage: normalized.coverage,
      next: normalized.next,
      items: normalized.items,
    }, { headers: { 'Cache-Control': 'private, no-store' } });

    if (refreshed) {
      response.cookies.set(
        'bp_x_session',
        encodeSession(session, config.key),
        {
          ...sessionCookie,
          secure: process.env.NODE_ENV === 'production',
        },
      );
    }
    return response;
  } catch {
    return NextResponse.json({ error: 'x-request-failed' }, { status: 502 });
  }
}
