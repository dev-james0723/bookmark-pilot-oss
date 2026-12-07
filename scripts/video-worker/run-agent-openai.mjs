import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_VIDEO_MODEL = 'gpt-5.6-luna';
export const MAX_AGENT_FRAMES = 24;
const WATCH_ENV_PATH = path.join(homedir(), '.config', 'watch', '.env');
const NO_TRANSCRIPT_LIMITATION =
  'Audio/transcript evidence was unavailable; spoken highlights omitted.';

const VIDEO_PROJECTS = [
  'D Festival', 'Raffi', 'Token Pilot', 'PonderBean',
  'Bookmark Pilot', 'Music & teaching',
];

const timestamp = z.string().regex(/^\d{2}:\d{2}(?::\d{2})?$/);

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

export function parseEnvFile(text) {
  const values = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))
    ) value = value.slice(1, -1);
    values[key] = value;
  }
  return values;
}

export async function loadOpenAIApiKey(readFileFn = readFile) {
  if (process.env.OPENAI_API_KEY) return process.env.OPENAI_API_KEY;
  try {
    const values = parseEnvFile(await readFileFn(WATCH_ENV_PATH, 'utf8'));
    return values.OPENAI_API_KEY || null;
  } catch {
    return null;
  }
}

export function selectFramePaths(framePaths, maxFrames = MAX_AGENT_FRAMES) {
  if (framePaths.length <= maxFrames) return [...framePaths];
  if (maxFrames <= 1) return framePaths.slice(0, 1);
  const selected = [];
  const seen = new Set();
  for (let i = 0; i < maxFrames; i += 1) {
    const index = Math.round((i * (framePaths.length - 1)) / (maxFrames - 1));
    if (!seen.has(index)) {
      seen.add(index);
      selected.push(framePaths[index]);
    }
  }
  return selected;
}

export function extractResponseText(payload) {
  if (typeof payload?.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text;
  }
  if (!Array.isArray(payload?.output)) throw new Error('OPENAI_RESPONSE_TEXT_MISSING');
  for (const item of payload.output) {
    if (!Array.isArray(item?.content)) continue;
    for (const part of item.content) {
      if (
        part?.type === 'output_text'
        && typeof part.text === 'string'
        && part.text.trim()
      ) return part.text;
    }
  }
  throw new Error('OPENAI_RESPONSE_TEXT_MISSING');
}

export function enforceTranscriptContract(result, transcriptSource) {
  if (transcriptSource === 'none') {
    const hasNote = result.analysis_limitations?.includes(NO_TRANSCRIPT_LIMITATION);
    return {
      ...result,
      transcript_source: 'none',
      spoken_highlights: [],
      analysis_limitations: hasNote
        ? result.analysis_limitations
        : [result.analysis_limitations, NO_TRANSCRIPT_LIMITATION]
          .filter(Boolean)
          .join(' '),
    };
  }
  return { ...result, transcript_source: transcriptSource };
}

export async function buildPrompt({ watchReportPath }) {
  const [template, report] = await Promise.all([
    readFile(path.join(__dirname, 'agent-prompt.md'), 'utf8'),
    readFile(watchReportPath, 'utf8'),
  ]);
  return template + '\n\n## WATCH-IT REPORT\n\n' + report;
}

export async function buildOpenAIRequest({
  prompt,
  framePaths,
  readFileFn = readFile,
  model,
}) {
  const schema = JSON.parse(
    await readFileFn(path.join(__dirname, 'video-analysis.schema.json'), 'utf8'),
  );
  delete schema.$schema;
  delete schema.title;

  const content = [{ type: 'input_text', text: prompt }];
  for (const framePath of framePaths) {
    const bytes = await readFileFn(framePath);
    content.push({
      type: 'input_image',
      image_url: 'data:image/jpeg;base64,' + bytes.toString('base64'),
    });
  }

  return {
    model,
    input: [
      {
        role: 'system',
        content:
          'You are a precise multimodal research librarian. Ground every claim '
          + 'in the supplied Watch-it transcript or frames. Never invent unseen content.',
      },
      { role: 'user', content },
    ],
    text: {
      format: {
        type: 'json_schema',
        name: 'video_analysis_result',
        strict: true,
        schema,
      },
    },
  };
}

export async function callOpenAI({
  apiKey,
  requestBody,
  signal,
  fetchFn = fetch,
}) {
  const response = await fetchFn('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(requestBody),
    signal,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = typeof payload?.error?.code === 'string'
      ? payload.error.code
      : String(response.status);
    throw new Error('OPENAI_VIDEO_ANALYSIS_FAILED_' + code);
  }
  return extractResponseText(payload);
}

export async function runAgent({
  runDir,
  framePaths,
  watchReport,
  signal,
  fetchFn = fetch,
  readFileFn = readFile,
}) {
  const apiKey = await loadOpenAIApiKey(readFileFn);
  if (!apiKey) throw new Error('OPENAI_API_KEY_REQUIRED_FOR_VIDEO_ANALYSIS');

  const model = process.env.OPENAI_VIDEO_MODEL || DEFAULT_VIDEO_MODEL;
  const selectedFrames = selectFramePaths(framePaths);
  const prompt = await buildPrompt({
    watchReportPath: path.join(runDir, 'watch-report.md'),
  });
  const requestBody = await buildOpenAIRequest({
    prompt,
    framePaths: selectedFrames,
    readFileFn,
    model,
  });
  const raw = await callOpenAI({ apiKey, requestBody, signal, fetchFn });
  const validated = videoAgentResultSchema.parse(JSON.parse(raw));
  let normalized = enforceTranscriptContract(
    validated,
    watchReport.transcriptSource,
  );

  if (selectedFrames.length < framePaths.length) {
    const note =
      'Visual evidence sampled from ' + selectedFrames.length
      + ' of ' + framePaths.length + ' Watch-it frames.';
    normalized = {
      ...normalized,
      analysis_limitations:
        [normalized.analysis_limitations, note]
          .filter(Boolean)
          .join(' ')
          .slice(0, 1600),
    };
  }

  return {
    ...normalized,
    analysis_model: model,
    frame_count: selectedFrames.length,
  };
}
