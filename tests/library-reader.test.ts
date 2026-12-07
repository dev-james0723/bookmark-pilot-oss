import { expect,it } from 'vitest';
import { RetrievalAdapter } from '../lib/agent-x/retrieval-adapter';
import { FakeData } from './agent-x/fixtures';
import { renderBookmarkMarkdown } from '../lib/knowledge-markdown';
const path='../supabase/functions/bookmark-pilot-store/library-read';const reader=await import(path).catch(()=>({}));
it('preserves video analysis and user metadata on both paged reads and stable-ID lookup',async()=>{
  expect(typeof reader.handleLibraryRead).toBe('function');
  const db={from:(table:string)=>{
    let head=false;
    const rows=table==='bookmark_pilot_video_analysis'?[{bookmark_id:'123',summary_zh_hant:'Existing video analysis'}]:[{id:'123',text:'Captured wording',source_url:'https://x.com/i/status/123',first_seen_at:'2026-09-27T00:00:00Z',last_seen_at:'2026-10-01T01:02:03Z',notes:'Keep user note',projects:['Piano']}];
    const query={select:(_:unknown,options?:{head?:boolean})=>{head=!!options?.head;return query;},eq:()=>query,order:()=>query,limit:()=>query,gt:()=>query,lt:()=>query,in:async()=>({data:rows}),maybeSingle:async()=>({data:rows[0]}),then:(resolve:(value:unknown)=>void)=>resolve({data:head?null:rows,count:1})};return query;
  }};
  for(const body of [{action:'get_bookmark',id:'123'},{action:'list_bookmark_page',limit:10}]) {
    const response=await reader.handleLibraryRead(db,body);const payload=await response.json();
    const row=Array.isArray(payload.data)?payload.data[0]:payload.data;
    expect(row).toMatchObject({id:'123',observed_at:'2026-10-01T01:02:03Z',notes:'Keep user note',projects:['Piano'],video_analysis:{summary_zh_hant:'Existing video analysis'}});
    const data=new FakeData();data.bookmarks=async()=>[row];
    const adapter=new RetrievalAdapter(data,async()=>({mode:'lexical',evidence:[{bookmark_id:'123',chunk_kind:'post',excerpt:row.text} as never]}));
    expect((await adapter.search({query:'wording'},[])).evidence[0].observedAt).toBe('2026-10-01T01:02:03Z');
    expect(renderBookmarkMarkdown(row,{loaded:1,totalStored:1,complete:true,lastSuccessAt:null,observedAt:'2026-10-18T00:00:00Z',stale:true}).content).toContain('observed_at: "2026-10-01T01:02:03Z"');
  }
  expect(await reader.handleLibraryRead(db,{action:'save_state'})).toBeNull();
});
