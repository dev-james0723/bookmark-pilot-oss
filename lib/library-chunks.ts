import { createHash } from 'node:crypto';

export type ChunkInput = {
  id: string; title?: string | null; text?: string | null; ai_title?: string | null;
  ai_summary?: string | null; ai_why_useful?: string | null; primary_category?: string | null;
  primary_tag?: string | null; ai_tags?: string[] | null; ai_related_projects?: string[] | null;
  video_transcript_excerpt?: string | null;
  video_summary?: string | null;
  notes?: string | null;
  video_key_moments?: Array<{ timestamp?: string; title?: string; detail?: string }> | null;
};

export type LibraryChunk = {
  bookmark_id: string; chunk_kind: 'post' | 'ai_summary' | 'video_transcript' | 'video_key_moment' | 'note';
  chunk_index: number; content: string; content_hash: string; start_seconds: number | null;
  end_seconds: number | null; metadata: Record<string, unknown>;
};

export function timestampSeconds(value = '') {
  const parts = value.split(':').map(Number);
  if (!parts.length || parts.some(part => !Number.isFinite(part))) return null;
  return Math.max(0, parts.reduce((total, part) => total * 60 + part, 0));
}

function normalize(parts: Array<string | null | undefined>) {
  return [...new Set(parts.map(value => value?.trim()).filter((value): value is string => !!value))].join('\n');
}

function chunk(item: ChunkInput, kind: LibraryChunk['chunk_kind'], index: number, content: string,
  start: number | null, metadata: Record<string, unknown>): LibraryChunk {
  return { bookmark_id: item.id, chunk_kind: kind, chunk_index: index, content,
    content_hash: createHash('sha256').update(content + (start ?? '')).digest('hex'),
    start_seconds: start, end_seconds: null, metadata };
}

export function buildLibraryChunks(item: ChunkInput): LibraryChunk[] {
  const rows: LibraryChunk[] = [];
  // Display titles may be generated or edited. Only captured post text is a source quote.
  const post = normalize([item.text]);
  if (post) rows.push(chunk(item, 'post', 0, post, null, { coverage: 'source' }));
  const analysis = normalize([item.title, item.ai_title, item.ai_summary, item.ai_why_useful, item.video_summary, item.primary_category, item.primary_tag,
    ...(item.ai_tags ?? []), ...(item.ai_related_projects ?? [])]);
  if (analysis) rows.push(chunk(item, 'ai_summary', 0, analysis, null, { coverage: 'analysis' }));
  const excerpt = normalize([item.video_transcript_excerpt]);
  if (excerpt) rows.push(chunk(item, 'video_transcript', 0, excerpt, null, { coverage: 'partial' }));
  (item.video_key_moments ?? []).forEach((moment, index) => {
    const content = normalize([moment.title, moment.detail]);
    if (content) rows.push(chunk(item, 'video_key_moment', index, content,
      timestampSeconds(moment.timestamp), { coverage: 'key_moment', timestamp: moment.timestamp ?? '' }));
  });
  const notes = normalize([item.notes]);
  if (notes) rows.push(chunk(item, 'note', 0, notes, null, { coverage: 'annotation' }));
  return rows;
}
