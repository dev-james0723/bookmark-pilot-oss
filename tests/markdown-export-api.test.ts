import { expect,it,vi } from 'vitest';
import { NextRequest } from 'next/server';
vi.mock('../lib/owner-api',()=>({requireOwnerApi:()=>({session:{userId:'owner'}})}));
vi.mock('../lib/store',()=>({listBookmarkInventory:async()=>({items:[{id:'123',source_url:'https://x.com/i/status/123',text:'Captured',first_seen_at:'2026-09-27T00:00:00Z',notes:'User note',internal_only:'must-not-export'}],status:{loaded:1,totalStored:1,complete:true,lastSuccessAt:null,observedAt:'2026-10-18T00:00:00Z',stale:true}})}));
const path='../app/api/library/export/route';const route=await import(path).catch(()=>({}));
it('downloads an owner-scoped portable snapshot with whitelisted bookmark data',async()=>{
  expect(typeof route.GET).toBe('function');
  const response=await route.GET(new NextRequest('https://fixture.invalid/api/library/export'));
  expect(response.headers.get('Cache-Control')).toContain('private');
  const data=await response.json();expect(data.format).toBe('bookmark-pilot.markdown/v1');
  expect(data.items[0]).toMatchObject({id:'123',notes:'User note'});expect(data.items[0]).not.toHaveProperty('internal_only');
  expect(data.status.stale).toBe(true);
});
