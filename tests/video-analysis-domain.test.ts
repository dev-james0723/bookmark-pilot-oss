import { describe, expect, it } from 'vitest';
import {
  videoAnalysisResultSchema,
  videoContentHash,
  type VideoDescriptor,
} from '../lib/video-analysis';

describe('video analysis domain', () => {
  const video: VideoDescriptor = {
    media_key: '7_abc',
    media_type: 'video',
    duration_ms: 42000,
    preview_url: 'https://pbs.twimg.com/ext_tw_video_thumb/x.jpg',
  };

  it('hashes stable video metadata deterministically', () => {
    expect(videoContentHash(video)).toBe(videoContentHash({ ...video }));
    expect(videoContentHash({ ...video, duration_ms: 43000 }))
      .not.toBe(videoContentHash(video));
  });

  it('validates timestamped structured video output', () => {
    const parsed = videoAnalysisResultSchema.parse({
      summary_zh_hant: '影片展示一個設計工作流。',
      key_points: [{ timestamp: '00:03', title: '開始', detail: '展示介面。' }],
      visual_highlights: [{ timestamp: '00:03', observation: '畫面顯示編輯器。' }],
      spoken_highlights: [],
      why_useful: '可作為 Bookmark Pilot 的 workflow 參考。',
      relevant_projects: ['Bookmark Pilot'],
      confidence: 0.9,
      transcript_source: 'native_captions',
      analysis_limitations: '',
    });
    expect(parsed.confidence).toBe(0.9);
  });

  it('rejects invented project names and malformed timestamps', () => {
    expect(() => videoAnalysisResultSchema.parse({
      summary_zh_hant: 'x',
      key_points: [{ timestamp: 'three seconds', title: 'x', detail: 'x' }],
      visual_highlights: [],
      spoken_highlights: [],
      why_useful: 'x',
      relevant_projects: ['Unknown project'],
      confidence: 2,
      transcript_source: 'native_captions',
      analysis_limitations: '',
    })).toThrow();
  });
});
