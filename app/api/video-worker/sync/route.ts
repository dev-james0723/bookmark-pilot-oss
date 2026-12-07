import { NextResponse } from 'next/server';
import { runMultiXSync,loadOwnerXMonitoringPolicy } from '../../../../lib/x-multi';
import { validWorkerBearer } from '../../../../lib/video-worker-auth';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function POST(request: Request) {
  const secret = process.env.VIDEO_WORKER_SECRET;
  if (!secret || !validWorkerBearer(request.headers.get('authorization'), secret)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  try {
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
