import { createHash } from 'node:crypto';
import { z } from 'zod';

export const VIDEO_PROJECTS = [
  'D Festival', 'Raffi', 'Token Pilot', 'PonderBean',
  'Bookmark Pilot', 'Music & teaching',
] as const;

export type VideoAnalysisStatus =
  | 'pending' | 'processing' | 'complete' | 'failed' | 'unavailable';

export type VideoDescriptor = {
  media_key: string;
  media_type: 'video';
  duration_ms: number | null;
  preview_url: string | null;
};

const timestamp = z.string().regex(/^\d{2}:\d{2}(?::\d{2})?$/);
const project = z.enum(VIDEO_PROJECTS);

export const videoAnalysisResultSchema = z.object({
  summary_zh_hant: z.string().min(1).max(3000),
  key_points: z.array(z.object({
    timestamp,
    title: z.string().min(1).max(160),
    detail: z.string().min(1).max(800),
  })).max(30),
  visual_highlights: z.array(z.object({
    timestamp,
    observation: z.string().min(1).max(800),
  })).max(30),
  spoken_highlights: z.array(z.object({
    timestamp,
    quote_or_summary: z.string().min(1).max(800),
  })).max(30),
  why_useful: z.string().min(1).max(1600),
  relevant_projects: z.array(project).max(6),
  confidence: z.number().min(0).max(1),
  transcript_source: z.enum(['native_captions', 'whisper', 'none']),
  analysis_limitations: z.string().max(1600),
});

export type VideoAnalysisResult = z.infer<typeof videoAnalysisResultSchema>;

export function videoContentHash(video: VideoDescriptor) {
  return createHash('sha256').update(JSON.stringify(video)).digest('hex');
}
