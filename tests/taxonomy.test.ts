import { describe, expect, it } from 'vitest';
import {
  categoryMeta,
  smartViewMatch,
  relevanceScore,
  fallbackTaxonomy,
  type BookmarkForFilter,
  type FocusSignal,
} from '../lib/taxonomy';

const base: BookmarkForFilter = {
  primary_category: 'Design',
  primary_tag: 'Frontend Motion',
  content_type: 'Tutorial',
  suggested_action: 'Try',
  taxonomy_confidence: 0.9,
  ai_related_projects: ['D Festival'],
  ai_tags: ['GSAP', 'Animation'],
  reading_state: 'unread',
  analysis_status: 'complete',
};

const focus: FocusSignal[] = [
  { label: 'D Festival', kind: 'project', weight: 1 },
  { label: 'Frontend Motion', kind: 'topic', weight: 0.9 },
];

describe('smart taxonomy', () => {
  it('maps parent categories to stable visual metadata', () => {
    expect(categoryMeta('Design').tone).toBe('violet');
    expect(categoryMeta('Technology').tone).toBe('blue');
  });

  it('scores current-work relevance from project and topic focus', () => {
    expect(relevanceScore(base, focus)).toBeGreaterThan(0.8);
  });

  it('supports composable smart views', () => {
    expect(smartViewMatch(base, 'for-you', focus)).toBe(true);
    expect(smartViewMatch(base, 'try-next', focus)).toBe(true);
    expect(smartViewMatch(base, 'needs-review', focus)).toBe(false);
  });

  it('falls back to a useful deterministic tag when AI is unavailable', () => {
    const value = fallbackTaxonomy({
      text: 'A GSAP Flip animation tutorial for responsive interfaces',
      tags: ['animation', 'frontend'],
      sourceUrl: 'https://x.com/i/status/123',
    });
    expect(value.primary_category).toBe('Design');
    expect(value.primary_tag).toBe('Frontend Motion');
    expect(value.content_type).toBe('Tutorial');
  });
});
