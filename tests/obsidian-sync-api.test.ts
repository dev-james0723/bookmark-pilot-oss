import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { encodeSession } from '../lib/x-session';
const mocked=vi.hoisted(()=>({connection:vi.fn(),bookmark:vi.fn(),page:vi.fn(),cas:vi.fn()}));
vi.mock('../lib/store',()=>({getStoredConnection:mocked.connection,getStoredBookmark:mocked.bookmark,listStoredBookmarkPage:mocked.page,compareAndSetObsidianNote:mocked.cas}));
import {GET,PATCH} from '../app/api/obsidian/sync/route';
const key=randomBytes(32).toString('base64'),origin='https://self-host.example',workspace=createHash('sha256').update(origin+'\0'+'111').digest('hex');
function request(path='',username:string|null='expected_owner',userId='111',body?:unknown){
  const r=new NextRequest(origin+'/api/obsidian/sync'+path,body===undefined?{}:{method:'PATCH',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(username)r.cookies.set('bp_x_session',encodeSession({accessToken:'test-only',expiresAt:Date.now()+100000,scope:'bookmark.read',userId,username},key));
  return r;
}
beforeEach(()=>{
  vi.stubEnv('X_CLIENT_ID','test');vi.stubEnv('X_CLIENT_SECRET','test');vi.stubEnv('TOKEN_ENCRYPTION_KEY',key);vi.stubEnv('APP_URL',origin);vi.stubEnv('X_OWNER_USERNAME','expected_owner');
  mocked.connection.mockResolvedValue({userId:'111',username:'expected_owner'});
  mocked.bookmark.mockResolvedValue({id:'123',notes:'old'});
  mocked.page.mockResolvedValue({data:[{id:'123',source_url:'https://x.com/a/status/123',title:'Post',topics:['Design'],notes:'old'},{id:'456',source_url:'https://evil.example/a/status/456'}],total_count:2,next_cursor:null});
  mocked.cas.mockResolvedValue({updated:true});
});
afterEach(()=>{vi.unstubAllEnvs();vi.clearAllMocks();});
describe('owner-bound Obsidian synchronization API',()=>{
  it('does not expose any private inventory to an unauthenticated or differently bound account',async()=>{
    expect((await GET(request('',null))).status).toBe(401);
    expect((await GET(request('','second_account'))).status).toBe(403);
    expect((await GET(request('','expected_owner','222'))).status).toBe(403);
    expect(mocked.page).not.toHaveBeenCalled();
  });
  it('pages canonical X bookmarks, reports excluded records, and never returns connection secrets',async()=>{
    const r=await GET(request());expect(r.status).toBe(200);const data=await r.json();
    expect(data.workspace).toBe(workspace);expect(data.scanned).toBe(2);expect(data.items).toHaveLength(1);
    expect(data.items[0].notes).toBe('old');expect(data.total).toBe(2);expect(data.next).toBeNull();
    expect(mocked.page).toHaveBeenCalledWith(null,10,'asc');
  });
  it('validates workspace and exact expected note, reports CAS conflicts without overwrites',async()=>{
    const body={workspace,id:'123',expected:'old',notes:'new'};
    expect((await PATCH(request('','expected_owner','111',{...body,workspace:'b'.repeat(64)}))).status).toBe(400);
    expect(mocked.cas).not.toHaveBeenCalled();
    expect((await PATCH(request('','expected_owner','111',body))).status).toBe(200);
    expect(mocked.cas).toHaveBeenCalledWith('111','123','old','new');
    mocked.cas.mockResolvedValueOnce({updated:false});
    expect((await PATCH(request('','expected_owner','111',body))).status).toBe(409);
  });
});
