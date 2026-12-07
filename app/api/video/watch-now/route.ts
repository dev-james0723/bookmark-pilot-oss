import { NextRequest, NextResponse } from 'next/server';
import { requireOwnerApi } from '../../../../lib/owner-api';
import { requestVideoAnalysis } from '../../../../lib/store';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const owner = requireOwnerApi(request);
  if ('response' in owner) return owner.response;

  const body = await request.json().catch(() => ({}));
  const id = typeof body.id === 'string' ? body.id : '';
  if (!id) {
    return NextResponse.json({ error: 'bookmark-id-required' }, { status: 400 });
  }

  const requested = await requestVideoAnalysis(id, 100);
  if (!requested) {
    return NextResponse.json({ error: 'video-bookmark-not-found' }, { status: 404 });
  }
  return NextResponse.json({ ok: true, status: 'queued-high-priority' });
}
