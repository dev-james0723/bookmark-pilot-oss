import { NextRequest } from 'next/server';
import { bookmarkData } from '../../../../lib/agent-x/server';
import { requireAgentOwner, agentJson, apiFailure } from '../../../../lib/agent-x/api';
export async function GET(request: NextRequest) { const owner=requireAgentOwner(request); if ('response' in owner) return owner.response;
  try {
    const [items,focus]=await Promise.all([bookmarkData.bookmarks(),bookmarkData.focus()]);
    const q=(request.nextUrl.searchParams.get('q') || '').slice(0,120).toLowerCase();
    const refs=items.slice(0,500).flatMap(i=>[{type:'bookmark',id:i.id,label:i.ai_title || i.title || i.primary_tag || i.id},...(i.has_video ? [{type:'video',id:i.id,label:i.ai_title || i.title || i.id}] : []),{type:'graph-node',id:i.id,label:i.ai_title || i.title || i.id}]);
    refs.push(...focus.map(f=>({type:f.kind,id:f.label,label:f.label})));
    for (const tag of new Set(items.flatMap(i=>i.ai_tags || []))) refs.push({type:'tag',id:tag,label:tag});
    return agentJson({context:refs.filter(r=>!q || r.label.toLowerCase().includes(q)).slice(0,100)});
  } catch(error) { return apiFailure(error); }
}
