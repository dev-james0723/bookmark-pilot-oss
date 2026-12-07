import { NextResponse } from 'next/server';
import { failVideoJob, VideoLeaseNotHeldError } from '../../../../lib/video-store';
import { validWorkerBearer, validWorkerId } from '../../../../lib/video-worker-auth';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!validWorkerBearer(request.headers.get('authorization'), process.env.VIDEO_WORKER_SECRET)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const workerId = request.headers.get('x-worker-id');
  if (!validWorkerId(workerId)) {
    return NextResponse.json({ error: 'invalid-worker-id' }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const bookmarkId = body?.bookmark_id;
  const disposition = body?.disposition;
  if (
    typeof bookmarkId !== 'string' || !bookmarkId || bookmarkId.length > 128
    || (disposition !== 'failed' && disposition !== 'unavailable')
    || typeof body?.error !== 'string'
  ) {
    return NextResponse.json({ error: 'invalid-request' }, { status: 400 });
  }
  const reason = body.error.slice(0, 500) || 'video-analysis-failed';

  try {
    await failVideoJob(workerId, bookmarkId, disposition, reason);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof VideoLeaseNotHeldError) {
      return NextResponse.json({ error: 'lease-not-held' }, { status: 409 });
    }
    return NextResponse.json({ error: 'fail-failed' }, { status: 503 });
  }
}
