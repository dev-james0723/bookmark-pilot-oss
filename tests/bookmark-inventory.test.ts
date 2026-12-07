import { afterEach, describe, expect, it, vi } from 'vitest';
import * as store from '../lib/store';
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
function transport(rows:Array<{id:string}>, badCursor=false) {
  vi.stubEnv('SUPABASE_URL','https://fixture.invalid'); vi.stubEnv('SUPABASE_SYNC_SECRET','fixture-only');
  vi.stubGlobal('fetch',async (_:unknown,init:RequestInit)=>{
    const body=JSON.parse(String(init.body));
    if(body.action==='get_state') return Response.json({data:{last_success_at:'2026-09-27T09:00:19Z'}});
    if(body.action==='get_bookmark') return Response.json({data:rows.find(row=>row.id===body.id)||null});
    if(body.action!=='list_bookmark_page') return Response.json({error:'unsupported'}, {status:400});
    const matching=rows.filter(row=>!body.after_id||row.id>body.after_id);
    const page=matching.slice(0,body.limit);
    return Response.json({data:page,next_cursor:badCursor?'repeated':matching.length>page.length?page.at(-1)?.id:null,total_count:rows.length});
  });
}
describe('complete bookmark inventory and stable lookup',()=>{
  it('traverses more than 1,000 records without duplicates and carries stale sync state',async()=>{
    const rows=Array.from({length:1205},(_,i)=>({id:String(i).padStart(5,'0')}));transport(rows);
    expect(typeof store.listBookmarkInventory).toBe('function');
    const result=await store.listBookmarkInventory();
    expect(result.items.map(row=>row.id)).toEqual(rows.map(row=>row.id));
    expect(result.status).toMatchObject({loaded:1205,totalStored:1205,complete:true,lastSuccessAt:'2026-09-27T09:00:19Z',stale:true});
  });
  it('reports a bounded partial inventory instead of claiming all records',async()=>{
    transport(Array.from({length:12},(_,i)=>({id:String(i).padStart(3,'0')})));
    expect(typeof store.listBookmarkInventory).toBe('function');
    const result=await store.listBookmarkInventory({pageSize:5,maxPages:1});
    expect(result.items).toHaveLength(5);expect(result.status.complete).toBe(false);
  });
  it('rejects a non-advancing page cursor',async()=>{
    transport([{id:'001'}],true);expect(typeof store.listBookmarkInventory).toBe('function');
    await expect(store.listBookmarkInventory({pageSize:1})).rejects.toThrow('BOOKMARK_PAGE_INVALID');
  });
  it('resolves an older bookmark directly rather than scanning a limited list',async()=>{
    transport([{id:'outside-first-100'}]);expect(typeof store.getStoredBookmark).toBe('function');
    expect(await store.getStoredBookmark('outside-first-100')).toMatchObject({id:'outside-first-100'});
    expect(await store.getStoredBookmark('missing')).toBeNull();
  });
  it('resolves video media outside the first 1,000 bookmarks by stable ID',async()=>{
    vi.stubEnv('SUPABASE_URL','https://fixture.invalid');vi.stubEnv('SUPABASE_SYNC_SECRET','fixture-only');
    const row={id:'older-video',has_video:true,media:[{type:'video',variants:[]}],video_key_moments:[{timestamp:'00:01',thumbnail_path:'older-video/moments/1.jpg'}]};
    const actions:string[]=[];
    vi.stubGlobal('fetch',async(_:unknown,init:RequestInit)=>{
      const body=JSON.parse(String(init.body));actions.push(body.action);
      return Response.json({data:body.action==='get_bookmark'?row:[{id:'first-page'}]});
    });
    expect(await store.getBookmarkVideoMedia('older-video')).toEqual(row);
    expect(actions).toEqual(['get_bookmark']);
  });
  it('marks a concurrently changed inventory incomplete',async()=>{
    vi.stubEnv('SUPABASE_URL','https://fixture.invalid');vi.stubEnv('SUPABASE_SYNC_SECRET','fixture-only');let page=0;
    vi.stubGlobal('fetch',async(_:unknown,init:RequestInit)=>{
      const body=JSON.parse(String(init.body));if(body.action==='get_state')return Response.json({data:{last_success_at:null}});
      page++;return Response.json(page===1?{data:[{id:'001'}],next_cursor:'001',total_count:2}:{data:[{id:'002'}],next_cursor:null,total_count:3});
    });
    expect((await store.listBookmarkInventory({pageSize:1})).status.complete).toBe(false);
  });
  it.each([
    {data:[{id:'001'}]},
    {data:[{id:'001'}],next_cursor:null,total_count:'2'},
    {data:[{id:'001'}],next_cursor:'missing',total_count:2},
    {data:[{id:'001'},{id:'002'}],next_cursor:null,total_count:2},
  ])('rejects malformed or wrongly ordered direct-page responses: %j',async payload=>{
    vi.stubEnv('SUPABASE_URL','https://fixture.invalid');vi.stubEnv('SUPABASE_SYNC_SECRET','fixture-only');
    vi.stubGlobal('fetch',async()=>Response.json(payload));
    await expect(store.listStoredBookmarkPage('999',2,'desc')).rejects.toThrow('BOOKMARK_PAGE_INVALID');
  });
});
