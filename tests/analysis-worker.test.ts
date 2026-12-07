import { describe, expect, it } from 'vitest';
import { processAnalysisBatch } from '../lib/analysis-worker';

describe('AI analysis worker', () => {
  it('isolates one failed analysis from the rest of the batch', async () => {
    const saved: string[] = [];
    const failed: string[] = [];
    const result = await processAnalysisBatch(
      [
        { id: '1', source_url: 'https://x.com/i/status/1', author: 'a', text: 'good', raw_links: [], analysis_status: 'pending' },
        { id: '2', source_url: 'https://x.com/i/status/2', author: 'b', text: 'bad', raw_links: [], analysis_status: 'pending' },
      ],
      {
        model: 'test-model',
        analyze: async item => {
          if (item.id === '2') throw new Error('provider-failed');
          return {
            title: 'Title',
            summary_zh_hant: '摘要',
            tags: ['AI'],
            related_projects: ['Bookmark Pilot'],
            why_useful: '有用',
            confidence: 0.9,
            primary_category: 'Technology',
            primary_tag: 'AI Agents',
            category_path: ['Technology', 'AI', 'AI Agents'],
            content_type: 'Reference',
            suggested_action: 'Reference',
            taxonomy_confidence: 0.9,
          };
        },
        save: async id => { saved.push(id); },
        fail: async id => { failed.push(id); },
      },
    );
    expect(result).toEqual({ attempted: 2, completed: 1, failed: 1 });
    expect(saved).toEqual(['1']);
    expect(failed).toEqual(['2']);
  });
});
