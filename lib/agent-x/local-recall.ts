import { searchLibrary,searchTokens } from '../library-search';
import { contextScope } from './context';
import { safeEvidenceUrl } from './evidence-url';
import type { BookmarkRecord, ContextRef, Evidence } from './contracts';
import { bookmarkObservedAt } from '../bookmark-metadata';

export function localRecall(query: string, items: BookmarkRecord[], context: ContextRef[] = []): Evidence[] {
  const scope = contextScope(context);
  const scoped = items.filter(item => (!scope.bookmarkIds.length || scope.bookmarkIds.includes(item.id))
    && (!scope.projects.length || scope.projects.some(p => item.ai_related_projects?.includes(p)))
    && (!scope.tags.length || scope.tags.some(t => [item.primary_tag, item.primary_category, ...(item.ai_tags || [])].includes(t)))
    && (!scope.videoOnly || item.has_video));
  const rows = searchLibrary(query, scoped, 8);
  const selected = rows.length ? rows.map(r => r.item as BookmarkRecord) : scope.bookmarkIds.length ? scoped.slice(0, 4) : [];
  const tokens=searchTokens(query);
  return selected.flatMap(item=>{
    const candidates:Array<{text:string;coverage:Evidence['coverage']}>= [
      {text:item.text || '',coverage:'source'},
      {text:[item.title,item.ai_title,item.ai_summary,item.ai_why_useful,item.video_summary,item.primary_category,item.primary_tag,...(item.ai_tags || []),...(item.ai_related_projects || [])].filter(Boolean).join('\n'),coverage:'analysis'},
      {text:item.notes || '',coverage:'annotation'},
      {text:item.video_transcript_excerpt || '',coverage:'partial'},
    ];
    const best=candidates.filter(c=>c.text).map(c=>({...c,score:tokens.filter(t=>c.text.toLowerCase().includes(t)).length})).sort((a,b)=>b.score-a.score)[0];
    return best?[{evidenceId:'offline:'+item.id+':'+best.coverage,bookmarkId:item.id,title:item.ai_title || item.title || item.primary_tag || 'Cached saved item',
      excerpt:best.text.slice(0,1200),sourceUrl:safeEvidenceUrl(item.source_url),whyRelevant:'Local cached keyword recall',coverage:best.coverage,origin:'library' as const,
      publishedAt:item.published_at ?? null,firstSeenAt:item.first_seen_at,observedAt:bookmarkObservedAt(item),captureCoverage:item.coverage || 'unknown',contentHash:item.content_hash}]:[];
  });
}
