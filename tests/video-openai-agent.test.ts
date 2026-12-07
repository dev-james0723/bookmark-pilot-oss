import { describe, expect, it } from 'vitest';
import {
  enforceTranscriptContract,
  extractResponseText,
  parseEnvFile,
  selectFramePaths,
} from '../scripts/video-worker/run-agent-openai.mjs';

describe('OpenAI video agent helpers', () => {
  it('parses the approved Watch-it env format', () => {
    expect(
      parseEnvFile('OPENAI_API_KEY="secret"\nWATCH_DETAIL=balanced\n'),
    ).toEqual({
      OPENAI_API_KEY: 'secret',
      WATCH_DETAIL: 'balanced',
    });
  });

  it('uniformly bounds the multimodal frame payload', () => {
    const frames = Array.from(
      { length: 100 },
      (_, i) => '/tmp/frame-' + i + '.jpg',
    );
    const selected = selectFramePaths(frames, 24);
    expect(selected).toHaveLength(24);
    expect(selected[0]).toBe(frames[0]);
    expect(selected.at(-1)).toBe(frames.at(-1));
  });

  it('extracts structured Responses API output text', () => {
    expect(extractResponseText({ output_text: '{"ok":true}' }))
      .toBe('{"ok":true}');
    expect(extractResponseText({
      output: [{
        content: [{ type: 'output_text', text: '{"ok":true}' }],
      }],
    })).toBe('{"ok":true}');
  });

  it('forces transcript provenance to Watch-it ground truth', () => {
    const base = {
      transcript_source: 'whisper',
      spoken_highlights: [{
        timestamp: '00:01',
        quote_or_summary: 'x',
      }],
      analysis_limitations: '',
    };
    expect(
      enforceTranscriptContract(base, 'native_captions').transcript_source,
    ).toBe('native_captions');
    const none = enforceTranscriptContract(base, 'none');
    expect(none.transcript_source).toBe('none');
    expect(none.spoken_highlights).toEqual([]);
    expect(none.analysis_limitations)
      .toMatch(/transcript evidence was unavailable/i);
  });
});
