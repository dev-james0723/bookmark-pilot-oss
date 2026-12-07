import { NextResponse } from 'next/server';
import { runDailyBookmarkPipeline } from '../../../../lib/daily-bookmark-pipeline';
import { isDetroitFiveAM } from '../../../../lib/sync';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET;
  const supplied = request.headers.get('authorization');
  if (!expected || supplied !== 'Bearer ' + expected) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const now = new Date();
  if (!isDetroitFiveAM(now)) {
    return NextResponse.json({ skipped: true, reason: 'outside-detroit-5am' });
  }

  try {
    const result = await runDailyBookmarkPipeline(now);
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'sync-failed',
    }, { status: 503 });
  }
}
