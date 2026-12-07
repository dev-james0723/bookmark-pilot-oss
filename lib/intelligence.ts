import { relevanceScore, type FocusSignal } from './taxonomy';

export type IntelligenceBookmark = {
  id: string;
  primary_category?: string | null;
  primary_tag?: string | null;
  content_type?: string | null;
  suggested_action?: string | null;
  taxonomy_confidence?: number | null;
  ai_related_projects?: string[] | null;
  ai_tags?: string[] | null;
  reading_state?: string | null;
  analysis_status?: string | null;
  first_seen_at: string;
  published_at?: string | null;
  author?: string | null;
  text?: string | null;
  source_url: string;
};

export type DailyPick = {
  item: IntelligenceBookmark;
  score: number;
  reasons: {
    relevance: number;
    freshness: number;
    actionability: number;
    resurfacing: number;
    diversityPenalty: number;
  };
};

function ageDays(value: string | null | undefined, now: Date) {
  if (!value) return 999;
  const stamp = Date.parse(value);
  if (!Number.isFinite(stamp)) return 999;
  return Math.max(0, (now.getTime() - stamp) / 86_400_000);
}

function freshness(item: IntelligenceBookmark, now: Date) {
  const days = ageDays(item.first_seen_at || item.published_at, now);
  return Math.max(0, 1 - days / 30);
}

function actionability(item: IntelligenceBookmark) {
  if (item.suggested_action === 'Implement') return 1;
  if (item.suggested_action === 'Try') return .9;
  if (item.suggested_action === 'Review') return .55;
  if (item.suggested_action === 'Reference') return .25;
  return .15;
}

function resurfacingScore(item: IntelligenceBookmark, now: Date) {
  const days = ageDays(item.first_seen_at, now);
  if ((item.reading_state ?? 'unread') !== 'unread') return 0;
  if (days < 7 || days > 120) return 0;
  if (['Try', 'Implement', 'Review'].includes(item.suggested_action ?? '')) return 1;
  return .45;
}

export function basePickScore(
  item: IntelligenceBookmark,
  focus: FocusSignal[],
  now: Date,
) {
  const rel = relevanceScore(item, focus);
  const fresh = freshness(item, now);
  const action = actionability(item);
  const resurface = resurfacingScore(item, now);
  const unread = (item.reading_state ?? 'unread') === 'unread' ? 1 : 0;
  const confidence = Math.max(0, Math.min(1, item.taxonomy_confidence ?? .5));
  const score =
    rel * .45 +
    fresh * .18 +
    action * .14 +
    unread * .08 +
    confidence * .05 +
    resurface * .10;
  return {
    score: Math.max(0, Math.min(1, score)),
    relevance: rel,
    freshness: fresh,
    actionability: action,
    resurfacing: resurface,
  };
}

function jaccard(a: string[], b: string[]) {
  const left = new Set(a.map(v => v.toLowerCase()).filter(Boolean));
  const right = new Set(b.map(v => v.toLowerCase()).filter(Boolean));
  const union = new Set([...left, ...right]);
  if (!union.size) return 0;
  let overlap = 0;
  for (const value of left) if (right.has(value)) overlap += 1;
  return overlap / union.size;
}

export function bookmarkSimilarity(a: IntelligenceBookmark, b: IntelligenceBookmark) {
  const sameTag = a.primary_tag && a.primary_tag === b.primary_tag ? .55 : 0;
  const sameCategory = a.primary_category && a.primary_category === b.primary_category ? .15 : 0;
  const projects = jaccard(a.ai_related_projects ?? [], b.ai_related_projects ?? []) * .15;
  const tags = jaccard(a.ai_tags ?? [], b.ai_tags ?? []) * .15;
  return Math.min(1, sameTag + sameCategory + projects + tags);
}

export function selectDailyPicks(
  items: IntelligenceBookmark[],
  focus: FocusSignal[],
  now = new Date(),
  count = 5,
): DailyPick[] {
  const candidates = items
    .filter(item => item.suggested_action !== 'Archive')
    .map(item => ({ item, base: basePickScore(item, focus, now) }))
    .sort((a, b) => b.base.score - a.base.score);

  const selected: DailyPick[] = [];
  while (candidates.length && selected.length < count) {
    let bestIndex = 0;
    let bestValue = -Infinity;
    let bestPenalty = 0;

    candidates.forEach((candidate, index) => {
      const maxSimilarity = selected.length
        ? Math.max(...selected.map(pick => bookmarkSimilarity(candidate.item, pick.item)))
        : 0;
      const value = selected.length
        ? .60 * candidate.base.score - .40 * maxSimilarity
        : candidate.base.score;
      if (value > bestValue) {
        bestValue = value;
        bestIndex = index;
        bestPenalty = maxSimilarity;
      }
    });

    const [winner] = candidates.splice(bestIndex, 1);
    selected.push({
      item: winner.item,
      score: Number(winner.base.score.toFixed(4)),
      reasons: {
        relevance: Number(winner.base.relevance.toFixed(4)),
        freshness: Number(winner.base.freshness.toFixed(4)),
        actionability: Number(winner.base.actionability.toFixed(4)),
        resurfacing: Number(winner.base.resurfacing.toFixed(4)),
        diversityPenalty: Number(bestPenalty.toFixed(4)),
      },
    });
  }
  return selected;
}

export function groupClusters(items: IntelligenceBookmark[]) {
  const groups = new Map<string, IntelligenceBookmark[]>();
  for (const item of items) {
    const category = item.primary_category || 'Unsorted';
    const tag = item.primary_tag || 'Unsorted';
    const key = category + '::' + tag;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.entries()]
    .filter(([, rows]) => rows.length >= 2)
    .map(([key, rows]) => ({ key, count: rows.length, items: rows }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

export function findResearchGaps(
  items: IntelligenceBookmark[],
  focus: FocusSignal[],
) {
  return focus
    .map(signal => {
      const count = items.filter(item => {
        if (signal.kind === 'project') {
          return (item.ai_related_projects ?? []).some(
            value => value.toLowerCase() === signal.label.toLowerCase(),
          );
        }
        return [
          item.primary_tag ?? '',
          ...(item.ai_tags ?? []),
        ].some(value => value.toLowerCase() === signal.label.toLowerCase());
      }).length;
      return { ...signal, count, gapScore: signal.weight / Math.max(1, count + .5) };
    })
    .filter(row => row.count <= 1)
    .sort((a, b) => b.gapScore - a.gapScore);
}

export function selectResurfacing(
  items: IntelligenceBookmark[],
  now = new Date(),
  limit = 5,
) {
  return items
    .map(item => ({ item, score: resurfacingScore(item, now) }))
    .filter(row => row.score > 0)
    .sort((a, b) => b.score - a.score || Date.parse(a.item.first_seen_at) - Date.parse(b.item.first_seen_at))
    .slice(0, limit)
    .map(row => row.item);
}

export type ProjectRadarHit = { item: IntelligenceBookmark; project: string; score: number; reason: string };

export function selectProjectRadar(items: IntelligenceBookmark[], focus: FocusSignal[], limit = 6): ProjectRadarHit[] {
  const projects = focus.filter(signal => signal.kind === 'project' && signal.weight > 0);
  return items.flatMap(item => projects.map(signal => {
    const declared = (item.ai_related_projects ?? []).some(value => value.toLowerCase() === signal.label.toLowerCase());
    const text = [item.primary_tag, item.primary_category, ...(item.ai_tags ?? []), item.text]
      .filter(Boolean).join(' ').toLowerCase();
    const mentioned = text.includes(signal.label.toLowerCase());
    const score = Math.min(1, signal.weight * (declared ? 1 : mentioned ? .72 : 0));
    return { item, project: signal.label, score,
      reason: declared ? `Tagged for ${signal.label} and aligned with your active focus.`
        : `Mentions ${signal.label} and matches your active project focus.` };
  })).filter(hit => hit.score >= .45)
    .sort((a,b) => b.score - a.score || Date.parse(b.item.first_seen_at) - Date.parse(a.item.first_seen_at))
    .slice(0, limit);
}

export function buildDailyBrief(
  items: IntelligenceBookmark[],
  focus: FocusSignal[],
  now = new Date(),
) {
  const counts = new Map<string, number>();
  for (const item of items) {
    const category = item.primary_category || 'Unsorted';
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  const topCategories = [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);
  const picks = selectDailyPicks(items, focus, now, 5);
  const gaps = findResearchGaps(items, focus).slice(0, 3);
  const clusters = groupClusters(items).slice(0, 3);
  const resurfacing = selectResurfacing(items, now, 3);
  const parts = [
    '今日 Library 有 ' + items.length + ' 個可用 bookmarks。',
    picks.length ? '每日精選 ' + picks.length + ' 個，優先兼顧你近期工作同內容多樣性。' : '',
    gaps.length ? '目前有 ' + gaps.length + ' 個 focus area 資料覆蓋偏少。' : '',
    resurfacing.length ? '另有 ' + resurfacing.length + ' 個舊收藏值得重新睇。' : '',
  ].filter(Boolean);

  return {
    generatedAt: now.toISOString(),
    total: items.length,
    topCategories,
    picks,
    gaps,
    clusters,
    resurfacing,
    text: parts.join(' '),
  };
}
