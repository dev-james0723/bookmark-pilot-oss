import { NextRequest, NextResponse } from 'next/server';
import { decodeSession, xConfig } from '../../../../lib/x-session';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const config = xConfig();
  if (!config.ready || !config.key) {
    return NextResponse.json(
      { configured: false, connected: false },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const raw = request.cookies.get('bp_x_session')?.value;
  if (!raw) {
    return NextResponse.json(
      { configured: true, connected: false },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  try {
    const session = decodeSession(raw, config.key);
    return NextResponse.json({
      configured: true,
      connected: true,
      username: session.username,
      expiresAt: session.expiresAt,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    const response = NextResponse.json(
      { configured: true, connected: false },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
    response.cookies.delete('bp_x_session');
    return response;
  }
}
