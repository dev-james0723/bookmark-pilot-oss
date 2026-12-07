import { NextRequest, NextResponse } from 'next/server';
import { decodeSession, requireXConfig } from '../../../../lib/x-session';
import { runMultiXSync,loadOwnerXMonitoringPolicy } from '../../../../lib/x-multi';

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
    const result = await runMultiXSync(await loadOwnerXMonitoringPolicy());
    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'sync-failed',
    }, { status: 503 });
  }
}
