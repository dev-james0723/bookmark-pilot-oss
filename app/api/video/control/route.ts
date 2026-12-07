import { NextRequest, NextResponse } from 'next/server';
import { requireOwnerApi } from '../../../../lib/owner-api';
import {
  boostVideoQueue,
  getVideoQueueStats,
  retryUnavailableVideos,
  setVideoQueuePaused,
} from '../../../../lib/store';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const owner = requireOwnerApi(request);
  if ('response' in owner) return owner.response;
  return NextResponse.json(await getVideoQueueStats());
}

export async function POST(request: NextRequest) {
  const owner = requireOwnerApi(request);
  if ('response' in owner) return owner.response;
  const body = await request.json().catch(() => ({}));

  if (body.action === 'pause') {
    await setVideoQueuePaused(true);
  } else if (body.action === 'resume') {
    await setVideoQueuePaused(false);
  } else if (body.action === 'process-next') {
    await boostVideoQueue(Math.max(1, Math.min(20, Number(body.count) || 5)));
  } else if (body.action === 'retry-unavailable') {
    await retryUnavailableVideos();
  } else {
    return NextResponse.json({ error: 'invalid-action' }, { status: 400 });
  }

  return NextResponse.json(await getVideoQueueStats());
}
