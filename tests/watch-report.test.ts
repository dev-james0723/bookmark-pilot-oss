import { describe, expect, it } from 'vitest';
import { parseWatchReport } from '../scripts/video-worker/watch-report.mjs';

const CAPTIONS_REPORT = `# watch: video report
- **Duration:** 00:42 (42.0s)
- **Frames:** 2 selected from 5 candidates (scene)
- **Transcript:** 1 segments (captions)
## Frames
- \`/tmp/run/frames/frame_001.jpg\` (t=00:03, reason=scene-change)
- \`/tmp/run/frames/frame_002.jpg\` (t=00:11, reason=scene-change)
## Transcript
_Source: captions._
\`\`\`
[00:03] hello
\`\`\`
`;

const WHISPER_REPORT = `# watch: video report
- **Duration:** 00:10 (10.0s)
- **Frames:** 1 selected from 1 candidates (scene)
- **Transcript:** 1 segments (whisper)
## Frames
- \`/tmp/run/frames/frame_001.jpg\` (t=00:00, reason=scene-change)
## Transcript
_Source: whisper (openai)._
\`\`\`
[00:00] hi there
\`\`\`
`;

const FRAMES_ONLY_REPORT = `# watch: video report
- **Duration:** 00:15 (15.0s)
- **Frames:** 1 selected from 1 candidates (scene)
- **Transcript:** none available
## Frames
- \`/tmp/run/frames/frame_001.jpg\` (t=00:00, reason=scene-change)
`;

const LONG_VIDEO_REPORT = `# watch: video report
- **Duration:** 12:00 (720.0s)
- **Frames:** 4 selected from 4 candidates (uniform, sparse scan)
- **Transcript:** none available

> Long video: sampling is sparse. Consider re-running with --start/--end for a focused pass.
## Frames
- \`/tmp/run/frames/frame_001.jpg\` (t=00:00, reason=uniform)
`;

describe('parseWatchReport', () => {
  it('parses frame paths, native captions transcript, and duration', () => {
    const result = parseWatchReport(CAPTIONS_REPORT);
    expect(result.framePaths).toEqual([
      '/tmp/run/frames/frame_001.jpg',
      '/tmp/run/frames/frame_002.jpg',
    ]);
    expect(result.transcriptSource).toBe('native_captions');
    expect(result.transcriptText).toContain('[00:03] hello');
    expect(result.durationSeconds).toBe(42);
    expect(result.limitations).toEqual([]);
  });

  it('maps whisper(...) source to whisper', () => {
    const result = parseWatchReport(WHISPER_REPORT);
    expect(result.transcriptSource).toBe('whisper');
    expect(result.transcriptText).toContain('[00:00] hi there');
    expect(result.durationSeconds).toBe(10);
  });

  it('maps frames-only report with no transcript to none', () => {
    const result = parseWatchReport(FRAMES_ONLY_REPORT);
    expect(result.framePaths).toEqual(['/tmp/run/frames/frame_001.jpg']);
    expect(result.transcriptSource).toBe('none');
    expect(result.transcriptText).toBe('');
    expect(result.durationSeconds).toBe(15);
  });

  it('captures long-video/sparse-scan warnings as limitations', () => {
    const result = parseWatchReport(LONG_VIDEO_REPORT);
    expect(result.limitations.length).toBeGreaterThan(0);
    expect(result.limitations[0]).toMatch(/long video/i);
  });

  it('never executes report content, only parses text', () => {
    const malicious = `# watch: video report
- **Duration:** 00:01 (1.0s)
- **Frames:** 1 selected from 1 candidates (scene)
- **Transcript:** none available
## Frames
- \`/tmp/$(touch /tmp/should-not-run).jpg\` (t=00:00, reason=scene-change)
`;
    const result = parseWatchReport(malicious);
    expect(result.framePaths).toEqual(['/tmp/$(touch /tmp/should-not-run).jpg']);
  });
});
