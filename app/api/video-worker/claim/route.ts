import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { claimVideoJob } from '../../../../lib/video-store';
import { validWorkerBearer, validWorkerId } from '../../../../lib/video-worker-auth';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!validWorkerBearer(request.headers.get('authorization'), process.env.VIDEO_WORKER_SECRET)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const suppliedId = request.headers.get('x-worker-id');
  if (suppliedId !== null && !validWorkerId(suppliedId)) {
    return NextResponse.json({ error: 'invalid-worker-id' }, { status: 400 });
  }
  const workerId = suppliedId ?? 'worker-' + randomUUID();

  try {
    const job = await claimVideoJob(workerId);
    if (!job) return new NextResponse(null, { status: 204 });
    return NextResponse.json({ job }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'claim-failed' }, { status: 503 });
  }
}
