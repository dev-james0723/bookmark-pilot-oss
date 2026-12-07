import { NextRequest, NextResponse } from 'next/server';
import { decodeSession, requireXConfig } from '../../../../lib/x-session';
import { saveStoredConnection } from '../../../../lib/store';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  let config;
  try {
    config = requireXConfig();
  } catch {
    return NextResponse.json({ error: 'x-not-configured' }, { status: 503 });
  }

  if (request.headers.get('origin') !== new URL(config.appUrl).origin) {
    return NextResponse.json({ error: 'invalid-origin' }, { status: 403 });
  }

  const raw = request.cookies.get('bp_x_session')?.value;
  if (!raw) {
    return NextResponse.json({ error: 'not-connected' }, { status: 401 });
  }

  try {
    const session = decodeSession(raw, config.key);
    await saveStoredConnection({
      userId: session.userId,
      username: session.username,
      token: {
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        expiresAt: session.expiresAt,
        scope: session.scope,
      },
    });
    return NextResponse.json({ stored: true });
  } catch {
    return NextResponse.json({ error: 'store-not-ready' }, { status: 503 });
  }
}
