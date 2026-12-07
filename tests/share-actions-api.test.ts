import { beforeEach,expect,it,vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET,POST } from '../app/api/social-feed/actions/route';
import { privateContextFeed } from '../lib/context-feed';
import { captureOwnerShare,listOwnerShares,readOwnerContext } from '../lib/store';
vi.mock('../lib/store',()=>({captureOwnerShare:vi.fn(),listOwnerShares:vi.fn(),readOwnerContext:vi.fn()}));
const url='https://example.test/api/social-feed/actions';
const headers={authorization:'Bearer '+'t'.repeat(64),'content-type':'application/json'};
const id='ca3ce049-922d-4f87-99b5-9ec2430b7d42';
function post(body:unknown){return POST(new NextRequest(url,{method:'POST',headers,body:JSON.stringify(body)}));}
beforeEach(()=>vi.resetAllMocks());
it('rejects client-supplied provenance and does not send to X',async()=>{
  expect((await post({postId:'42',eventId:id,authorization:{scope:'share_execute'}})).status).toBe(400);
  expect(captureOwnerShare).not.toHaveBeenCalled();
  vi.mocked(captureOwnerShare).mockResolvedValue('denied');
  expect((await post({postId:'42',eventId:id})).status).toBe(403);
});
it('returns durable receipt semantics for new events, retries, and collisions',async()=>{
  for (const [status,http] of [['accepted',201],['replayed',200],['conflict',409]] as const) {
    vi.mocked(captureOwnerShare).mockResolvedValue(status);
    expect((await post({postId:'42',eventId:id})).status).toBe(http);
  }
});
it('returns a missing-source event with original grant and reader cursor',async()=>{
  vi.mocked(listOwnerShares).mockResolvedValue([{event_id:id,post_id:'42',grant_id:id,owner_user_id:'111',
    received_at:'2026-11-25T11:00:00Z',seq:'25',item:null}]);
  const response=await GET(new NextRequest(url,{headers}));
  expect(await response.json()).toMatchObject({schemaVersion:1,events:[{eventId:id,item:null,postId:'42',
    source:'ios_share',authorization:{grantId:id,ownerId:'111',scope:'share_execute'}}],nextCursor:'25',hasMore:false});
});
it('keeps nonprofessional private context searchable and advances by database revision',async()=>{
  vi.mocked(readOwnerContext).mockResolvedValue([{
    revision:'9',text_truncated:false,id:'42',source_url:'https://x.com/i/status/42',title:'Trip',text:'Grandma’s birthday',ai_summary:null,ai_title:null,
    primary_category:'Personal',ai_tags:[],ai_related_projects:[],topics:[],projects:[],analyzed_at:null,
    raw_links:[{url:'https://example.org'}],first_seen_at:'2026-11-25T11:00:00Z',last_seen_at:'2026-11-25T11:00:00.000125Z',
  }]);
  const response=await privateContextFeed(new NextRequest(url,{headers}));
  const page=await response.json();
  expect(page.items).toMatchObject([{id:'42',text:'Grandma’s birthday',route:null,external_urls:['https://example.org']}]);
  expect(page.coverage).toBe('stored_bookmarks');
  await privateContextFeed(new NextRequest(url+'?cursor='+page.nextCursor,{headers}));
  expect(vi.mocked(readOwnerContext).mock.lastCall?.slice(1)).toEqual(['9']);
});

it('drains worst-case Unicode and escaped payloads within both client receive limits',async()=>{
  const urls=Array.from({length:20},()=> 'https://example.org/'+ '界'.repeat(2028));
  const text=('😀'+String.fromCharCode(1)).repeat(6000);
  const item={id:'42',source_url:'https://x.com/i/status/42',title:'title',text,text_truncated:true,summary:'summary',external_urls:urls};
  const shares=Array.from({length:23},(_,i)=>({event_id:id,post_id:'42',grant_id:id,owner_user_id:'111',
    received_at:'2026-11-25T00:00:00Z',seq:String(i+1),item}));
  const contexts=shares.map(row=>({revision:row.seq,text_truncated:true,id:row.seq,source_url:item.source_url,title:'Trip',text,
    ai_title:null,ai_summary:'summary',primary_category:'Personal',ai_tags:[],ai_related_projects:[],topics:[],projects:[],
    first_seen_at:row.received_at,last_seen_at:row.received_at,analyzed_at:null,raw_links:urls.map(url=>({url}))}));
  vi.mocked(listOwnerShares).mockImplementation(async(_hash,after)=>shares.slice(Number(after),Number(after)+9));
  vi.mocked(readOwnerContext).mockImplementation(async(_hash,after)=>contexts.slice(Number(after),Number(after)+17));
  for (const [handler,key,budget] of [[GET,'events',1024*1024],[privateContextFeed,'items',8*1024*1024]] as const) {
    let cursor=0,total=0;
    while (total<23) {
      const response=await handler(new NextRequest(url+'?cursor='+cursor,{headers}));
      const raw=await response.text();
      expect(Buffer.byteLength(raw)).toBeLessThan(budget);
      const page=JSON.parse(raw);
      expect(page[key].length).toBeGreaterThan(0);
      total+=page[key].length;
      expect(Number(page.nextCursor)).toBe(total);
      expect(page.hasMore).toBe(total<23);
      cursor=Number(page.nextCursor);
    }
  }
});
