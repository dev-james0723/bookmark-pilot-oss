import { NextRequest,NextResponse } from 'next/server';
import { feedSecretHash,filterProfessionalFeed } from './social-feed';
import { feedPage } from './feed-page';
import { readOwnerContext } from './store';

export async function privateContextFeed(request:NextRequest) {
  const reply=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
  const token=/^Bearer ([a-zA-Z0-9_-]{50,110})$/.exec(request.headers.get('authorization')||'');
  if (!token) return reply({error:'context-not-authorized'},403);
  const raw=request.nextUrl.searchParams.get('cursor');
  if (raw!==null && !/^[0-9]{1,18}$/.test(raw)) return reply({error:'invalid-cursor'},400);
  try {
    const rows=await readOwnerContext(feedSecretHash(token[1]),raw||'0');
    if (rows===null) return reply({error:'context-not-authorized'},403);
    const {items,last,hasMore}=feedPage(rows,16,2*1024*1024,row=>({
      id:row.id,source_url:'https://x.com/i/status/'+row.id,title:row.title,text:row.text,text_truncated:row.text_truncated,summary:row.ai_summary||'',
      primary_category:row.primary_category,tags:(row.ai_tags||[]).slice(0,10),route:filterProfessionalFeed(row)?.route??null,
      first_seen_at:row.first_seen_at,last_seen_at:row.last_seen_at,
      external_urls:row.raw_links.map(link=>link.url).filter(url=>typeof url==='string'&&/^https?:\/\//i.test(url)),
    }));
    const nextCursor=last?.revision??raw;
    return reply({schemaVersion:1,items,nextCursor,hasMore,coverage:'stored_bookmarks'});
  } catch {return reply({error:'context-store-unavailable'},503);}
}
