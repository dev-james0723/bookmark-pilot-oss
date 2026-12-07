import { NextResponse } from 'next/server';
import { xConfig } from '../../../../lib/x-session';
import { OWNER_COOKIE } from '../../../../lib/agent-x/owner-session';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const config = xConfig();
  if (config.appUrl) {
    const expected = new URL(config.appUrl).origin;
    if (request.headers.get('origin') !== expected) {
      return NextResponse.json({ error: 'invalid-origin' }, { status: 403 });
    }
  }

  const response = NextResponse.json({ disconnected: true });
  response.cookies.delete('bp_x_session');
  response.cookies.delete('bp_x_oauth');
  response.cookies.delete(OWNER_COOKIE);
  response.headers.set('Cache-Control', 'private, no-store');
  // Browser-owned IndexedDB cannot be erased by a server response. The UI
  // must clear its private text cache before treating logout as complete.
  response.headers.set('x-bookmark-collection-cache-clear-required', '1');
  return response;
}
