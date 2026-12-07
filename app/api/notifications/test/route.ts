import { NextRequest, NextResponse } from 'next/server';
import { sendDigestEmail } from '../../../../lib/email';
import { localDetroitDate } from '../../../../lib/notification-policy';
import { requireOwnerApi } from '../../../../lib/owner-api';
import { getNotificationRules, listDailyPicks } from '../../../../lib/store';
import type { BookmarkRecord } from '../../../../lib/agent-x/contracts';

type DailyPickEntry = { bookmark_pilot_bookmarks?: Partial<BookmarkRecord> | null };

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const expectedCron = process.env.CRON_SECRET;
  const serverAuthorized = !!expectedCron
    && request.headers.get('authorization') === 'Bearer ' + expectedCron;

  if (!serverAuthorized) {
    const owner = requireOwnerApi(request);
    if ('response' in owner) return owner.response;
  }

  const rules = await getNotificationRules();
  if (!rules.email_address) {
    return NextResponse.json({ error: 'email-address-required' }, { status: 400 });
  }

  const rows: DailyPickEntry[] = await listDailyPicks(localDetroitDate(new Date()));
  const result = await sendDigestEmail({
    to: rules.email_address,
    subject: 'Bookmark Pilot · Test Daily Brief',
    text: '呢封係 Bookmark Pilot production email pipeline 嘅測試。之後每日 briefing 會沿用同一套 Taste-designed editorial layout。',
    href: (process.env.APP_URL || 'http://localhost:3000') + '/today',
    variant: 'daily',
    stats: [
      { label: 'Daily picks', value: String(rows.length || 5) },
      { label: 'Source', value: 'Live X' },
      { label: 'Mode', value: 'Private' },
    ],
    items: rows.slice(0, 5).map(entry => {
      const item = entry.bookmark_pilot_bookmarks || {};
      return {
        eyebrow: item.primary_category || 'Saved research',
        title: item.ai_title || item.primary_tag || item.title || 'Saved X post',
        note: item.ai_why_useful || item.ai_summary || item.text?.slice(0, 180) || '',
      };
    }),
  });

  if (!result.sent) {
    return NextResponse.json(result, { status: 502 });
  }
  return NextResponse.json(result);
}
