export type EvidenceResult = {
  bookmark_id: string; chunk_id: string | null; score: number; semantic_score: number;
  lexical_score: number; title: string; source_url: string; excerpt: string; chunk_kind: string;
  start_seconds: number | null; end_seconds: number | null; project: string | null;
  category: string | null; tags: string[]; reason: string;
  published_at?: string | null; first_seen_at?: string; observed_at?: string | null;
  capture_coverage?: string; content_hash?: string;
};

export function deterministicAnswer(evidence: EvidenceResult[]) {
  const count = new Set(evidence.map(e => e.bookmark_id)).size;
  return count ? `I found ${count} relevant item${count === 1 ? '' : 's'} in your library.`
    : 'I could not find relevant evidence in your library.';
}

export function videoEvidenceHref(row: EvidenceResult) {
  const base = '/library?bookmark=' + encodeURIComponent(row.bookmark_id);
  return row.start_seconds == null ? base : base + '&t=' + Math.floor(row.start_seconds);
}

export type LibraryQuestionResult = { answer:string; evidence:EvidenceResult[]; error?:string; library?:import('./library-inventory').LibraryStatus };
export async function runLibraryQuestion(query:string, handlers:{busy:(value:boolean)=>void;result:(value:LibraryQuestionResult)=>void}, transport:typeof fetch=fetch) {
  handlers.busy(true);
  try {
    const response=await transport('/api/library/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query}),signal:AbortSignal.timeout(20000)});
    if(!response.ok)throw new Error('request-failed');
    const data=await response.json();
    if(typeof data.answer!=='string'||!Array.isArray(data.evidence))throw new Error('invalid-answer');
    handlers.result(data);
  } catch {handlers.result({answer:'暫時未能搜尋收藏，請重試。',evidence:[],error:'library-request-failed'});}
  finally {handlers.busy(false);}
}
