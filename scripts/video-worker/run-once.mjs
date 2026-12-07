import { spawn } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseWatchReport } from './watch-report.mjs';
import { runAgent } from './run-agent-openai.mjs';

export const REQUIRED_BASE_URL = 'https://bookmarks.example.test';
export const JOB_TIMEOUT_MS = 12 * 60 * 1000;
export const DEFAULT_BATCH_SIZE = 2;
export const MIN_BATCH_SIZE = 1;
export const MAX_BATCH_SIZE = 3;
export const WATCH_SCRIPT_PATH = '/Users/ouxianxing/.local/share/watch-it/skills/watch-it/scripts/watch.py';
export const ENV_FILE_PATH = path.join(homedir(), '.config', 'bookmark-pilot', 'video-worker.env');
const ERROR_MESSAGE_MAX_LEN = 500;

const UNAVAILABLE_PATTERNS = [
  /private/i,
  /deleted/i,
  /login required/i,
  /sign in to confirm/i,
  /unsupported url/i,
  /video unavailable/i,
  /this content isn.?t available/i,
  /http error 401/i,
  /http error 403/i,
  /http error 404/i,
];

export function classifyWatchFailure(stderr) {
  const text = stderr || '';
  return UNAVAILABLE_PATTERNS.some((pattern) => pattern.test(text)) ? 'unavailable' : 'failed';
}

export function workerBatchSize(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_BATCH_SIZE;
  return Math.min(MAX_BATCH_SIZE, Math.max(MIN_BATCH_SIZE, Math.round(n)));
}

export function parseEnvFile(text) {
  const env = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    const quoted = (value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"));
    if (quoted) value = value.slice(1, -1);
    if (key) env[key] = value;
  }
  return env;
}

export async function loadWorkerEnv(envPath = ENV_FILE_PATH, readFileFn = readFile) {
  try {
    const text = await readFileFn(envPath, 'utf8');
    return parseEnvFile(text);
  } catch (err) {
    if (err?.code === 'ENOENT') return {};
    throw err;
  }
}

export function stableWorkerId() {
  return `${hostname()}-bookmark-video`;
}

export function buildConfig(env) {
  const baseUrl = env.BOOKMARK_PILOT_URL;
  if (baseUrl !== REQUIRED_BASE_URL) {
    throw new Error(`BOOKMARK_PILOT_URL must be ${REQUIRED_BASE_URL}`);
  }
  const secret = env.VIDEO_WORKER_SECRET;
  if (!secret) {
    throw new Error('VIDEO_WORKER_SECRET is required');
  }
  return {
    baseUrl,
    secret,
    batchSize: workerBatchSize(env.VIDEO_WORKER_BATCH_SIZE),
    workerId: stableWorkerId(),
    jobTimeoutMs: JOB_TIMEOUT_MS,
    runsDir: env.VIDEO_WORKER_RUNS_DIR || path.join(process.cwd(), '.video-runs'),
    keepRuns: env.VIDEO_WORKER_KEEP_RUNS === '1',
  };
}

export function runWithTimeout(fn, timeoutMs, timeoutError = new Error('job timed out')) {
  const controller = new AbortController();
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      controller.abort();
      reject(timeoutError);
    }, timeoutMs);

    Promise.resolve()
      .then(() => fn(controller.signal))
      .then((value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      })
      .catch((err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
  });
}

export function buildWatchArgs({ sourceUrl, watchOutDir }) {
  return [WATCH_SCRIPT_PATH, sourceUrl, '--detail', 'balanced', '--out-dir', watchOutDir];
}

export function runWatchIt({ sourceUrl, runDir, spawnFn = spawn, signal }) {
  return new Promise((resolve, reject) => {
    const watchOutDir = path.join(runDir, 'watch');
    const args = buildWatchArgs({ sourceUrl, watchOutDir });
    const child = spawnFn('python3', args, { shell: false, signal });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => { stdout += chunk; });
    child.stderr?.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

export function ensureLimitationsPreserved(result, watchReport) {
  if (!watchReport.limitations || watchReport.limitations.length === 0) return result;
  if (result.analysis_limitations && result.analysis_limitations.trim()) return result;
  return { ...result, analysis_limitations: watchReport.limitations.join(' ').slice(0, 1600) };
}

function safeErrorMessage(error) {
  const message = error instanceof Error ? error.message : String(error ?? 'unknown-error');
  return message.slice(0, ERROR_MESSAGE_MAX_LEN);
}

class WatchFailureError extends Error {
  constructor(disposition, message) {
    super(message);
    this.name = 'WatchFailureError';
    this.disposition = disposition;
  }
}

export async function processClaimedJob(job, config, deps) {
  const {
    runWatchItFn,
    runAgentFn,
    completeFn,
    failFn,
    mkdirFn,
    rmFn,
    writeFileFn,
    log,
    runIdSuffix,
  } = deps;

  const runDir = path.join(config.runsDir, `${job.bookmark_id}-${runIdSuffix()}`);
  const startedAt = Date.now();
  let frameCount = 0;

  try {
    await mkdirFn(runDir, { recursive: true });

    const work = async (signal) => {
      const watchResult = await runWatchItFn({ sourceUrl: job.source_url, runDir, signal });
      await writeFileFn(path.join(runDir, 'watch-report.md'), watchResult.stdout);
      await writeFileFn(path.join(runDir, 'watch-stderr.log'), watchResult.stderr);

      if (watchResult.code !== 0) {
        throw new WatchFailureError(
          classifyWatchFailure(watchResult.stderr),
          `watch-it exited with code ${watchResult.code}`,
        );
      }

      const watchReport = parseWatchReport(watchResult.stdout);
      const resultPath = path.join(runDir, 'video-analysis-result.json');
      const agentResult = await runAgentFn({
        runDir,
        resultPath,
        framePaths: watchReport.framePaths,
        watchReport,
        signal,
      });
      frameCount = agentResult.frame_count ?? 0;
      return ensureLimitationsPreserved(agentResult, watchReport);
    };

    const result = await runWithTimeout(
      work,
      config.jobTimeoutMs,
      new Error(`job exceeded ${config.jobTimeoutMs}ms ceiling`),
    );

    const { analysis_model: analysisModel, frame_count: resultFrameCount, ...analysisResult } = result;
    await completeFn(job.bookmark_id, analysisResult, analysisModel, resultFrameCount);

    log({
      bookmark_id: job.bookmark_id,
      status: 'complete',
      duration_ms: Date.now() - startedAt,
      frame_count: resultFrameCount,
    });
    return { status: 'complete' };
  } catch (error) {
    const disposition = error instanceof WatchFailureError ? error.disposition : 'failed';
    const message = safeErrorMessage(error);
    await failFn(job.bookmark_id, disposition, message);
    log({
      bookmark_id: job.bookmark_id,
      status: disposition,
      duration_ms: Date.now() - startedAt,
      frame_count: frameCount,
      error_class: error?.name || 'Error',
    });
    return { status: disposition };
  } finally {
    if (!config.keepRuns) {
      await rmFn(runDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

export async function runBatch(config, deps) {
  const summary = { attempted: 0, completed: 0, failed: 0, unavailable: 0 };

  for (let slot = 0; slot < config.batchSize; slot += 1) {
    const job = await deps.claimFn();
    if (!job) break;

    summary.attempted += 1;
    const outcome = await processClaimedJob(job, config, deps).catch((err) => {
      deps.log({ bookmark_id: job.bookmark_id, status: 'worker-error', error_class: err?.name || 'Error' });
      return { status: 'failed' };
    });

    if (outcome.status === 'complete') summary.completed += 1;
    else if (outcome.status === 'unavailable') summary.unavailable += 1;
    else summary.failed += 1;
  }

  return summary;
}

async function workerApiRequest(config, endpoint, body, fetchFn) {
  return fetchFn(`${config.baseUrl}/api/video-worker/${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.secret}`,
      'X-Worker-ID': config.workerId,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

export async function claimVideoJobHttp(config, fetchFn = fetch) {
  const response = await workerApiRequest(config, 'claim', undefined, fetchFn);
  if (response.status === 204) return null;
  if (!response.ok) throw new Error(`claim failed: ${response.status}`);
  const body = await response.json();
  return body.job;
}

export async function completeVideoJobHttp(config, bookmarkId, result, analysisModel, frameCount, fetchFn = fetch) {
  const response = await workerApiRequest(config, 'complete', {
    bookmark_id: bookmarkId,
    result,
    analysis_model: analysisModel,
    frame_count: frameCount,
  }, fetchFn);
  if (!response.ok) throw new Error(`complete failed: ${response.status}`);
}

export async function failVideoJobHttp(config, bookmarkId, disposition, error, fetchFn = fetch) {
  const response = await workerApiRequest(config, 'fail', {
    bookmark_id: bookmarkId,
    disposition,
    error,
  }, fetchFn);
  if (!response.ok) throw new Error(`fail failed: ${response.status}`);
}

export function isDirectExecution(metaUrl, argv1) {
  if (!argv1) return false;
  try {
    return fileURLToPath(metaUrl) === path.resolve(argv1);
  } catch {
    return false;
  }
}

export async function main() {
  const fileEnv = await loadWorkerEnv();
  const env = { ...fileEnv, ...process.env };
  const config = buildConfig(env);

  const deps = {
    claimFn: () => claimVideoJobHttp(config),
    completeFn: (bookmarkId, result, analysisModel, frameCount) =>
      completeVideoJobHttp(config, bookmarkId, result, analysisModel, frameCount),
    failFn: (bookmarkId, disposition, error) => failVideoJobHttp(config, bookmarkId, disposition, error),
    runWatchItFn: runWatchIt,
    runAgentFn: runAgent,
    mkdirFn: mkdir,
    rmFn: rm,
    writeFileFn: writeFile,
    log: (entry) => console.log(JSON.stringify(entry)),
    runIdSuffix: () => Date.now(),
  };

  const summary = await runBatch(config, deps);
  console.log(JSON.stringify({ event: 'batch-complete', ...summary }));
}

if (isDirectExecution(import.meta.url, process.argv[1])) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : 'run-once failed');
    process.exitCode = 1;
  });
}
