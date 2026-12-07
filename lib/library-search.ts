import type { IntelligenceBookmark } from './intelligence';

export function searchTokens(value: string) {
  return [...new Set(
    value.toLowerCase()
      .replace(/[^a-z0-9\u3400-\u9fff]+/gi, ' ')
      .split(/\s+/)
      .filter(token => token.length > 1),
  )];
}

export function searchLibrary(
  query: string,
  items: Array<IntelligenceBookmark & { title?: string; ai_title?: string; ai_summary?:string;ai_why_useful?:string;notes?: string; video_transcript_excerpt?: string; video_summary?: string }>,
  limit = 8,
) {
  const q = searchTokens(query);
  if (!q.length) return [];

  return items
    .map(item => {
      const weighted = [
        [item.primary_tag ?? '', 4],
        [item.primary_category ?? '', 2],
        [(item.ai_related_projects ?? []).join(' '), 3],
        [(item.ai_tags ?? []).join(' '), 3],
        [item.text ?? '', 1],
        [item.title ?? '', 2], [item.ai_title ?? '', 2],
        [item.ai_summary ?? '', 1], [item.ai_why_useful ?? '', 1],
        [item.notes ?? '', 2], [item.video_transcript_excerpt ?? '', 1], [item.video_summary ?? '', 1],
      ] as const;
      let score = 0;
      for (const [value, weight] of weighted) {
        const hay = value.toLowerCase();
        for (const token of q) if (hay.includes(token)) score += weight;
      }
      return { item, score };
    })
    .filter(row => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
