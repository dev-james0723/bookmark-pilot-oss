import { describe, expect, it } from 'vitest';
import { buildLibraryChunks, timestampSeconds } from '../lib/library-chunks';

describe('library evidence chunks', () => {
  it('builds deterministic distinct evidence with partial transcript coverage', () => {
    const item = { id:'b1', title:'Title', text:'Body', ai_summary:'Summary', ai_tags:['AI'],
      video_transcript_excerpt:'Excerpt only', video_key_moments:[{ timestamp:'1:23', title:'Demo', detail:'Shows result' }] };
    const first = buildLibraryChunks(item); const second = buildLibraryChunks(item);
    expect(first).toEqual(second);
    expect(first.map(row => row.chunk_kind)).toEqual(['post','ai_summary','video_transcript','video_key_moment']);
    expect(first[2].metadata.coverage).toBe('partial');
    expect(first[3].start_seconds).toBe(83);
  });
  it('parses timestamps without fabricating invalid values', () => {
    expect(timestampSeconds('01:02:03')).toBe(3723); expect(timestampSeconds('bad')).toBeNull();
  });
});
