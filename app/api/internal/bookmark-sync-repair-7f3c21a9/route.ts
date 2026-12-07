import { NextResponse } from 'next/server';
import { runDailyBookmarkPipeline } from '../../../../lib/daily-bookmark-pipeline';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET;
  const supplied = request.headers.get('authorization');
  if (!expected || supplied !== 'Bearer ' + expected) {
    return new NextResponse(null, { status: 404 });
  }

  const url = new URL(request.url);
  if (url.searchParams.get('run') !== '1') {
    return NextResponse.json({ ok: true, repairProbe: true });
  }

  try {
    const result = await runDailyBookmarkPipeline(new Date(), {
      analysisMaxDurationMs: 180_000,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'sync-failed';
    return NextResponse.json({ ok: false, error: message }, { status: 503 });
  }
}
