import { describe, expect, it } from 'vitest';
import { getVideoPanelViewModel } from '../app/(app)/library/video-analysis-panel';

describe('getVideoPanelViewModel', () => {
  it('returns none for a non-video bookmark', () => {
    expect(getVideoPanelViewModel(null)).toEqual({ kind: 'none' });
    expect(getVideoPanelViewModel(undefined)).toEqual({ kind: 'none' });
  });

  it('labels a pending video analysis', () => {
    const model = getVideoPanelViewModel({
      status: 'pending',
      duration_ms: null,
      summary_zh_hant: null,
      key_points: null,
      visual_highlights: null,
      spoken_highlights: null,
      why_useful: null,
      analysis_limitations: null,
    });
    expect(model).toEqual({ kind: 'pending', label: 'Video analysis pending' });
  });

  it('labels a processing video analysis', () => {
    const model = getVideoPanelViewModel({
      status: 'processing',
      duration_ms: null,
      summary_zh_hant: null,
      key_points: null,
      visual_highlights: null,
      spoken_highlights: null,
      why_useful: null,
      analysis_limitations: null,
    });
    expect(model).toEqual({ kind: 'processing', label: 'Agent is watching this video' });
  });

  it('labels a failed video analysis with a neutral retry message', () => {
    const model = getVideoPanelViewModel({
      status: 'failed',
      duration_ms: null,
      summary_zh_hant: null,
      key_points: null,
      visual_highlights: null,
      spoken_highlights: null,
      why_useful: null,
      analysis_limitations: null,
    });
    expect(model).toEqual({ kind: 'failed', label: 'Video analysis failed — retry available' });
  });

  it('labels an unavailable video truthfully', () => {
    const model = getVideoPanelViewModel({
      status: 'unavailable',
      duration_ms: null,
      summary_zh_hant: null,
      key_points: null,
      visual_highlights: null,
      spoken_highlights: null,
      why_useful: null,
      analysis_limitations: null,
    });
    expect(model).toEqual({ kind: 'unavailable', label: 'Video unavailable to Watch-it' });
  });

  it('never renders a completed summary unless status is complete', () => {
    const model = getVideoPanelViewModel({
      status: 'processing',
      duration_ms: 42000,
      summary_zh_hant: '呢個係一個測試摘要，唔應該顯示出嚟。',
      key_points: [{ timestamp: '00:03', title: 'x', detail: 'y' }],
      visual_highlights: [],
      spoken_highlights: [],
      why_useful: 'x',
      analysis_limitations: '',
    });
    expect(model.kind).toBe('processing');
    expect(model).not.toHaveProperty('summary');
  });

  it('builds the complete view model with duration, key-point count and first four key points', () => {
    const keyPoints = [
      { timestamp: '00:03', title: 'A', detail: 'detail a' },
      { timestamp: '00:11', title: 'B', detail: 'detail b' },
      { timestamp: '00:24', title: 'C', detail: 'detail c' },
      { timestamp: '00:40', title: 'D', detail: 'detail d' },
      { timestamp: '00:55', title: 'E', detail: 'detail e' },
    ];
    const model = getVideoPanelViewModel({
      status: 'complete',
      duration_ms: 65000,
      summary_zh_hant: '影片展示一個設計工作流。',
      key_points: keyPoints,
      visual_highlights: [{ timestamp: '00:11', observation: '畫面顯示編輯器。' }],
      spoken_highlights: [{ timestamp: '00:06', quote_or_summary: '講者介紹主題。' }],
      why_useful: '可作為 workflow 參考。',
      analysis_limitations: '',
    });
    expect(model.kind).toBe('complete');
    if (model.kind !== 'complete') throw new Error('expected complete');
    expect(model.label).toBe('VIDEO WATCHED');
    expect(model.durationLabel).toBe('1:05');
    expect(model.keyPointCount).toBe(5);
    expect(model.keyPoints).toHaveLength(4);
    expect(model.keyPoints[3].title).toBe('D');
    expect(model.summary).toBe('影片展示一個設計工作流。');
    expect(model.visualHighlights).toHaveLength(1);
    expect(model.spokenHighlights).toHaveLength(1);
    expect(model.whyUseful).toBe('可作為 workflow 參考。');
    expect(model.limitations).toBeNull();
  });

  it('surfaces non-empty analysis limitations but hides empty ones', () => {
    const withLimitations = getVideoPanelViewModel({
      status: 'complete',
      duration_ms: 10000,
      summary_zh_hant: 's',
      key_points: [],
      visual_highlights: [],
      spoken_highlights: [],
      why_useful: 'w',
      analysis_limitations: '冇字幕，靠 Whisper 轉錄，可能有誤。',
    });
    if (withLimitations.kind !== 'complete') throw new Error('expected complete');
    expect(withLimitations.limitations).toBe('冇字幕，靠 Whisper 轉錄，可能有誤。');

    const withoutLimitations = getVideoPanelViewModel({
      status: 'complete',
      duration_ms: 10000,
      summary_zh_hant: 's',
      key_points: [],
      visual_highlights: [],
      spoken_highlights: [],
      why_useful: 'w',
      analysis_limitations: '   ',
    });
    if (withoutLimitations.kind !== 'complete') throw new Error('expected complete');
    expect(withoutLimitations.limitations).toBeNull();
  });
});
