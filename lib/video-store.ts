import type { VideoAnalysisResult } from './video-analysis';

export type ClaimedVideoJob = {
  bookmark_id: string;
  source_url: string;
  author: string;
  text: string;
  raw_links: Array<{ url?: string; title?: string; description?: string }>;
  duration_ms: number | null;
  video_content_hash: string;
  attempt_count: number;
  worker_id: string;
};

export const VIDEO_LEASE_SECONDS = 1800;

export class VideoLeaseNotHeldError extends Error {
  constructor() {
    super('VIDEO_LEASE_NOT_HELD');
  }
}

// Same server-side bridge as lib/store.ts, without requiring the token
// encryption key: worker actions never touch the stored X connection.
async function store(action: string, payload: Record<string, unknown> = {}) {
  const url = process.env.SUPABASE_URL;
  const syncSecret = process.env.SUPABASE_SYNC_SECRET;
  if (!url || !syncSecret) throw new Error('STORE_CONFIG_REQUIRED');
  const response = await fetch(url + '/functions/v1/bookmark-pilot-store', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-bookmark-sync-secret': syncSecret,
    },
    body: JSON.stringify({ action, ...payload }),
    cache: 'no-store',
  });
  const data = await response.json();
  if (response.status === 409) throw new VideoLeaseNotHeldError();
  if (!response.ok) throw new Error('STORE_REQUEST_FAILED_' + response.status);
  return data;
}

export async function claimVideoJob(workerId: string): Promise<ClaimedVideoJob | null> {
  const result = await store('claim_video_analysis', {
    worker_id: workerId,
    lease_seconds: VIDEO_LEASE_SECONDS,
  });
  return result.data ?? null;
}

export async function completeVideoJob(
  workerId: string,
  bookmarkId: string,
  result: VideoAnalysisResult,
  analysisModel: string,
  frameCount: number,
): Promise<void> {
  await store('complete_video_analysis', {
    worker_id: workerId,
    bookmark_id: bookmarkId,
    result,
    analysis_model: analysisModel,
    frame_count: frameCount,
  });
}

export async function failVideoJob(
  workerId: string,
  bookmarkId: string,
  disposition: 'failed' | 'unavailable',
  error: string,
): Promise<void> {
  await store('fail_video_analysis', {
    worker_id: workerId,
    bookmark_id: bookmarkId,
    disposition,
    error: error.slice(0, 500),
  });
}
