import { describe, expect, it } from 'vitest';
import {
  buildAnalysisPrompt,
  extractResponseText,
  parseAnalysisJson,
} from '../lib/ai-analysis';

describe('bookmark AI analysis', () => {
  it('parses and sanitizes structured analysis', () => {
    const result = parseAnalysisJson(JSON.stringify({
      title: 'AI 工作流參考',
      summary_zh_hant: '呢篇帖文介紹一個自動化工作流。適合用作技術參考。',
      tags: ['AI', 'automation', 'AI'],
      related_projects: ['Token Pilot', 'Unknown project', 'Bookmark Pilot'],
      why_useful: '可以比較現有 agent workflow。',
      confidence: 0.83,
      primary_category: 'Automation & Systems',
      primary_tag: 'Agent Workflows',
      category_path: ['Automation & Systems', 'AI', 'Agent Workflows'],
      content_type: 'Reference',
      suggested_action: 'Try',
      taxonomy_confidence: 0.88,
    }));
    expect(result.tags).toEqual(['AI', 'automation']);
    expect(result.related_projects).toEqual(['Token Pilot', 'Bookmark Pilot']);
    expect(result.confidence).toBe(0.83);
  });

  it('rejects invalid JSON and out-of-range confidence', () => {
    expect(() => parseAnalysisJson('not json')).toThrow();
    expect(() => parseAnalysisJson(JSON.stringify({
      title: 'x',
      summary_zh_hant: 'x',
      tags: [],
      related_projects: [],
      why_useful: 'x',
      confidence: 2,
      primary_category: 'Technology',
      primary_tag: 'AI',
      category_path: ['Technology', 'AI'],
      content_type: 'Reference',
      suggested_action: 'Review',
      taxonomy_confidence: 0.8,
    }))).toThrow();
  });

  it('tells the model not to invent linked-article contents', () => {
    const prompt = buildAnalysisPrompt({
      text: 'Look at this useful article',
      author: 'example',
      source_url: 'https://x.com/i/status/123',
      raw_links: [{
        url: 'https://example.com/article',
        title: 'Example article',
        description: 'Metadata only',
      }],
    });
    expect(prompt).toContain('metadata only');
    expect(prompt).toContain('do not claim');
    expect(prompt).toContain('Traditional Chinese');
  });

  it('extracts output_text from a Responses API payload', () => {
    expect(extractResponseText({
      output: [{
        type: 'message',
        content: [{ type: 'output_text', text: '{"ok":true}' }],
      }],
    })).toBe('{"ok":true}');
  });
});
