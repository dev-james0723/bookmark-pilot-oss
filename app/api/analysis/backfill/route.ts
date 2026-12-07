import { NextRequest, NextResponse } from 'next/server';
import { analyzePendingBookmarks } from '../../../../lib/analysis-worker';
import { decodeSession, requireXConfig } from '../../../../lib/x-session';

export const runtime = 'nodejs';
export const maxDuration = 300;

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
    decodeSession(raw, config.key);
    const requested = Number(request.nextUrl.searchParams.get('limit') || '20');
    const limit = Math.max(1, Math.min(20, Number.isFinite(requested) ? requested : 20));
    const result = await analyzePendingBookmarks(limit);
    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'analysis-failed',
    }, { status: 503 });
  }
}
