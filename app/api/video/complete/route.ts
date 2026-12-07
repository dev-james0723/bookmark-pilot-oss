import { NextRequest, NextResponse } from 'next/server';
import { deliverPendingNotifications } from '../../../../lib/proactive';
import { createNotification } from '../../../../lib/store';
import { emitAgentXEvent } from '../../../../lib/agent-x/server-events';

export const runtime = 'nodejs';
export const maxDuration = 120;

type CompletedVideoItem = {
  id: string;
  title?: unknown;
  primary_tag?: unknown;
};

function isCompletedVideoItem(value: unknown): value is CompletedVideoItem {
  return !!value && typeof value === 'object'
    && 'id' in value && typeof value.id === 'string';
}

export async function POST(request: NextRequest) {
  const expected = process.env.VIDEO_WORKER_SECRET;
  const supplied = request.headers.get('authorization');
  if (!expected || supplied !== 'Bearer ' + expected) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const items: CompletedVideoItem[] = Array.isArray(body.items)
    ? body.items.slice(0, 10).filter(isCompletedVideoItem)
    : [];
  if (!items.length) {
    return NextResponse.json({ error: 'items-required' }, { status: 400 });
  }

  const count = items.length;
  await emitAgentXEvent({ type: 'video.analysis.completed', bookmarkIds: items.map(item => item.id) }).catch(() => undefined);
  const titles = items
    .map(item => String(item.title || item.primary_tag || 'Saved video').slice(0, 100))
    .slice(0, 3);
  const bodyText = count === 1
    ? 'Watch It 已完成：' + titles[0]
    : 'Watch It 已完成 ' + count + ' 條影片' + (titles.length ? '：' + titles.join('、') : '');

  const notification = await createNotification({
    type: 'video_analysis_complete',
    title: count === 1 ? 'Video analysis ready' : count + ' videos analyzed',
    body: bodyText,
    href: '/library?video=watched',
    severity: 'high',
    data: {
      bookmark_ids: items.map(item => item.id),
      count,
    },
    dedupe_key: 'video-batch:' + items.map(item => item.id).sort().join(','),
  });

  let delivery: unknown = null;
  try {
    delivery = await deliverPendingNotifications(new Date());
  } catch (error) {
    delivery = {
      error: error instanceof Error ? error.message : 'delivery-failed',
    };
  }

  return NextResponse.json({
    ok: true,
    duplicate: !!notification.duplicate,
    delivery,
  });
}
