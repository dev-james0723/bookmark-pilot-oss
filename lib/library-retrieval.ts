import 'server-only';
import { searchLibrary,searchTokens } from './library-search';
import { listBookmarkInventory } from './store';
import { buildLibraryChunks,type LibraryChunk } from './library-chunks';
import type { BookmarkRecord } from './agent-x/contracts';
import type { BookmarkInventory } from './library-inventory';
import type { IntelligenceBookmark } from './intelligence';
import type { FocusSignal } from './taxonomy';
import type { EvidenceResult } from './library-evidence';
import { bookmarkObservedAt } from './bookmark-metadata';

export type RetrievalOptions = { limit?: number; project?: string; contentType?: string; bookmarkIds?: string[]; videoOnly?: boolean; inventory?:BookmarkInventory<BookmarkRecord> };

function currentEvidence(item:BookmarkRecord, chunk:LibraryChunk, score:number, id?:string):EvidenceResult {
  return {bookmark_id:item.id,chunk_id:id || 'local:'+item.id+':'+chunk.chunk_kind+':'+chunk.chunk_index+':'+chunk.content_hash.slice(0,12),score,semantic_score:0,lexical_score:score,
    title:item.ai_title || item.title || item.primary_tag || 'Saved item',source_url:item.source_url,excerpt:chunk.content.slice(0,700),chunk_kind:chunk.chunk_kind,
    start_seconds:chunk.start_seconds,end_seconds:chunk.end_seconds,project:item.ai_related_projects?.[0] || null,category:item.primary_category || null,tags:item.ai_tags || [],reason:'Stored evidence match',
    published_at:item.published_at ?? null,first_seen_at:item.first_seen_at,observed_at:bookmarkObservedAt(item),capture_coverage:item.coverage || 'unknown',content_hash:item.content_hash};
}
function fallback(query:string,items:BookmarkRecord[],limit:number):EvidenceResult[] {
  const tokens=searchTokens(query);
  return searchLibrary(query,items as IntelligenceBookmark[],items.length).flatMap(row=>{
    const chunks=buildLibraryChunks(row.item).map(chunk=>({chunk,score:tokens.filter(t=>chunk.content.toLowerCase().includes(t)).length})).sort((a,b)=>b.score-a.score);
    const best=chunks.find(c=>c.score>0);return best?[currentEvidence(row.item,best.chunk,row.score)]:[];
  }).slice(0,limit);
}

export async function retrieveLibraryEvidence(query: string, options: RetrievalOptions = {}) {
  const limit = Math.max(1, Math.min(20, options.limit ?? 8));
  const inventory=options.inventory || await listBookmarkInventory();
  const items=inventory.items.filter(item=>(!options.bookmarkIds||options.bookmarkIds.includes(item.id))
    &&(!options.project||[...(item.ai_related_projects || []),...(item.projects || [])].some(p=>p.toLowerCase()===options.project!.toLowerCase()))
    &&(!options.contentType||item.content_type===options.contentType)&&(!options.videoOnly||item.has_video||item.content_type==='video'));
  const byId=new Map(items.map(item=>[item.id,item]));
  const lexical=fallback(query,items,limit);let hybrid:EvidenceResult[]=[];
  if(!items.length)return {mode:'lexical-fallback' as const,evidence:[],library:inventory.status};
  const url = process.env.SUPABASE_URL;
  const secret = process.env.SUPABASE_SYNC_SECRET;
  if (url && secret) {
    try {
      const response = await fetch(url + '/functions/v1/bookmark-pilot-embed', { method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'x-bookmark-sync-secret': secret },
        body: JSON.stringify({ action: 'search', query, limit, project: options.project ?? null,
          content_type: options.contentType ?? null, bookmark_ids: items.map(item=>item.id), video_only: !!options.videoOnly }),signal:AbortSignal.timeout(10000) });
      if (response.ok) {
        const payload = await response.json();
        // An empty semantic index is not proof that the owner's saved library has no matches.
        if (Array.isArray(payload.evidence)) hybrid=payload.evidence.flatMap((row:EvidenceResult)=>{
          const item=byId.get(row.bookmark_id);if(!item)return [];
          const chunk=buildLibraryChunks(item).find(c=>c.chunk_kind===row.chunk_kind&&(c.chunk_kind!=='video_key_moment'||c.start_seconds===row.start_seconds));
          if(!chunk)return [];
          return [{...currentEvidence(item,chunk,Number(row.score)||0,typeof row.excerpt==='string'&&chunk.content.startsWith(row.excerpt)?row.chunk_id:undefined),semantic_score:Number(row.semantic_score)||0,reason:row.reason || 'Meaning match'}];
        });
      }
    } catch {}
  }
  const merged=new Map<string,EvidenceResult>();
  for(const evidence of [...hybrid,...lexical]) {
    const key=evidence.bookmark_id+':'+evidence.chunk_kind+':'+evidence.start_seconds;
    if(!merged.has(key))merged.set(key,evidence);
  }
  const combined=[...merged.values()];
  const seen=new Set<string>();const first=combined.filter(e=>{if(seen.has(e.bookmark_id))return false;seen.add(e.bookmark_id);return true;});
  return {mode:hybrid.length?'hybrid' as const:'lexical-fallback' as const,evidence:[...first,...combined.filter(e=>!first.includes(e))].slice(0,limit),library:inventory.status};
}

export async function retrieveProjectRadar(focus: FocusSignal[], perProject = 2) {
  const projects = focus.filter(signal => signal.kind === 'project' && signal.weight >= .45).slice(0, 4);
  const groups = await Promise.all(projects.map(async signal => {
    const result = await retrieveLibraryEvidence(signal.label, { limit: perProject });
    return result.evidence.map(evidence => ({ ...evidence, project: signal.label,
      score: Math.min(1, evidence.score * signal.weight),
      reason: `Relevant to ${signal.label} because this evidence matches your active project focus (${evidence.reason.toLowerCase()}).` }));
  }));
  return groups.flat().sort((a,b) => b.score - a.score).slice(0, 6);
}
