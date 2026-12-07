import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { parseWatchReport } from './watch-report.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const AGENT_TIMEOUT_MS = 12 * 60 * 1000;
export const ANALYSIS_MODEL = 'codex-video-agent';
const NO_TRANSCRIPT_LIMITATION = 'Audio/transcript evidence was unavailable; spoken highlights omitted.';

const VIDEO_PROJECTS = [
  'D Festival', 'Raffi', 'Token Pilot', 'PonderBean',
  'Bookmark Pilot', 'Music & teaching',
];

const timestamp = z.string().regex(/^\d{2}:\d{2}(?::\d{2})?$/);

// Mirrors lib/video-analysis.ts's videoAnalysisResultSchema, kept strict here
// because this script runs under plain Node (no TS build step) and must
// reject unknown top-level fields from the Codex agent on its own.
export const videoAgentResultSchema = z.object({
  summary_zh_hant: z.string().min(1).max(3000),
  key_points: z.array(z.object({
    timestamp,
    title: z.string().min(1).max(160),
    detail: z.string().min(1).max(800),
  }).strict()).max(30),
  visual_highlights: z.array(z.object({
    timestamp,
    observation: z.string().min(1).max(800),
  }).strict()).max(30),
  spoken_highlights: z.array(z.object({
    timestamp,
    quote_or_summary: z.string().min(1).max(800),
  }).strict()).max(30),
  why_useful: z.string().min(1).max(1600),
  relevant_projects: z.array(z.enum(VIDEO_PROJECTS)).max(6),
  confidence: z.number().min(0).max(1),
  transcript_source: z.enum(['native_captions', 'whisper', 'none']),
  analysis_limitations: z.string().max(1600),
}).strict();

export function buildCodexArgs({ runDir, schemaPath, resultPath, framePaths, prompt }) {
  const args = [
    'exec',
    '--ephemeral',
    // Codex 0.154+ makes --approve-for-me mutually exclusive with --sandbox;
    // --approve-for-me already routes approvals through workspace-write.
    '--approve-for-me',
    '--skip-git-repo-check',
    '-C', runDir,
    '--output-schema', schemaPath,
    '-o', resultPath,
  ];
  for (const frame of framePaths) args.push('-i', frame);
  args.push(prompt);
  return args;
}

// The Watch-it report's transcriptSource is ground truth; the agent must
// never be trusted to self-report that spoken evidence existed when it didn't.
export function enforceTranscriptContract(result, transcriptSource) {
  if (transcriptSource !== 'none') return result;

  const hasNote = result.analysis_limitations?.includes(NO_TRANSCRIPT_LIMITATION);
  return {
    ...result,
    transcript_source: 'none',
    spoken_highlights: [],
    analysis_limitations: hasNote
      ? result.analysis_limitations
      : [result.analysis_limitations, NO_TRANSCRIPT_LIMITATION].filter(Boolean).join(' '),
  };
}

export async function buildPrompt({ watchReportPath }) {
  const template = await readFile(path.join(__dirname, 'agent-prompt.md'), 'utf8');
  return `${template}\n\nwatch-report.md path: ${watchReportPath}`;
}

// stderr is intentionally never captured here: Codex's raw stderr can contain
// fragments of prompt/transcript content, and the rejection message below
// flows into the worker's /fail payload, which is persisted server-side.
// Disposition classification does not depend on this message (Codex failures
// always classify as 'failed'), so dropping stderr costs no useful signal.
// stdio explicitly discards stderr at the OS level (stdio: 'ignore') so the
// pipe can never fill and backpressure the child; stdout stays piped in case
// it's needed, stdin is ignored since we never write to it.
export function spawnCodex(args, { timeoutMs = AGENT_TIMEOUT_MS, signal = undefined, spawnFn = spawn }) {
  return new Promise((resolve, reject) => {
    const child = spawnFn('codex', args, { shell: false, stdio: ['ignore', 'pipe', 'ignore'] });
    let settled = false;

    const onAbort = () => {
      child.kill('SIGKILL');
      settleReject(new Error('codex agent aborted: per-job timeout ceiling reached'));
    };

    const cleanup = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const settleReject = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const settleResolve = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      settleReject(new Error(`codex agent timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    child.on('error', (err) => settleReject(err));
    child.on('close', (code) => {
      if (code === 0) settleResolve(undefined);
      else settleReject(new Error(`codex agent exited with code ${code}`));
    });
  });
}

export async function runAgent({ runDir, resultPath, framePaths, watchReport, spawnFn = spawnCodex, signal }) {
  const schemaPath = path.join(__dirname, 'video-analysis.schema.json');
  const prompt = await buildPrompt({
    watchReportPath: path.join(runDir, 'watch-report.md'),
  });
  const args = buildCodexArgs({ runDir, schemaPath, resultPath, framePaths, prompt });

  await spawnFn(args, { timeoutMs: AGENT_TIMEOUT_MS, signal });

  const raw = await readFile(resultPath, 'utf8');
  const validated = videoAgentResultSchema.parse(JSON.parse(raw));
  const normalized = enforceTranscriptContract(validated, watchReport.transcriptSource);

  return {
    ...normalized,
    analysis_model: ANALYSIS_MODEL,
    frame_count: framePaths.length,
  };
}

async function main() {
  const runDir = process.argv[2];
  if (!runDir) {
    console.error('Usage: run-agent.mjs <runDir>');
    process.exitCode = 1;
    return;
  }

  const reportText = await readFile(path.join(runDir, 'watch-report.md'), 'utf8');
  const watchReport = parseWatchReport(reportText);
  const resultPath = path.join(runDir, 'video-analysis-result.json');

  const result = await runAgent({
    runDir,
    resultPath,
    framePaths: watchReport.framePaths,
    watchReport,
  });

  await writeFile(resultPath, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
