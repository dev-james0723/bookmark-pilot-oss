import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { encodeSession } from '../lib/x-session';
import { emptyCollectionSnapshot } from '../lib/collection-intelligence';
import { CollectionError } from '../lib/collection-actions';
const store=vi.hoisted(()=>({read:vi.fn(),mutate:vi.fn()}));
const modelSearch=vi.hoisted(()=>({called:vi.fn()}));
vi.mock('../lib/collection-retrieval',()=>({searchCollectionKnowledge:modelSearch.called}));
vi.mock('../lib/collection-store',async()=>{
  const actual=await vi.importActual<typeof import('../lib/collection-store')>('../lib/collection-store');
  return {...actual,readCollectionSnapshot:store.read,mutateCollectionSnapshot:store.mutate};
});
import { GET, POST } from '../app/api/collections/route';
import { POST as tokenPOST } from '../app/api/collections/token/route';
import { GET as bridgeGET, POST as bridgePOST } from '../app/api/collections/bridge/route';
import { proxy, config as proxyConfig } from '../proxy';
const key=Buffer.alloc(32,3).toString('base64');
function cookie(username='owner'){return 'bp_x_session='+encodeSession({accessToken:'fixture',expiresAt:Date.now()+60000,scope:'bookmark.read',userId:'123',username},key);}
beforeEach(()=>{
  vi.stubEnv('X_CLIENT_ID','fixture');vi.stubEnv('X_CLIENT_SECRET','fixture');vi.stubEnv('TOKEN_ENCRYPTION_KEY',key);
  vi.stubEnv('APP_URL','https://pilot.example');vi.stubEnv('X_OWNER_USERNAME','owner');
  store.read.mockReset().mockResolvedValue(emptyCollectionSnapshot());store.mutate.mockReset().mockResolvedValue(emptyCollectionSnapshot());
});
afterEach(()=>vi.unstubAllEnvs());
describe('collection HTTP boundaries',()=>{
  it('requires the existing owner session and blocks cross-origin writes before storage',async()=>{
    const missing=await GET(new NextRequest('https://pilot.example/api/collections'));
    expect(missing.status).toBe(401);expect(store.read).not.toHaveBeenCalled();
    const cross=await POST(new NextRequest('https://pilot.example/api/collections',{method:'POST',headers:{cookie:cookie(),origin:'https://other.example','content-type':'application/json'},body:'{}'}));
    expect(cross.status).toBe(403);expect(store.mutate).not.toHaveBeenCalled();
  });
  it('rejects an otherwise valid sealed non-owner session at every collection owner API boundary',async()=>{
    const headers={cookie:cookie('secondary-account'),origin:'https://pilot.example','content-type':'application/json'};
    const read=await GET(new NextRequest('https://pilot.example/api/collections',{headers}));
    const write=await POST(new NextRequest('https://pilot.example/api/collections',{method:'POST',headers,body:'{}'}));
    const issue=await tokenPOST(new NextRequest('https://pilot.example/api/collections/token',{method:'POST',headers,body:'{}'}));
    for(const response of [read,write,issue]){
      expect(response.status).toBe(403);
      expect(response.headers.get('cache-control')).toContain('no-store');
    }
    expect(store.read).not.toHaveBeenCalled();expect(store.mutate).not.toHaveBeenCalled();
  });
  it('binds owner identity from the encrypted session and uses no-store',async()=>{
    const body={expectedRevision:0,action:'create_collection',payload:{name:'New topic',platform:'note'},ownerId:'999'};
    const response=await POST(new NextRequest('https://pilot.example/api/collections',{method:'POST',headers:{cookie:cookie(),origin:'https://pilot.example','content-type':'application/json'},body:JSON.stringify(body)}));
    expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toContain('no-store');
    expect(store.mutate).toHaveBeenCalledWith({ownerId:'123'},body,'owner');
  });
  it('does not accept an existing context token or leak the new raw bearer to persistence',async()=>{
    const rejected=await bridgeGET(new NextRequest('https://pilot.example/api/collections/bridge',{headers:{authorization:'Bearer context_token_fixture'}}));
    expect(rejected.status).toBe(401);expect(store.read).not.toHaveBeenCalled();
    const token='bp_collection_'+'a'.repeat(43);
    const request=new NextRequest('https://pilot.example/api/collections/bridge',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({expectedRevision:0,action:'ingest',payload:{data:{schemaVersion:1,collections:[],items:[],memberships:[]}}})});
    expect((await bridgePOST(request)).status).toBe(403);
    expect(store.mutate).not.toHaveBeenCalled();
  });
  it('exposes unavailable storage and conflicts as errors rather than empty success',async()=>{
    store.read.mockRejectedValue(new CollectionError('collection-store-unavailable',503));
    const result=await GET(new NextRequest('https://pilot.example/api/collections',{headers:{cookie:cookie()}}));
    expect(result.status).toBe(503);expect(await result.json()).toEqual({error:'collection-store-unavailable'});
    store.mutate.mockRejectedValue(new CollectionError('revision-conflict',409));
    const conflict=await POST(new NextRequest('https://pilot.example/api/collections',{method:'POST',headers:{cookie:cookie(),origin:'https://pilot.example','content-type':'application/json'},body:'{}'}));
    expect(conflict.status).toBe(409);
  });
  it('refuses unscoped worker bridge credentials before returning private content',async()=>{
    const token='bp_collection_'+'a'.repeat(43);
    const response=await bridgeGET(new NextRequest('https://pilot.example/api/collections/bridge',{
      headers:{authorization:'Bearer '+token},
    }));
    expect(response.status).toBe(403);
    expect(store.read).not.toHaveBeenCalled();
    const write=await bridgePOST(new NextRequest('https://pilot.example/api/collections/bridge',{
      method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify({expectedRevision:0,action:'ingest',payload:{data:{schemaVersion:1,collections:[],items:[],memberships:[]}}}),
    }));
    expect(write.status).toBe(403);
    expect(store.mutate).not.toHaveBeenCalled();
  });
  it('protects Collections deep links before rendering to unauthenticated users',()=>{
    expect(proxyConfig.matcher).toContain('/collections/:path*');
    const redirect=proxy(new NextRequest('https://pilot.example/collections/private-id'));
    expect(redirect.status).toBe(307);
    expect(redirect.headers.get('location')).toContain('next=%2Fcollections%2Fprivate-id');
  });
  it('never invokes metered model-assisted search from an authenticated GET',async()=>{
    const read=new NextRequest('https://pilot.example/api/collections?q=anything',{headers:{cookie:cookie()}});
    const response=await GET(read);
    expect(response.status).toBe(200);
    expect((await response.json()).search?.mode).toBe('lexical_fuzzy');
    expect(modelSearch.called).not.toHaveBeenCalled();
  });
  it('rejects serialized import requests larger than the safe deployment transport limit',async()=>{
    const tooLarge=await POST(new NextRequest('https://pilot.example/api/collections',{
      method:'POST',headers:{cookie:cookie(),origin:'https://pilot.example',
      'content-type':'application/json','content-length':'4194305'},body:'{}'
    }));
    expect(tooLarge.status).toBe(413);
    expect(store.mutate).not.toHaveBeenCalled();
  });
  it('bounds owner JSON intake before invoking storage',async()=>{
    const large=await POST(new NextRequest('https://pilot.example/api/collections',{method:'POST',headers:{cookie:cookie(),origin:'https://pilot.example','content-type':'application/json','content-length':'8388609'},body:'{}'}));
    expect(large.status).toBe(413);expect(store.mutate).not.toHaveBeenCalled();
  });
});
