import { NextResponse } from 'next/server';
import { analyzePendingBookmarks } from '../../../../lib/analysis-worker';
import { runProactiveLibrary } from '../../../../lib/proactive';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET;
  if (!expected || request.headers.get('authorization') !== 'Bearer ' + expected) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const result: Record<string, unknown> = {};

  try {
    result.analysis = await analyzePendingBookmarks(50);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'analysis-failed';
    console.error('bookmark-maintenance-analysis', message);
    result.analysis = { error: message };
  }

  try {
    result.intelligence = await runProactiveLibrary(new Date());
  } catch (error) {
    const message = error instanceof Error ? error.message : 'intelligence-failed';
    console.error('bookmark-maintenance-intelligence', message);
    result.intelligence = { error: message };
  }

  return NextResponse.json(result);
}
