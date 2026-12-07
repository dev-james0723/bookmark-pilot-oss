import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  APP_SESSION_COOKIE,
  APP_SESSION_SECONDS,
  appSessionKey,
  encodeAppSession,
} from '../../../../lib/identity/session';
import {
  getAppUrl,
  getInstallationDisplayName,
  resolveAuthMode,
} from '../../../../lib/identity/installation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  displayName: z.string().trim().min(1).max(64).optional(),
  workspaceId: z.string().regex(/^ws_[a-zA-Z0-9_-]{4,64}$/).optional(),
}).strict();

/**
 * Local-first standalone session bootstrap.
 * Enables using Bookmark Pilot without any X or Instagram account connected.
 * Only active when BOOKMARK_PILOT_AUTH_MODE is 'local' (or X OAuth is unconfigured).
 */
export async function POST(request: NextRequest) {
  const authMode = resolveAuthMode();
  if (authMode !== 'local') {
    return NextResponse.json(
      { error: 'local-auth-disabled', authMode },
      { status: 403, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const key = appSessionKey();
  if (!key) {
    return NextResponse.json(
      { error: 'session-key-not-configured' },
      { status: 503, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const expectedOrigin = new URL(getAppUrl()).origin;
  const origin = request.headers.get('origin');
  if (origin && origin !== expectedOrigin) {
    return NextResponse.json(
      { error: 'invalid-origin' },
      { status: 403, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const raw = await request.json().catch(() => ({}));
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'invalid-request' },
      { status: 400, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const displayName = parsed.data.displayName || getInstallationDisplayName();
  const workspaceId = parsed.data.workspaceId || 'ws_local_default';
  const sealed = encodeAppSession(
    {
      userId: 'usr_local_owner',
      workspaceId,
      displayName,
      role: 'owner',
      authMethod: 'local',
    },
    key,
  );

  const response = NextResponse.json(
    { ok: true, authMode: 'local', workspaceId, displayName },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
  response.cookies.set(APP_SESSION_COOKIE, sealed, {
    httpOnly: true,
    secure: getAppUrl().startsWith('https://'),
    sameSite: 'lax',
    path: '/',
    maxAge: APP_SESSION_SECONDS,
  });
  return response;
}
