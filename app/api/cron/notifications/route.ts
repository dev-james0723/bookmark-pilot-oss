import { NextResponse } from 'next/server';
import { detroitClock } from '../../../../lib/notification-policy';
import { deliverPendingNotifications } from '../../../../lib/proactive';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET;
  if (!expected || request.headers.get('authorization') !== 'Bearer ' + expected) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  if (!detroitClock(new Date()).time.startsWith('08:')) {
    return NextResponse.json({ skipped: true, reason: 'outside-detroit-8am' });
  }
  try {
    return NextResponse.json(await deliverPendingNotifications(new Date()));
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'delivery-failed',
    }, { status: 503 });
  }
}
