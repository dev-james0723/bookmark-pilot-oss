import { timingSafeEqual } from 'node:crypto';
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
  passphrase: z.string().min(1).max(256).optional(),
}).strict();

function isLoopbackHost(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]' || hostname === '::1';
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Local-first standalone session bootstrap.
 * Security boundaries:
 *   - Only active when BOOKMARK_PILOT_AUTH_MODE=local AND APP_URL is loopback-bound.
 *   - Strictly requires exact Origin === expectedOrigin (rejects missing Origin).
 *   - Enforces constant-time passphrase check when BOOKMARK_PILOT_LOCAL_PASSPHRASE is configured.
 *   - Derives workspaceId strictly server-side (never accepts client-supplied workspaceId).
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

  const appUrlObj = new URL(getAppUrl());
  if (!isLoopbackHost(appUrlObj.hostname)) {
    return NextResponse.json(
      { error: 'local-auth-requires-loopback-app-url' },
      { status: 403, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const origin = request.headers.get('origin');
  if (!origin || origin !== appUrlObj.origin) {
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

  const requiredPassphrase = process.env.BOOKMARK_PILOT_LOCAL_PASSPHRASE?.trim();
  if (requiredPassphrase) {
    if (!parsed.data.passphrase || !safeEqual(parsed.data.passphrase, requiredPassphrase)) {
      return NextResponse.json(
        { error: 'invalid-local-passphrase' },
        { status: 401, headers: { 'Cache-Control': 'private, no-store' } },
      );
    }
  }

  const displayName = parsed.data.displayName || getInstallationDisplayName();
  const workspaceId = process.env.BOOKMARK_PILOT_DEFAULT_WORKSPACE_ID?.trim() || 'ws_local_default';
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
    secure: appUrlObj.protocol === 'https:',
    sameSite: 'lax',
    path: '/',
    maxAge: APP_SESSION_SECONDS,
  });
  return response;
}
