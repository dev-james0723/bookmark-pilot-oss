import { NextResponse } from 'next/server';
import { videoAnalysisResultSchema } from '../../../../lib/video-analysis';
import { completeVideoJob, VideoLeaseNotHeldError } from '../../../../lib/video-store';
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
  const analysisModel = body?.analysis_model;
  const frameCount = body?.frame_count;
  if (
    typeof bookmarkId !== 'string' || !bookmarkId || bookmarkId.length > 128
    || typeof analysisModel !== 'string' || !analysisModel || analysisModel.length > 200
    || !Number.isInteger(frameCount) || frameCount < 0
  ) {
    return NextResponse.json({ error: 'invalid-request' }, { status: 400 });
  }
  const parsed = videoAnalysisResultSchema.strict().safeParse(body.result);
  if (!parsed.success) {
    return NextResponse.json({ error: 'invalid-result' }, { status: 400 });
  }

  try {
    await completeVideoJob(workerId, bookmarkId, parsed.data, analysisModel, frameCount);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof VideoLeaseNotHeldError) {
      return NextResponse.json({ error: 'lease-not-held' }, { status: 409 });
    }
    return NextResponse.json({ error: 'complete-failed' }, { status: 503 });
  }
}
