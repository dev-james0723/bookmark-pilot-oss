import {
  createNotification,
  getNotificationRules,
  listFocusSignals,
  listNotifications,
  listStoredBookmarks,
  listDailyPicks,
  saveBrief,
  saveDailyIntelligence,
  updateNotification,
} from './store';
import {
  buildDailyBrief,
  groupClusters,
  selectResurfacing,
  type IntelligenceBookmark,
} from './intelligence';
import { detroitClock, inQuietHours, localDetroitDate } from './notification-policy';
import { sendWebPush } from './push';
import { sendDigestEmail } from './email';
import { emitAgentXEvent } from './agent-x/server-events';
import type { BookmarkRecord } from './agent-x/contracts';

type DailyPickEntry = { bookmark_pilot_bookmarks?: Partial<BookmarkRecord> | null };

type DeliveryNotification = {
  id: string;
  created_at: string;
  status: 'unread' | 'read' | 'dismissed';
  delivered_push_at: string | null;
  delivered_email_at: string | null;
  severity: 'normal' | 'high';
  type: string;
  title: string;
  body: string;
  href: string | null;
  data: Record<string, unknown> | null;
};

function lightweightBrief(brief: ReturnType<typeof buildDailyBrief>) {
  return {
    generatedAt: brief.generatedAt,
    total: brief.total,
    topCategories: brief.topCategories.slice(0, 5),
    pickIds: brief.picks.map(pick => pick.item.id),
    gaps: brief.gaps.map(gap => ({
      label: gap.label,
      kind: gap.kind,
      count: gap.count,
      weight: gap.weight,
    })),
    clusters: brief.clusters.map(cluster => ({
      key: cluster.key,
      count: cluster.count,
      ids: cluster.items.map(item => item.id),
    })),
    resurfacingIds: brief.resurfacing.map(item => item.id),
  };
}

function weeklyText(
  items: IntelligenceBookmark[],
  focus: Array<{ label: string; kind: 'project' | 'topic'; weight: number }>,
  now: Date,
) {
  const clusters = groupClusters(items).slice(0, 5);
  const resurfacing = selectResurfacing(items, now, 5);
  const active = focus.slice(0, 4).map(row => row.label).join(' · ');
  return [
    'Weekly Review：Library 而家有 ' + items.length + ' 個 bookmarks。',
    clusters.length
      ? '最大研究群組：' + clusters.map(row => row.key.split('::')[1] + ' (' + row.count + ')').join('、') + '。'
      : '',
    active ? '近期工作焦點：' + active + '。' : '',
    resurfacing.length ? '有 ' + resurfacing.length + ' 個舊收藏值得重新處理。' : '',
  ].filter(Boolean).join(' ');
}

export async function runProactiveLibrary(now = new Date()) {
  const [rawItems, focus, rules] = await Promise.all([
    listStoredBookmarks(1000),
    listFocusSignals(),
    getNotificationRules(),
  ]);
  const items = rawItems as IntelligenceBookmark[];
  const brief = buildDailyBrief(items, focus, now);
  const date = localDetroitDate(now);
  const agentX = await emitAgentXEvent({ type: 'daily.intelligence.requested', now }).catch(() => ({ status: 'unavailable', insights: [] }));

  await saveDailyIntelligence(
    date,
    brief.picks.map(pick => ({
      bookmark_id: pick.item.id,
      score: pick.score,
      reasons: pick.reasons,
    })),
    {
      payload: { ...lightweightBrief(brief), agent_x: agentX },
      rendered_text: brief.text,
    },
  );

  let dailyNotification = null;
  if (rules.daily_digest) {
    dailyNotification = await createNotification({
      type: 'daily_brief',
      title: '每日精選已準備好',
      body: brief.text,
      href: '/today',
      severity: brief.picks[0]?.reasons.relevance >= .72 ? 'high' : 'normal',
      data: {
        pick_ids: brief.picks.map(pick => pick.item.id),
        top_category: brief.topCategories[0]?.label ?? null,
      },
      dedupe_key: 'daily:' + date,
    });
  }

  let weekly = null;
  const clock = detroitClock(now);
  if (clock.weekday === 'Sun' && rules.weekly_review) {
    const rendered = weeklyText(items, focus, now);
    const payload = {
      total: items.length,
      clusters: groupClusters(items).slice(0, 5).map(row => ({
        key: row.key,
        count: row.count,
      })),
      resurfacing_ids: selectResurfacing(items, now, 5).map(row => row.id),
      focus: focus.slice(0, 8),
    };
    await saveBrief('weekly', date, payload, rendered);
    weekly = await createNotification({
      type: 'weekly_review',
      title: 'Weekly Library Review',
      body: rendered,
      href: '/review',
      severity: 'normal',
      data: payload,
      dedupe_key: 'weekly:' + date,
    });
  }

  return {
    date,
    picks: brief.picks.length,
    gaps: brief.gaps.length,
    clusters: brief.clusters.length,
    resurfacing: brief.resurfacing.length,
    dailyNotification: !!dailyNotification,
    weeklyNotification: !!weekly,
  };
}

export async function deliverPendingNotifications(now = new Date()) {
  const rules = await getNotificationRules();
  const clock = detroitClock(now);
  if (inQuietHours(rules.quiet_start, rules.quiet_end, clock.time)) {
    return {
      date: clock.date,
      pending: 0,
      pushSent: 0,
      emailSent: 0,
      skipped: true,
      reason: 'quiet-hours',
    };
  }
  const rows: DeliveryNotification[] = await listNotifications(40);
  const date = localDetroitDate(now);
  const appUrl = process.env.APP_URL || 'http://localhost:3000';

  const pending = rows.filter(row => {
    if (row.status === 'dismissed') return false;
    const created = new Date(row.created_at);
    return localDetroitDate(created) === date
      && (!row.delivered_push_at || !row.delivered_email_at);
  });

  let pushSent = 0;
  let emailSent = 0;

  for (const row of pending) {
    if (rules.push_enabled && !row.delivered_push_at) {
      if (!rules.high_relevance_only || row.severity === 'high' || row.type === 'daily_brief') {
        const result = await sendWebPush({
          title: row.title,
          body: row.body,
          href: row.href ? appUrl + row.href : appUrl,
          tag: row.type + ':' + row.id,
        });
        if (result.sent > 0) {
          pushSent += result.sent;
          await updateNotification(row.id, {
            delivered_push_at: now.toISOString(),
          });
        }
      }
    }

    if (
      rules.email_enabled
      && rules.email_address
      && !row.delivered_email_at
      && (
        row.type === 'daily_brief'
        || row.type === 'weekly_review'
        || row.type === 'video_analysis_complete'
      )
    ) {
      const dailyRows: DailyPickEntry[] = row.type === 'daily_brief'
        ? await listDailyPicks(date)
        : [];
      const result = await sendDigestEmail({
        to: rules.email_address,
        subject: row.title,
        text: row.body,
        href: row.href ? appUrl + row.href : appUrl,
        variant: row.type === 'weekly_review'
          ? 'weekly'
          : row.type === 'video_analysis_complete'
            ? 'video'
            : 'daily',
        stats: row.type === 'daily_brief'
          ? [
              { label: 'Daily picks', value: String(dailyRows.length || 5) },
              { label: 'Priority', value: row.severity === 'high' ? 'High' : 'Normal' },
              ...(row.data?.top_category ? [{ label: 'Top topic', value: String(row.data.top_category) }] : []),
            ]
          : row.type === 'video_analysis_complete'
            ? [
                { label: 'Videos ready', value: String(row.data?.count || 1) },
                { label: 'Source', value: 'Watch It' },
                { label: 'Status', value: 'Complete' },
              ]
            : [{ label: 'Type', value: 'Weekly' }],
        items: row.type === 'daily_brief'
          ? dailyRows.slice(0, 5).map(entry => {
              const item = entry.bookmark_pilot_bookmarks || {};
              return {
                eyebrow: item.primary_category || 'Saved research',
                title: item.ai_title || item.primary_tag || item.title || 'Saved X post',
                note: item.ai_why_useful || item.ai_summary || item.text?.slice(0, 180) || '',
              };
            })
          : undefined,
      });
      if (result.sent) {
        emailSent += 1;
        await updateNotification(row.id, {
          delivered_email_at: now.toISOString(),
        });
      }
    }
  }

  return {
    date,
    pending: pending.length,
    pushSent,
    emailSent,
    pushConfigured: !!(
      process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
      && process.env.VAPID_PRIVATE_KEY
      && process.env.VAPID_SUBJECT
    ),
    emailConfigured: !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM),
  };
}
