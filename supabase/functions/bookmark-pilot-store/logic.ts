export type ExistingBookmark = {
  [key: string]: unknown;
  id: string;
  content_hash: string;
  manual_classification: boolean;
  topics: string[];
  first_seen_at: string;
  analysis_status?: string;
  has_video?: boolean;
  video_analysis_status?: string;
};

export type IncomingBookmark = {
  id: string;
  source_url: string;
  author: string;
  title: string;
  text: string;
  topics: string[];
  first_seen_at: string;
  observed_at: string;
  published_at: string | null;
  coverage: string;
  content_hash: string;
  links: unknown[];
  media?: unknown[];
  has_video?: boolean;
  video_analysis_status?: string;
  analysis_status: string;
};

function textArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function jsonArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function positiveInteger(value: unknown, fallback = 1): number {
  return Number.isInteger(value) && Number(value) > 0 ? Number(value) : fallback;
}

function nonNegativeInteger(value: unknown, fallback = 0): number {
  return Number.isInteger(value) && Number(value) >= 0 ? Number(value) : fallback;
}

function mediaFingerprint(value: unknown): string {
  if (!Array.isArray(value)) return '[]';
  const normalized = value
    .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
    .map(entry => ({
      media_key: typeof entry.media_key === 'string' ? entry.media_key : '',
      type: typeof entry.type === 'string' ? entry.type : '',
      duration_ms: typeof entry.duration_ms === 'number' ? entry.duration_ms : null,
    }))
    .sort((a, b) =>
      a.media_key.localeCompare(b.media_key) ||
      a.type.localeCompare(b.type) ||
      Number(a.duration_ms ?? -1) - Number(b.duration_ms ?? -1),
    );
  return JSON.stringify(normalized);
}

function preservedBase(previous?: ExistingBookmark) {
  return {
    projects: textArray(previous?.projects),
    reading_state: typeof previous?.reading_state === 'string' && previous.reading_state
      ? previous.reading_state
      : 'unread',
    notes: typeof previous?.notes === 'string' ? previous.notes : '',
    manual_classification: previous?.manual_classification === true,

    ai_title: nullableString(previous?.ai_title),
    ai_summary: nullableString(previous?.ai_summary),
    ai_tags: textArray(previous?.ai_tags),
    ai_related_projects: textArray(previous?.ai_related_projects),
    ai_why_useful: nullableString(previous?.ai_why_useful),
    ai_confidence: finiteNumber(previous?.ai_confidence),
    analysis_model: nullableString(previous?.analysis_model),
    analysis_version: positiveInteger(previous?.analysis_version, 1),
    analyzed_at: nullableString(previous?.analyzed_at),
    analysis_error: nullableString(previous?.analysis_error),

    primary_category: nullableString(previous?.primary_category),
    primary_tag: nullableString(previous?.primary_tag),
    category_path: textArray(previous?.category_path),
    content_type: nullableString(previous?.content_type),
    suggested_action: nullableString(previous?.suggested_action),
    taxonomy_confidence: finiteNumber(previous?.taxonomy_confidence),
    taxonomy_version: positiveInteger(previous?.taxonomy_version, 1),

    video_summary: nullableString(previous?.video_summary),
    video_key_moments: jsonArray(previous?.video_key_moments),
    video_transcript_excerpt: nullableString(previous?.video_transcript_excerpt),
    video_duration_seconds: finiteNumber(previous?.video_duration_seconds),
    video_analyzed_at: nullableString(previous?.video_analyzed_at),
    video_watch_version: positiveInteger(previous?.video_watch_version, 1),
    video_source_hash: nullableString(previous?.video_source_hash),
    video_error: nullableString(previous?.video_error),
    video_processing_at: nullableString(previous?.video_processing_at),
    video_priority: nonNegativeInteger(previous?.video_priority, 0),
    video_requested_at: nullableString(previous?.video_requested_at),
    video_tags: textArray(previous?.video_tags),
  };
}

const EMPTY_AI_ANALYSIS = {
  ai_title: null,
  ai_summary: null,
  ai_tags: [] as string[],
  ai_related_projects: [] as string[],
  ai_why_useful: null,
  ai_confidence: null,
  analysis_model: null,
  analyzed_at: null,
  analysis_error: null,
  primary_category: null,
  primary_tag: null,
  category_path: [] as string[],
  content_type: null,
  suggested_action: null,
  taxonomy_confidence: null,
};

const EMPTY_VIDEO_ANALYSIS = {
  video_summary: null,
  video_key_moments: [] as unknown[],
  video_transcript_excerpt: null,
  video_duration_seconds: null,
  video_analyzed_at: null,
  video_source_hash: null,
  video_error: null,
  video_processing_at: null,
  video_tags: [] as string[],
};

export function prepareBookmarkRows(
  items: IncomingBookmark[],
  existing: ExistingBookmark[],
) {
  const old = new Map(existing.map(row => [row.id, row]));
  return items.map(item => {
    const previous = old.get(item.id);
    const sameContent = previous?.content_hash === item.content_hash;
    const incomingMedia = jsonArray(item.media);
    const previousMedia = jsonArray(previous?.media);
    const becameVideo = !!item.has_video && !previous?.has_video;
    const stoppedBeingVideo = !item.has_video && !!previous?.has_video;
    const videoMediaChanged = !!item.has_video && !!previous?.has_video &&
      mediaFingerprint(incomingMedia) !== mediaFingerprint(previousMedia);
    const videoSourceChanged = becameVideo || stoppedBeingVideo || videoMediaChanged;

    const videoStatus = item.has_video
      ? (videoSourceChanged
          ? 'pending'
          : (typeof previous?.video_analysis_status === 'string' && previous.video_analysis_status
              ? previous.video_analysis_status
              : (item.video_analysis_status || 'pending')))
      : 'not_video';

    const base = preservedBase(previous);
    const manualClassification = base.manual_classification;

    return {
      ...base,
      id: item.id,
      source_url: item.source_url,
      author: item.author || '',
      title: item.title || '',
      text: item.text || '',
      topics: manualClassification ? textArray(previous?.topics) : textArray(item.topics),
      projects: textArray(base.projects),
      reading_state: base.reading_state,
      notes: base.notes,
      manual_classification: manualClassification,
      first_seen_at: typeof previous?.first_seen_at === 'string' && previous.first_seen_at
        ? previous.first_seen_at
        : item.first_seen_at,
      last_seen_at: item.observed_at,
      published_at: item.published_at,
      coverage: item.coverage || 'post-only',
      content_hash: item.content_hash,
      raw_links: jsonArray(item.links),
      media: incomingMedia,
      has_video: !!item.has_video,
      video_analysis_status: videoStatus,
      analysis_status: sameContent
        ? (typeof previous?.analysis_status === 'string' && previous.analysis_status
            ? previous.analysis_status
            : 'pending')
        : (item.analysis_status || 'pending'),
      ...(sameContent ? {} : EMPTY_AI_ANALYSIS),
      ...(videoSourceChanged ? EMPTY_VIDEO_ANALYSIS : {}),
    };
  });
}

export type VideoDescriptor = {
  media_key: string;
  media_type: 'video';
  duration_ms: number | null;
  preview_url: string | null;
  video_content_hash: string;
};

export type IncomingVideoBookmark = {
  id: string;
  video: VideoDescriptor | null;
};

export type ExistingVideoAnalysisRow = {
  bookmark_id: string;
  video_content_hash: string;
  status: string;
  attempt_count: number;
  worker_id: string | null;
  lease_expires_at: string | null;
  last_error: string | null;
  summary_zh_hant: string | null;
  key_points: unknown;
  visual_highlights: unknown;
  spoken_highlights: unknown;
  why_useful: string | null;
  relevant_projects: string[];
  confidence: number | null;
  transcript_source: string | null;
  analysis_limitations: string | null;
  analysis_model: string | null;
  frame_count: number | null;
  analyzed_at: string | null;
};

const PENDING_QUEUE_STATE = {
  status: 'pending',
  attempt_count: 0,
  worker_id: null,
  lease_expires_at: null,
  last_error: null,
  summary_zh_hant: null,
  key_points: [],
  visual_highlights: [],
  spoken_highlights: [],
  why_useful: null,
  relevant_projects: [],
  confidence: null,
  transcript_source: null,
  analysis_limitations: null,
  analysis_model: null,
  frame_count: null,
  analyzed_at: null,
};

export type VideoAnalysisConditionalUpdate = {
  bookmark_id: string;
  expectedHash: string;
  fields: Record<string, unknown>;
};

export type VideoAnalysisWriteBatch = {
  // No row was observed for this bookmark: caller must insert only if the
  // row is still absent (e.g. `ON CONFLICT (bookmark_id) DO NOTHING`), so a
  // worker that already claimed a row created by a concurrent sync is untouched.
  inserts: Record<string, unknown>[];
  // A row existed with `expectedHash`: caller must write only if the stored
  // hash is still `expectedHash` (e.g. `UPDATE ... WHERE video_content_hash =
  // expectedHash`), so a stale snapshot from an overlapping sync can't requeue
  // a row another sync already advanced.
  conditionalUpdates: VideoAnalysisConditionalUpdate[];
};

export function prepareVideoAnalysisRows(
  items: IncomingVideoBookmark[],
  existing: ExistingVideoAnalysisRow[],
): VideoAnalysisWriteBatch {
  const old = new Map(existing.map(row => [row.bookmark_id, row]));
  const inserts: Record<string, unknown>[] = [];
  const conditionalUpdates: VideoAnalysisConditionalUpdate[] = [];
  for (const item of items) {
    if (!item.video) continue;
    const video = item.video;
    const previous = old.get(item.id);
    // Unchanged hash means the stored row already has this metadata. Emitting
    // nothing avoids writing a stale status/lease snapshot over a worker's claim.
    if (previous?.video_content_hash === video.video_content_hash) continue;
    const row = {
      bookmark_id: item.id,
      media_key: video.media_key,
      media_type: video.media_type,
      duration_ms: video.duration_ms,
      preview_url: video.preview_url,
      video_content_hash: video.video_content_hash,
      ...PENDING_QUEUE_STATE,
    };
    if (previous) {
      const { bookmark_id, ...fields } = row;
      conditionalUpdates.push({ bookmark_id, expectedHash: previous.video_content_hash, fields });
    } else {
      inserts.push(row);
    }
  }
  return { inserts, conditionalUpdates };
}

export function countChanged(
  items: IncomingBookmark[],
  existing: ExistingBookmark[],
) {
  const old = new Map(existing.map(row => [row.id, row]));
  return items.filter(item => {
    const previous = old.get(item.id);
    if (!previous) return true;
    if (previous.content_hash !== item.content_hash) return true;
    return mediaFingerprint(previous.media) !== mediaFingerprint(item.media);
  }).length;
}
