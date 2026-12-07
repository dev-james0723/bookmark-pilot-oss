import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { videoAnalysisResultSchema } from '../lib/video-analysis';
import { buildCodexArgs, enforceTranscriptContract, runAgent, spawnCodex } from '../scripts/video-worker/run-agent.mjs';

const schemaPath = path.join(__dirname, '../scripts/video-worker/video-analysis.schema.json');
const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));

const REPRESENTATIVE_OUTPUT = {
  summary_zh_hant: '影片展示一個設計工作流。',
  key_points: [{ timestamp: '00:03', title: '開始', detail: '展示介面。' }],
  visual_highlights: [{ timestamp: '00:03', observation: '畫面顯示編輯器。' }],
  spoken_highlights: [{ timestamp: '00:06', quote_or_summary: '介紹功能。' }],
  why_useful: '可作為 Bookmark Pilot 的 workflow 參考。',
  relevant_projects: ['Bookmark Pilot'],
  confidence: 0.86,
  transcript_source: 'native_captions',
  analysis_limitations: '',
};

describe('video-analysis.schema.json', () => {
  it('is strict about top-level fields', () => {
    expect(schema.additionalProperties).toBe(false);
  });

  it('requires every VideoAnalysisResult field', () => {
    expect(schema.required).toContain('summary_zh_hant');
    expect(schema.required).toContain('key_points');
    expect(schema.required).toContain('visual_highlights');
    expect(schema.required).toContain('spoken_highlights');
    expect(schema.required).toContain('why_useful');
    expect(schema.required).toContain('relevant_projects');
    expect(schema.required).toContain('confidence');
    expect(schema.required).toContain('transcript_source');
    expect(schema.required).toContain('analysis_limitations');
  });

  it('uses the shared timestamp pattern and rejects unknown nested fields', () => {
    expect(schema.properties.key_points.items.properties.timestamp.pattern).toBe('^\\d{2}:\\d{2}(?::\\d{2})?$');
    expect(schema.properties.key_points.items.additionalProperties).toBe(false);
    expect(schema.properties.visual_highlights.items.additionalProperties).toBe(false);
    expect(schema.properties.spoken_highlights.items.additionalProperties).toBe(false);
  });

  it('parses a representative agent output through the shared Zod validator', () => {
    const parsed = videoAnalysisResultSchema.parse(REPRESENTATIVE_OUTPUT);
    expect(parsed.transcript_source).toBe('native_captions');
  });
});

describe('run-agent codex invocation', () => {
  it('spawns codex with an argument array, one -i flag per frame, and the prompt last', () => {
    const args = buildCodexArgs({
      runDir: '/tmp/run',
      schemaPath: '/tmp/run/schema.json',
      resultPath: '/tmp/run/result.json',
      framePaths: ['/tmp/run/frames/frame_001.jpg', '/tmp/run/frames/frame_002.jpg'],
      prompt: 'analyze this video',
    });

    expect(args).toEqual([
      'exec',
      '--ephemeral',
      '--approve-for-me',
      '--skip-git-repo-check',
      '-C', '/tmp/run',
      '--output-schema', '/tmp/run/schema.json',
      '-o', '/tmp/run/result.json',
      '-i', '/tmp/run/frames/frame_001.jpg',
      '-i', '/tmp/run/frames/frame_002.jpg',
      'analyze this video',
    ]);
    expect(args[args.length - 1]).toBe('analyze this video');
  });
});

function makeFakeChild() {
  const emitter = new EventEmitter() as EventEmitter & { kill: ReturnType<typeof vi.fn> };
  emitter.kill = vi.fn();
  return emitter;
}

describe('spawnCodex external abort handling', () => {
  it('kills the child and rejects promptly when the external signal aborts', async () => {
    const child = makeFakeChild();
    const spawnFn = vi.fn(() => child) as unknown as typeof import('node:child_process').spawn;
    const controller = new AbortController();

    const promise = spawnCodex(['exec'], { signal: controller.signal, spawnFn, timeoutMs: 10_000 });
    controller.abort();

    await expect(promise).rejects.toThrow(/aborted/i);
    expect(child.kill).toHaveBeenCalledWith('SIGKILL');
    expect(child.kill).toHaveBeenCalledTimes(1);
  });

  it('rejects immediately without spawning a race if the signal is already aborted', async () => {
    const child = makeFakeChild();
    const spawnFn = vi.fn(() => child) as unknown as typeof import('node:child_process').spawn;
    const controller = new AbortController();
    controller.abort();

    await expect(spawnCodex(['exec'], { signal: controller.signal, spawnFn, timeoutMs: 10_000 }))
      .rejects.toThrow(/aborted/i);
    expect(child.kill).toHaveBeenCalledTimes(1);
  });

  it('ignores a late close event after the signal already aborted the child (no double settle)', async () => {
    const child = makeFakeChild();
    const spawnFn = vi.fn(() => child) as unknown as typeof import('node:child_process').spawn;
    const controller = new AbortController();

    const promise = spawnCodex(['exec'], { signal: controller.signal, spawnFn, timeoutMs: 10_000 });
    controller.abort();
    await expect(promise).rejects.toThrow(/aborted/i);

    expect(() => child.emit('close', 0)).not.toThrow();
    expect(() => child.emit('error', new Error('late error'))).not.toThrow();
  });

  it('does not kill the child again if the signal aborts after a successful close', async () => {
    const child = makeFakeChild();
    const spawnFn = vi.fn(() => child) as unknown as typeof import('node:child_process').spawn;
    const controller = new AbortController();

    const promise = spawnCodex(['exec'], { signal: controller.signal, spawnFn, timeoutMs: 10_000 });
    child.emit('close', 0);
    await expect(promise).resolves.toBeUndefined();

    controller.abort();
    expect(child.kill).not.toHaveBeenCalled();
  });

  it('never includes raw stderr in the exit-code rejection message', async () => {
    const child = makeFakeChild();
    const spawnFn = vi.fn(() => child) as unknown as typeof import('node:child_process').spawn;

    const promise = spawnCodex(['exec'], { spawnFn, timeoutMs: 10_000 });
    child.emit('close', 1);

    await expect(promise).rejects.toThrow('codex agent exited with code 1');
    await promise.catch((err: Error) => {
      expect(err.message).not.toMatch(/secret|transcript|prompt/i);
    });
  });

  it('spawns codex with stderr discarded at the OS level and shell disabled', async () => {
    const child = makeFakeChild();
    const spawnFn = vi.fn(() => child) as unknown as typeof import('node:child_process').spawn;

    const promise = spawnCodex(['exec'], { spawnFn, timeoutMs: 10_000 });
    child.emit('close', 0);
    await promise;

    expect(spawnFn).toHaveBeenCalledWith('codex', ['exec'], {
      shell: false,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  });
});

describe('runAgent forwards the external abort signal to spawnFn', () => {
  const tmpDirs: string[] = [];
  afterEach(() => {
    while (tmpDirs.length) rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  });

  it('passes the job-ceiling signal through to spawnFn alongside the timeout', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'run-agent-test-'));
    tmpDirs.push(dir);
    const resultPath = path.join(dir, 'result.json');
    writeFileSync(resultPath, JSON.stringify(REPRESENTATIVE_OUTPUT));

    const controller = new AbortController();
    const spawnFn = vi.fn().mockResolvedValue(undefined);

    await runAgent({
      runDir: dir,
      resultPath,
      framePaths: [],
      watchReport: { transcriptSource: 'native_captions' },
      spawnFn,
      signal: controller.signal,
    });

    expect(spawnFn).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ signal: controller.signal }),
    );
  });
});

describe('frames-only transcript contract', () => {
  it('zeroes out fabricated spoken highlights when transcript_source is none', () => {
    const fakeAgentResult = {
      ...REPRESENTATIVE_OUTPUT,
      transcript_source: 'native_captions',
      spoken_highlights: [{ timestamp: '00:06', quote_or_summary: 'invented quote' }],
      analysis_limitations: '',
    };

    const normalized = enforceTranscriptContract(fakeAgentResult, 'none');

    expect(normalized.transcript_source).toBe('none');
    expect(normalized.spoken_highlights).toEqual([]);
    expect(normalized.analysis_limitations).toMatch(/audio\/transcript evidence was unavailable/i);
  });

  it('leaves results untouched when transcript evidence exists', () => {
    const result = enforceTranscriptContract(REPRESENTATIVE_OUTPUT, 'native_captions');
    expect(result).toBe(REPRESENTATIVE_OUTPUT);
  });

  it('does not duplicate the limitation note if the agent already stated it', () => {
    const alreadyNoted = {
      ...REPRESENTATIVE_OUTPUT,
      spoken_highlights: [],
      analysis_limitations: 'Audio/transcript evidence was unavailable; spoken highlights omitted.',
    };

    const normalized = enforceTranscriptContract(alreadyNoted, 'none');
    expect(normalized.analysis_limitations).toBe(
      'Audio/transcript evidence was unavailable; spoken highlights omitted.',
    );
  });
});
