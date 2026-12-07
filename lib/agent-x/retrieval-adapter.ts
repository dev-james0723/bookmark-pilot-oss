import { buildLibraryChunks } from '../library-chunks';
import type { RetrievalOptions } from '../library-retrieval';
import type { EvidenceResult } from '../library-evidence';
import { safeUrl } from '../security';
import { contextScope } from './context';
import type { BookmarkData, BookmarkRecord, ContextRef, Evidence } from './contracts';
import type { BookmarkInventory } from '../library-inventory';
import { bookmarkObservedAt } from '../bookmark-metadata';

export type EvidenceQuery = { query: string; limit?: number; bookmarkIds?: string[]; project?: string; videoOnly?: boolean;
  author?: string; after?: string; before?: string };
export type LibraryRetriever = (query: string, options: RetrievalOptions) => Promise<{ mode: string; evidence: EvidenceResult[] }>;

function projectOrTagMatches(item: BookmarkRecord, context: ContextRef[]) {
  const scope = contextScope(context);
  const projects = [...(item.ai_related_projects || []), ...(item.projects || [])].map(p => p.toLowerCase());
  const tags = [item.primary_tag || '', item.primary_category || '', ...(item.ai_tags || []), ...(item.topics || [])].map(p => p.toLowerCase());
  return (!scope.projects.length || scope.projects.some(p => projects.includes(p.toLowerCase())))
    && (!scope.tags.length || scope.tags.some(p => tags.includes(p.toLowerCase())));
}
export function scopedBookmarks(items: BookmarkRecord[], context: ContextRef[], query: EvidenceQuery) {
  const scope = contextScope(context);
  const explicit = query.bookmarkIds;
  return items.filter(item => (!scope.bookmarkIds.length || scope.bookmarkIds.includes(item.id))
    && (explicit === undefined || explicit.includes(item.id)) && projectOrTagMatches(item, context)
    && (!query.project || [...(item.ai_related_projects || []), ...(item.projects || [])].some(p => p.toLowerCase() === query.project.toLowerCase()))
    && (!(scope.videoOnly || query.videoOnly) || item.has_video || !!item.video_key_moments?.length)
    && (!query.author || item.author?.toLowerCase().includes(query.author.toLowerCase()))
    && (!query.after || item.first_seen_at >= query.after) && (!query.before || item.first_seen_at <= query.before));
}
function mapEvidence(row: EvidenceResult, item: BookmarkRecord): Evidence {
  const original = row.chunk_kind === 'post';
  return { evidenceId: row.chunk_id || 'bookmark:' + row.bookmark_id + ':post', bookmarkId: row.bookmark_id,
    title: String(item.ai_title || item.title || row.title || 'Saved item').slice(0, 180),
    excerpt: String(original ? item.text || '' : row.excerpt || '').slice(0, 1200),
    sourceUrl: safeUrl(item.source_url) || undefined,
    author: item.author, publishedAt: item.published_at ?? null, firstSeenAt: item.first_seen_at,
    observedAt: bookmarkObservedAt(item), captureCoverage: item.coverage || 'unknown', contentHash: item.content_hash,
    startSeconds: Number.isFinite(row.start_seconds) && row.start_seconds != null ? Math.max(0, row.start_seconds) : undefined,
    endSeconds: Number.isFinite(row.end_seconds) && row.end_seconds != null ? Math.max(0, row.end_seconds) : undefined,
    whyRelevant: String(row.reason || 'Library evidence').slice(0, 240),
    coverage: row.chunk_kind === 'video_transcript' ? 'partial' : row.chunk_kind === 'video_key_moment' ? 'key_moment' : row.chunk_kind === 'ai_summary' ? 'analysis' : row.chunk_kind === 'note' ? 'annotation' : 'source', origin: 'library' };
}
export class RetrievalAdapter {
  private snapshot?: Promise<BookmarkInventory<BookmarkRecord>>;
  constructor(private readonly data: BookmarkData, private readonly retrieve: LibraryRetriever) {}
  async inventory() {
    return this.snapshot ??= this.data.inventory ? this.data.inventory() : this.data.bookmarks().then(items => ({items, status:{loaded:items.length,totalStored:null,complete:false,lastSuccessAt:null,observedAt:new Date().toISOString(),stale:true,reason:'LEGACY_INVENTORY'}}));
  }
  async status() { return (await this.inventory()).status; }
  async rehydrate(previous: Evidence[], context: ContextRef[]) {
    const snapshot=await this.inventory();
    const items=new Map(scopedBookmarks(snapshot.items,context,{query:''}).map(item=>[item.id,item]));
    const evidence:Evidence[]=[];
    for(const prior of previous.slice(-20)) {
      const item=items.get(prior.bookmarkId); if(prior.origin!=='library'||!item) continue;
      const kind=prior.coverage==='source'?'post':prior.coverage==='analysis'?'ai_summary':prior.coverage==='annotation'?'note':prior.coverage==='key_moment'?'video_key_moment':'video_transcript';
      const chunk=buildLibraryChunks(item).find(c=>c.chunk_kind===kind && (kind!=='video_key_moment'||c.start_seconds===prior.startSeconds));
      if(!chunk) continue;
      const mapped=mapEvidence({bookmark_id:item.id,chunk_id:prior.excerpt===chunk.content.slice(0,1200)?prior.evidenceId:'local:'+item.id+':'+chunk.chunk_kind+':'+chunk.chunk_index+':'+chunk.content_hash.slice(0,12),chunk_kind:chunk.chunk_kind,excerpt:chunk.content,title:item.title,reason:'Revalidated previous conversation evidence',start_seconds:chunk.start_seconds,end_seconds:chunk.end_seconds} as EvidenceResult,item);
      evidence.push({...mapped,lastSyncSuccessAt:snapshot.status.lastSuccessAt});
    }
    return [...new Map(evidence.map(e=>[e.evidenceId,e])).values()].slice(-6);
  }
  async search(query: EvidenceQuery, context: ContextRef[]) {
    const limit = Math.min(20, Math.max(1, query.limit || 8));
    const snapshot = await this.inventory();
    const items = scopedBookmarks(snapshot.items, context, query);
    if (!items.length) return { mode: 'empty-scope', evidence: [] as Evidence[] };
    const scope = contextScope(context);
    const result = await this.retrieve(query.query, { limit: 20, bookmarkIds: items.map(i => i.id),inventory:snapshot,
      videoOnly: query.videoOnly || scope.videoOnly });
    const allowed = new Set(items.map(i => i.id));
    const byId = new Map(items.map(item => [item.id, item]));
    const evidence = result.evidence.filter(row => allowed.has(row.bookmark_id)).map(row => ({...mapEvidence(row, byId.get(row.bookmark_id)!),lastSyncSuccessAt:snapshot.status.lastSuccessAt})).filter(e => e.excerpt);
    // Exact page context can be read even when a deictic question has no keyword match.
    // Reuse the Intelligence v2 deterministic chunk builder; no second index/search database.
    if (scope.bookmarkIds.length || query.bookmarkIds?.length) {
      for (const item of items.slice(0, 4)) for (const chunk of buildLibraryChunks(item)) {
        if (query.videoOnly && !chunk.chunk_kind.startsWith('video_')) continue;
        const id = 'local:' + item.id + ':' + chunk.chunk_kind + ':' + chunk.chunk_index + ':' + chunk.content_hash.slice(0, 12);
        if (evidence.some(e => e.bookmarkId === item.id && e.excerpt === chunk.content.slice(0, 1200))) continue;
        evidence.push({ evidenceId: id, bookmarkId: item.id, title: (item.ai_title || item.title || item.primary_tag || 'Saved item').slice(0,180),
          excerpt: chunk.content.slice(0, 1200), sourceUrl: safeUrl(item.source_url) || undefined,
          startSeconds: chunk.start_seconds ?? undefined, endSeconds: chunk.end_seconds ?? undefined,
          author:item.author,publishedAt:item.published_at ?? null,firstSeenAt:item.first_seen_at,observedAt:bookmarkObservedAt(item),
          captureCoverage:item.coverage || 'unknown',contentHash:item.content_hash,lastSyncSuccessAt:snapshot.status.lastSuccessAt,
          whyRelevant: 'Explicit saved-item context', coverage: chunk.metadata.coverage as Evidence['coverage'], origin: 'library' });
      }
    }
    const unique=[...new Map(evidence.map(e=>[e.evidenceId,e])).values()];
    const seen=new Set<string>(); const first=unique.filter(e=>{if(seen.has(e.bookmarkId))return false;seen.add(e.bookmarkId);return true;});
    const firstIds=new Set(first.map(e=>e.evidenceId));
    return { mode: result.mode, evidence: [...first,...unique.filter(e=>!firstIds.has(e.evidenceId))].slice(0,limit) };
  }
}
