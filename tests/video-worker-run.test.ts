import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import {
  buildConfig,
  buildWatchArgs,
  classifyWatchFailure,
  ensureLimitationsPreserved,
  isDirectExecution,
  parseEnvFile,
  processClaimedJob,
  runBatch,
  runWatchIt,
  runWithTimeout,
  workerBatchSize,
} from '../scripts/video-worker/run-once.mjs';

describe('classifyWatchFailure', () => {
  it('maps private/deleted/login/unsupported failures to unavailable', () => {
    expect(classifyWatchFailure('ERROR: This post is private')).toBe('unavailable');
    expect(classifyWatchFailure('HTTP Error 403')).toBe('unavailable');
    expect(classifyWatchFailure('Unsupported URL')).toBe('unavailable');
  });

  it('maps other failures to failed', () => {
    expect(classifyWatchFailure('ffmpeg unexpectedly exited 1')).toBe('failed');
  });
});

describe('workerBatchSize', () => {
  it('parses a valid value', () => {
    expect(workerBatchSize('2')).toBe(2);
  });

  it('clamps invalid or out-of-range values to 1..3', () => {
    expect(workerBatchSize('abc')).toBe(2);
    expect(workerBatchSize(undefined)).toBe(2);
    expect(workerBatchSize('99')).toBe(3);
    expect(workerBatchSize('0')).toBe(1);
    expect(workerBatchSize('-5')).toBe(1);
  });
});

describe('isDirectExecution', () => {
  it('recognizes a direct script path even when the filesystem path contains spaces', () => {
    expect(isDirectExecution(
      'file:///Users/example/Bookmark%20Pilot/scripts/video-worker/run-once.mjs',
      '/Users/example/Bookmark Pilot/scripts/video-worker/run-once.mjs',
    )).toBe(true);
  });

  it('rejects a different entry path or missing argv1', () => {
    expect(isDirectExecution(
      'file:///Users/example/Bookmark%20Pilot/scripts/video-worker/run-once.mjs',
      '/Users/example/other.mjs',
    )).toBe(false);
    expect(isDirectExecution(
      'file:///Users/example/Bookmark%20Pilot/scripts/video-worker/run-once.mjs',
      undefined,
    )).toBe(false);
  });
});

describe('parseEnvFile', () => {
  it('parses KEY=VALUE lines, ignoring blanks/comments, and strips quotes', () => {
    const text = [
      '# comment',
      '',
      'BOOKMARK_PILOT_URL=https://bookmarks.example.test',
      'VIDEO_WORKER_SECRET="shh"',
      "VIDEO_WORKER_BATCH_SIZE='3'",
    ].join('\n');
    expect(parseEnvFile(text)).toEqual({
      BOOKMARK_PILOT_URL: 'https://bookmarks.example.test',
      VIDEO_WORKER_SECRET: 'shh',
      VIDEO_WORKER_BATCH_SIZE: '3',
    });
  });
});

describe('buildConfig', () => {
  it('rejects a missing/wrong base URL', () => {
    expect(() => buildConfig({ BOOKMARK_PILOT_URL: 'https://example.com', VIDEO_WORKER_SECRET: 'x' }))
      .toThrow();
    expect(() => buildConfig({ VIDEO_WORKER_SECRET: 'x' })).toThrow();
  });

  it('rejects a missing secret', () => {
    expect(() => buildConfig({ BOOKMARK_PILOT_URL: 'https://bookmarks.example.test' })).toThrow();
  });

  it('builds a valid config with clamped batch size and keepRuns flag', () => {
    const config = buildConfig({
      BOOKMARK_PILOT_URL: 'https://bookmarks.example.test',
      VIDEO_WORKER_SECRET: 'topsecret',
      VIDEO_WORKER_BATCH_SIZE: '99',
      VIDEO_WORKER_KEEP_RUNS: '1',
    });
    expect(config.baseUrl).toBe('https://bookmarks.example.test');
    expect(config.secret).toBe('topsecret');
    expect(config.batchSize).toBe(3);
    expect(config.keepRuns).toBe(true);
    expect(config.jobTimeoutMs).toBe(12 * 60 * 1000);
  });
});

describe('runWithTimeout', () => {
  it('resolves when the work finishes before the deadline', async () => {
    const result = await runWithTimeout(() => Promise.resolve('ok'), 200);
    expect(result).toBe('ok');
  });

  it('rejects with the timeout error when work hangs past the deadline', async () => {
    const hang = () => new Promise(() => {});
    await expect(runWithTimeout(hang, 20, new Error('timed out'))).rejects.toThrow('timed out');
  });

  it('aborts the signal passed into the work function on timeout', async () => {
    let receivedSignal;
    const hang = (signal) => {
      receivedSignal = signal;
      return new Promise(() => {});
    };
    await expect(runWithTimeout(hang, 20)).rejects.toThrow();
    expect(receivedSignal?.aborted).toBe(true);
  });
});

describe('runWatchIt', () => {
  it('builds the exact watch.py invocation with balanced detail', () => {
    const args = buildWatchArgs({ sourceUrl: 'https://x.com/i/status/1', watchOutDir: '/tmp/run/watch' });
    expect(args).toEqual([
      '/Users/ouxianxing/.local/share/watch-it/skills/watch-it/scripts/watch.py',
      'https://x.com/i/status/1',
      '--detail', 'balanced',
      '--out-dir', '/tmp/run/watch',
    ]);
  });

  it('forwards the abort signal into spawn so a timeout kills the child', async () => {
    const spawnFn = vi.fn(() => {
      const emitter = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter };
      emitter.stdout = new EventEmitter();
      emitter.stderr = new EventEmitter();
      return emitter;
    });
    const controller = new AbortController();
    runWatchIt({
      sourceUrl: 'https://x.com/i/status/1',
      runDir: '/tmp/run',
      spawnFn: spawnFn as unknown as typeof import('node:child_process').spawn,
      signal: controller.signal,
    });
    expect(spawnFn).toHaveBeenCalledWith(
      'python3',
      expect.any(Array),
      expect.objectContaining({ shell: false, signal: controller.signal }),
    );
  });
});

describe('ensureLimitationsPreserved', () => {
  const watchReportWithLimitation = { limitations: ['Video exceeds 10 minutes; frames sampled sparsely.'] };
  const watchReportNoLimitation = { limitations: [] };

  it('fills empty analysis_limitations from watch-it limitations', () => {
    const result = ensureLimitationsPreserved({ analysis_limitations: '' }, watchReportWithLimitation);
    expect(result.analysis_limitations).toBe('Video exceeds 10 minutes; frames sampled sparsely.');
  });

  it('leaves a non-empty analysis_limitations untouched', () => {
    const result = ensureLimitationsPreserved(
      { analysis_limitations: 'agent-provided note' },
      watchReportWithLimitation,
    );
    expect(result.analysis_limitations).toBe('agent-provided note');
  });

  it('leaves result untouched when watch-it reported no limitations', () => {
    const result = ensureLimitationsPreserved({ analysis_limitations: '' }, watchReportNoLimitation);
    expect(result.analysis_limitations).toBe('');
  });
});

function makeAnalysisResult(overrides = {}) {
  return {
    summary_zh_hant: 'summary',
    key_points: [],
    visual_highlights: [],
    spoken_highlights: [],
    why_useful: 'useful',
    relevant_projects: [],
    confidence: 0.5,
    transcript_source: 'none',
    analysis_limitations: '',
    analysis_model: 'codex-video-agent',
    frame_count: 2,
    ...overrides,
  };
}

const baseConfig = {
  baseUrl: 'https://bookmarks.example.test',
  secret: 'topsecret',
  batchSize: 2,
  workerId: 'test-host-bookmark-video',
  jobTimeoutMs: 200,
  runsDir: '/tmp/video-worker-run-test',
  keepRuns: false,
};

const job = { bookmark_id: 'bm-1', source_url: 'https://x.com/i/status/1' };

describe('processClaimedJob', () => {
  it('completes successfully and cleans up the run dir', async () => {
    const completeFn = vi.fn().mockResolvedValue(undefined);
    const failFn = vi.fn().mockResolvedValue(undefined);
    const rmFn = vi.fn().mockResolvedValue(undefined);
    const deps = {
      runWatchItFn: vi.fn().mockResolvedValue({ code: 0, stdout: '# report\n## Frames\n', stderr: '' }),
      runAgentFn: vi.fn().mockResolvedValue(makeAnalysisResult()),
      completeFn,
      failFn,
      mkdirFn: vi.fn().mockResolvedValue(undefined),
      rmFn,
      writeFileFn: vi.fn().mockResolvedValue(undefined),
      log: vi.fn(),
      runIdSuffix: () => 111,
    };

    const outcome = await processClaimedJob(job, baseConfig, deps);

    expect(outcome.status).toBe('complete');
    expect(completeFn).toHaveBeenCalledWith(
      'bm-1',
      expect.objectContaining({ summary_zh_hant: 'summary' }),
      'codex-video-agent',
      2,
    );
    expect(completeFn.mock.calls[0][1]).not.toHaveProperty('analysis_model');
    expect(completeFn.mock.calls[0][1]).not.toHaveProperty('frame_count');
    expect(failFn).not.toHaveBeenCalled();
    expect(rmFn).toHaveBeenCalled();
  });

  it('does not remove the run dir when keepRuns is set', async () => {
    const rmFn = vi.fn().mockResolvedValue(undefined);
    const deps = {
      runWatchItFn: vi.fn().mockResolvedValue({ code: 0, stdout: '# report\n', stderr: '' }),
      runAgentFn: vi.fn().mockResolvedValue(makeAnalysisResult()),
      completeFn: vi.fn().mockResolvedValue(undefined),
      failFn: vi.fn().mockResolvedValue(undefined),
      mkdirFn: vi.fn().mockResolvedValue(undefined),
      rmFn,
      writeFileFn: vi.fn().mockResolvedValue(undefined),
      log: vi.fn(),
      runIdSuffix: () => 222,
    };

    await processClaimedJob(job, { ...baseConfig, keepRuns: true }, deps);

    expect(rmFn).not.toHaveBeenCalled();
  });

  it('classifies a private/unavailable watch-it failure and calls failFn', async () => {
    const completeFn = vi.fn();
    const failFn = vi.fn().mockResolvedValue(undefined);
    const deps = {
      runWatchItFn: vi.fn().mockResolvedValue({ code: 1, stdout: '', stderr: 'ERROR: This post is private' }),
      runAgentFn: vi.fn(),
      completeFn,
      failFn,
      mkdirFn: vi.fn().mockResolvedValue(undefined),
      rmFn: vi.fn().mockResolvedValue(undefined),
      writeFileFn: vi.fn().mockResolvedValue(undefined),
      log: vi.fn(),
      runIdSuffix: () => 333,
    };

    const outcome = await processClaimedJob(job, baseConfig, deps);

    expect(outcome.status).toBe('unavailable');
    expect(completeFn).not.toHaveBeenCalled();
    expect(failFn).toHaveBeenCalledWith('bm-1', 'unavailable', expect.any(String));
    expect(deps.runAgentFn).not.toHaveBeenCalled();
  });

  it('classifies a generic watch-it failure as failed', async () => {
    const failFn = vi.fn().mockResolvedValue(undefined);
    const deps = {
      runWatchItFn: vi.fn().mockResolvedValue({ code: 1, stdout: '', stderr: 'ffmpeg unexpectedly exited 1' }),
      runAgentFn: vi.fn(),
      completeFn: vi.fn(),
      failFn,
      mkdirFn: vi.fn().mockResolvedValue(undefined),
      rmFn: vi.fn().mockResolvedValue(undefined),
      writeFileFn: vi.fn().mockResolvedValue(undefined),
      log: vi.fn(),
      runIdSuffix: () => 444,
    };

    const outcome = await processClaimedJob(job, baseConfig, deps);

    expect(outcome.status).toBe('failed');
    expect(failFn).toHaveBeenCalledWith('bm-1', 'failed', expect.any(String));
  });

  it('fails the job when the agent step throws, without aborting the caller', async () => {
    const failFn = vi.fn().mockResolvedValue(undefined);
    const deps = {
      runWatchItFn: vi.fn().mockResolvedValue({ code: 0, stdout: '# report\n', stderr: '' }),
      runAgentFn: vi.fn().mockRejectedValue(new Error('codex agent timed out after 720000ms')),
      completeFn: vi.fn(),
      failFn,
      mkdirFn: vi.fn().mockResolvedValue(undefined),
      rmFn: vi.fn().mockResolvedValue(undefined),
      writeFileFn: vi.fn().mockResolvedValue(undefined),
      log: vi.fn(),
      runIdSuffix: () => 555,
    };

    const outcome = await processClaimedJob(job, baseConfig, deps);

    expect(outcome.status).toBe('failed');
    expect(failFn).toHaveBeenCalledWith('bm-1', 'failed', expect.any(String));
  });

  it('fails the job when the per-job ceiling is exceeded', async () => {
    const failFn = vi.fn().mockResolvedValue(undefined);
    const deps = {
      runWatchItFn: vi.fn().mockResolvedValue({ code: 0, stdout: '# report\n', stderr: '' }),
      runAgentFn: vi.fn(() => new Promise(() => {})),
      completeFn: vi.fn(),
      failFn,
      mkdirFn: vi.fn().mockResolvedValue(undefined),
      rmFn: vi.fn().mockResolvedValue(undefined),
      writeFileFn: vi.fn().mockResolvedValue(undefined),
      log: vi.fn(),
      runIdSuffix: () => 666,
    };

    const outcome = await processClaimedJob(job, { ...baseConfig, jobTimeoutMs: 20 }, deps);

    expect(outcome.status).toBe('failed');
    expect(failFn).toHaveBeenCalledWith('bm-1', 'failed', expect.any(String));
  });

  it('threads the outer per-job abort signal into the agent step so a hung Codex run is killed at the ceiling', async () => {
    const failFn = vi.fn().mockResolvedValue(undefined);
    let receivedSignal;
    const runAgentFn = vi.fn(({ signal }) => {
      receivedSignal = signal;
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('codex agent aborted')), { once: true });
      });
    });
    const deps = {
      runWatchItFn: vi.fn().mockResolvedValue({ code: 0, stdout: '# report\n', stderr: '' }),
      runAgentFn,
      completeFn: vi.fn(),
      failFn,
      mkdirFn: vi.fn().mockResolvedValue(undefined),
      rmFn: vi.fn().mockResolvedValue(undefined),
      writeFileFn: vi.fn().mockResolvedValue(undefined),
      log: vi.fn(),
      runIdSuffix: () => 999,
    };

    const outcome = await processClaimedJob(job, { ...baseConfig, jobTimeoutMs: 20 }, deps);

    expect(receivedSignal).toBeInstanceOf(AbortSignal);
    expect(receivedSignal?.aborted).toBe(true);
    expect(outcome.status).toBe('failed');
    expect(failFn).toHaveBeenCalledWith('bm-1', 'failed', expect.any(String));
  });
});

describe('runBatch', () => {
  it('stops early when there is no more work', async () => {
    const claimFn = vi.fn().mockResolvedValue(null);
    const summary = await runBatch(baseConfig, { claimFn, log: vi.fn() });
    expect(claimFn).toHaveBeenCalledTimes(1);
    expect(summary.attempted).toBe(0);
  });

  it('does not let one job failure abort the next batch slot', async () => {
    const jobA = { bookmark_id: 'a', source_url: 'https://x.com/i/status/a' };
    const jobB = { bookmark_id: 'b', source_url: 'https://x.com/i/status/b' };
    const claimFn = vi.fn()
      .mockResolvedValueOnce(jobA)
      .mockResolvedValueOnce(jobB);
    const failFn = vi.fn().mockResolvedValue(undefined);
    const completeFn = vi.fn().mockResolvedValue(undefined);

    const deps = {
      claimFn,
      completeFn,
      failFn,
      runWatchItFn: vi.fn()
        .mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'ffmpeg unexpectedly exited 1' })
        .mockResolvedValueOnce({ code: 0, stdout: '# report\n', stderr: '' }),
      runAgentFn: vi.fn().mockResolvedValue(makeAnalysisResult()),
      mkdirFn: vi.fn().mockResolvedValue(undefined),
      rmFn: vi.fn().mockResolvedValue(undefined),
      writeFileFn: vi.fn().mockResolvedValue(undefined),
      log: vi.fn(),
      runIdSuffix: () => 777,
    };

    const summary = await runBatch({ ...baseConfig, batchSize: 2 }, deps);

    expect(claimFn).toHaveBeenCalledTimes(2);
    expect(summary.attempted).toBe(2);
    expect(summary.failed).toBe(1);
    expect(summary.completed).toBe(1);
  });

  it('never claims more than the configured batch size', async () => {
    const claimFn = vi.fn().mockResolvedValue({ bookmark_id: 'only-one', source_url: 'https://x.com/i/status/1' });
    const deps = {
      claimFn,
      completeFn: vi.fn().mockResolvedValue(undefined),
      failFn: vi.fn().mockResolvedValue(undefined),
      runWatchItFn: vi.fn().mockResolvedValue({ code: 0, stdout: '# report\n', stderr: '' }),
      runAgentFn: vi.fn().mockResolvedValue(makeAnalysisResult()),
      mkdirFn: vi.fn().mockResolvedValue(undefined),
      rmFn: vi.fn().mockResolvedValue(undefined),
      writeFileFn: vi.fn().mockResolvedValue(undefined),
      log: vi.fn(),
      runIdSuffix: () => 888,
    };

    await runBatch({ ...baseConfig, batchSize: 1 }, deps);

    expect(claimFn).toHaveBeenCalledTimes(1);
  });
});
