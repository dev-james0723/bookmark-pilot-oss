import { describe, expect, it } from 'vitest';
import {
  buildDailyBrief,
  findResearchGaps,
  groupClusters,
  selectDailyPicks,
  selectProjectRadar,
  selectResurfacing,
} from '../lib/intelligence';

const focus = [
  { label: 'D Festival', kind: 'project' as const, weight: 1 },
  { label: 'Frontend Motion', kind: 'topic' as const, weight: 0.9 },
];

const items = [
  {
    id: '1', primary_category: 'Design', primary_tag: 'Frontend Motion',
    content_type: 'Tutorial', suggested_action: 'Try', taxonomy_confidence: .9,
    ai_related_projects: ['D Festival'], ai_tags: ['GSAP'], reading_state: 'unread',
    first_seen_at: '2026-09-24T10:00:00Z', published_at: '2026-09-24T09:00:00Z',
    author: 'a', text: 'GSAP Flip tutorial', source_url: 'https://x.com/i/status/1',
  },
  {
    id: '2', primary_category: 'Design', primary_tag: 'Frontend Motion',
    content_type: 'Tutorial', suggested_action: 'Try', taxonomy_confidence: .9,
    ai_related_projects: ['D Festival'], ai_tags: ['GSAP'], reading_state: 'unread',
    first_seen_at: '2026-09-24T09:00:00Z', published_at: '2026-09-24T08:00:00Z',
    author: 'b', text: 'Another animation tutorial', source_url: 'https://x.com/i/status/2',
  },
  {
    id: '3', primary_category: 'Automation & Systems', primary_tag: 'AI Agents',
    content_type: 'Research', suggested_action: 'Review', taxonomy_confidence: .8,
    ai_related_projects: ['Token Pilot'], ai_tags: ['agents'], reading_state: 'unread',
    first_seen_at: '2026-09-23T09:00:00Z', published_at: '2026-09-23T08:00:00Z',
    author: 'c', text: 'Agent memory patterns', source_url: 'https://x.com/i/status/3',
  },
];

describe('library intelligence', () => {
  it('selects relevant picks but diversifies repeated topics', () => {
    const picks = selectDailyPicks(items, focus, new Date('2026-09-24T12:00:00Z'), 2);
    expect(picks).toHaveLength(2);
    expect(picks[0].item.id).toBe('1');
    expect(new Set(picks.map(p => p.item.primary_tag)).size).toBe(2);
  });

  it('groups semantic-lite clusters by stable primary tag', () => {
    const clusters = groupClusters(items);
    expect(clusters[0]).toMatchObject({ key: 'Design::Frontend Motion', count: 2 });
  });

  it('finds focus areas with little library coverage', () => {
    const gaps = findResearchGaps(items, [
      ...focus,
      { label: 'Video Workflow', kind: 'topic' as const, weight: .8 },
    ]);
    expect(gaps.some(g => g.label === 'Video Workflow')).toBe(true);
  });

  it('resurfaces old unread/actionable items', () => {
    const old = [{ ...items[2], first_seen_at: '2026-08-30T09:00:00Z', suggested_action: 'Try' }];
    expect(selectResurfacing(old, new Date('2026-09-24T12:00:00Z'))[0]?.id).toBe('3');
  });

  it('builds a compact daily brief payload', () => {
    const brief = buildDailyBrief(items, focus, new Date('2026-09-24T12:00:00Z'));
    expect(brief.total).toBe(3);
    expect(brief.topCategories[0].label).toBe('Design');
    expect(brief.text).toContain('3');
  });

  it('explains project radar matches using existing focus signals', () => {
    const radar = selectProjectRadar(items, focus);
    expect(radar[0]).toMatchObject({ project: 'D Festival' });
    expect(radar[0].reason).toContain('D Festival');
  });
});
