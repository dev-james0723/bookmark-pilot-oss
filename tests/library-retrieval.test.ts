import { describe, expect, it } from 'vitest';
import { deterministicAnswer, videoEvidenceHref, type EvidenceResult } from '../lib/library-evidence';

const evidence: EvidenceResult = {
  bookmark_id:'video-1', chunk_id:'chunk-1', score:.9, semantic_score:.9, lexical_score:0,
  title:'Video evidence', source_url:'https://x.com/i/status/1', excerpt:'Stored evidence',
  chunk_kind:'video_key_moment', start_seconds:83, end_seconds:null, project:'Bookmark Pilot',
  category:'Technology', tags:['video'], reason:'Meaning match',
};

describe('grounded retrieval response helpers', () => {
  it('does not synthesize a factual claim when no answer model is configured', () => {
    expect(deterministicAnswer([evidence])).toBe('I found 1 relevant item in your library.');
    expect(deterministicAnswer([])).toContain('could not find');
  });
  it('deep-links timestamped video evidence to the existing library detail view', () => {
    expect(videoEvidenceHref(evidence)).toBe('/library?bookmark=video-1&t=83');
  });
});
